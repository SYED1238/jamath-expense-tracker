-- Jamath Hisab — Activate Supabase (Hardened RLS, Auth bootstrap, Multi-duty Khidmat, Void & Reopen RPCs)
-- Apply AFTER 0001_initial_schema.sql and 0002_khidmat_hisab.sql have been run.
-- Security model:
--   * Strictly authenticated users only; NO anonymous/public access policies.
--   * Invite codes live in public.journey_invites (admin-only RLS) so viewers/finance cannot read them.
--   * Core ledger_entries are append/void-only via trigger (financial fields cannot be tampered with).
--   * ALL Khidmat mutations run through SECURITY DEFINER RPCs with explicit role checks and row locks;
--     direct INSERT/UPDATE/DELETE policies on Khidmat tables are deliberately omitted.
--   * Roles: 'admin' (full control + invites/members), 'finance' (record/void/settle), 'viewer' (read-only).

do $$
begin
  if to_regclass('public.khidmat_duties') is null then
    raise exception 'Run supabase/migrations/0002_khidmat_hisab.sql before 0003_activate_supabase.sql.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Additive schema updates matching the current Jamath Hisab UI
-- ---------------------------------------------------------------------------

-- Admin-only invite code table (keeps invite_code out of viewer/finance SELECTs on journeys).
create table if not exists public.journey_invites (
  journey_id uuid primary key references public.journeys(id) on delete cascade,
  invite_code text unique not null
    default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  updated_at timestamptz not null default now()
);
alter table public.journey_invites enable row level security;

insert into public.journey_invites (journey_id)
select id from public.journeys
on conflict (journey_id) do nothing;

-- Clean up legacy invite_code column on journeys if a prior draft created it.
alter table public.journeys drop column if exists invite_code;

alter table public.ledger_entries
  add column if not exists expense_group text check (expense_group in ('travel', 'khidmat', 'other')),
  add column if not exists voided_at timestamptz,
  add column if not exists void_reason text;

alter table public.daily_closings
  add column if not exists closed boolean not null default false;

-- Allow multiple Khidmat duties on the same journey day (settled duties go to History).
do $$
declare
  c_name text;
begin
  select con.conname into c_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'khidmat_duties'
    and con.contype = 'u'
    and pg_get_constraintdef(con.oid) ilike '%(journey_id, day_number)%';
  if c_name is not null then
    execute format('alter table public.khidmat_duties drop constraint %I', c_name);
  end if;
end $$;

alter table public.khidmat_duties
  add column if not exists reopen_history jsonb not null default '[]'::jsonb;

-- Allow 2 or more Khidmat Sathis per duty (instead of strictly 2).
do $$
declare
  c_name text;
begin
  select con.conname into c_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'khidmat_duty_sathis'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%sathi_number%';
  if c_name is not null then
    execute format('alter table public.khidmat_duty_sathis drop constraint %I', c_name);
  end if;
end $$;

alter table public.khidmat_duty_sathis
  drop constraint if exists khidmat_duty_sathis_sathi_number_check;
alter table public.khidmat_duty_sathis
  add constraint khidmat_duty_sathis_sathi_number_check check (sathi_number >= 1);

alter table public.khidmat_transactions
  add column if not exists voided_at timestamptz,
  add column if not exists void_timezone text,
  add column if not exists void_reason text;

alter table public.khidmat_settlements
  add column if not exists verified_by_name text;

-- Update deferred Sathi-count trigger to enforce >= 2 Sathis (supporting "+ Add another Sathi").
create or replace function public.enforce_two_khidmat_sathis()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target_duty_id uuid;
  assignment_count integer;
begin
  if tg_table_name = 'khidmat_duties' then
    target_duty_id := new.id;
  elsif tg_op = 'DELETE' then
    target_duty_id := old.duty_id;
  else
    target_duty_id := new.duty_id;
  end if;

  if exists (select 1 from public.khidmat_duties where id = target_duty_id) then
    select count(*) into assignment_count
    from public.khidmat_duty_sathis
    where duty_id = target_duty_id;

    if assignment_count < 2 then
      raise exception 'A Khidmat duty must have at least two Sathi assignments.';
    end if;
  end if;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Integrity triggers (tamper-evident ledger & safe member management)
-- ---------------------------------------------------------------------------

create or replace function public.enforce_ledger_entry_integrity()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    if new.amount is null or new.amount <= 0 or new.amount = 'NaN'::numeric then
      raise exception 'Amount must be a finite number greater than zero.';
    end if;
    return new;
  end if;

  -- UPDATE: immutable financial fields; allow status transitions only.
  if new.id is distinct from old.id
     or new.journey_id is distinct from old.journey_id
     or new.entry_kind is distinct from old.entry_kind
     or new.day_number is distinct from old.day_number
     or new.occurred_at is distinct from old.occurred_at
     or new.title is distinct from old.title
     or new.category is distinct from old.category
     or new.expense_group is distinct from old.expense_group
     or new.amount is distinct from old.amount
     or new.payment_method is distinct from old.payment_method
     or new.paid_by is distinct from old.paid_by
     or new.paid_from is distinct from old.paid_from
     or new.contributor_name is distinct from old.contributor_name
     or new.created_by is distinct from old.created_by
     or new.created_at is distinct from old.created_at then
    raise exception 'Financial ledger fields are immutable. Void this entry and record a new one.';
  end if;

  if old.status = 'void' and new.status <> 'void' then
    raise exception 'A voided ledger entry cannot be un-voided.';
  end if;

  if new.status = 'void' and new.voided_at is null then
    new.voided_at := now();
  end if;

  return new;
end;
$$;

drop trigger if exists ledger_entries_integrity_trg on public.ledger_entries;
create trigger ledger_entries_integrity_trg
  before insert or update on public.ledger_entries
  for each row execute function public.enforce_ledger_entry_integrity();

create or replace function public.enforce_journey_member_update()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  remaining_admins integer;
begin
  if new.id is distinct from old.id
     or new.journey_id is distinct from old.journey_id
     or new.auth_user_id is distinct from old.auth_user_id then
    raise exception 'Member identity and journey assignment cannot be changed.';
  end if;

  if old.role = 'admin' and new.role <> 'admin' then
    select count(*) into remaining_admins
    from public.journey_members
    where journey_id = old.journey_id
      and role = 'admin'
      and id <> old.id;
    if remaining_admins < 1 then
      raise exception 'Cannot demote the last admin of this journey.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists journey_members_update_trg on public.journey_members;
create trigger journey_members_update_trg
  before update on public.journey_members
  for each row execute function public.enforce_journey_member_update();

-- ---------------------------------------------------------------------------
-- 3. Membership helper functions (SECURITY DEFINER prevents RLS recursion)
-- ---------------------------------------------------------------------------

create or replace function public.journey_member_role(p_journey_id uuid)
returns text
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select jm.role
  from public.journey_members jm
  where jm.journey_id = p_journey_id
    and jm.auth_user_id = auth.uid()
  order by case jm.role when 'admin' then 1 when 'finance' then 2 else 3 end
  limit 1;
$$;

create or replace function public.is_journey_member(p_journey_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select public.journey_member_role(p_journey_id) is not null;
$$;

create or replace function public.can_write_journey(p_journey_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(public.journey_member_role(p_journey_id) in ('admin', 'finance'), false);
$$;

create or replace function public.is_journey_admin(p_journey_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(public.journey_member_role(p_journey_id) = 'admin', false);
$$;

revoke all on function public.journey_member_role(uuid) from public, anon;
revoke all on function public.is_journey_member(uuid) from public, anon;
revoke all on function public.can_write_journey(uuid) from public, anon;
revoke all on function public.is_journey_admin(uuid) from public, anon;
grant execute on function public.journey_member_role(uuid) to authenticated;
grant execute on function public.is_journey_member(uuid) to authenticated;
grant execute on function public.can_write_journey(uuid) to authenticated;
grant execute on function public.is_journey_admin(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Journey bootstrap, join & invite-code RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_journey_with_owner(
  p_name text default '40-Day Jamath Journey',
  p_start_date date default null,
  p_default_headcount int default 24,
  p_owner_display_name text default 'Admin'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_journey public.journeys%rowtype;
  v_code text;
begin
  if v_user is null then
    raise exception 'Authentication required.';
  end if;
  if p_default_headcount is null or p_default_headcount < 1 or p_default_headcount > 100 then
    raise exception 'Default travellers must be between 1 and 100.';
  end if;

  insert into public.journeys (name, start_date, default_headcount)
  values (
    coalesce(nullif(trim(p_name), ''), '40-Day Jamath Journey'),
    p_start_date,
    p_default_headcount
  )
  returning * into v_journey;

  insert into public.journey_invites (journey_id)
  values (v_journey.id)
  returning invite_code into v_code;

  insert into public.journey_members (journey_id, display_name, role, auth_user_id)
  values (
    v_journey.id,
    coalesce(nullif(trim(p_owner_display_name), ''), 'Admin'),
    'admin',
    v_user
  );

  return jsonb_build_object(
    'id', v_journey.id,
    'name', v_journey.name,
    'start_date', v_journey.start_date,
    'default_headcount', v_journey.default_headcount,
    'invite_code', v_code,
    'role', 'admin'
  );
end;
$$;

create or replace function public.join_journey_by_code(
  p_invite_code text,
  p_display_name text default 'Member'
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user uuid := auth.uid();
  v_invite public.journey_invites%rowtype;
  v_journey public.journeys%rowtype;
  v_member public.journey_members%rowtype;
begin
  if v_user is null then
    raise exception 'Authentication required.';
  end if;
  if nullif(trim(p_invite_code), '') is null or length(trim(p_invite_code)) < 6 then
    raise exception 'Enter a valid invite code.';
  end if;

  select * into v_invite
  from public.journey_invites
  where upper(invite_code) = upper(trim(p_invite_code))
  limit 1;

  if not found then
    raise exception 'No journey matched that invite code.';
  end if;

  select * into v_journey from public.journeys where id = v_invite.journey_id;

  select * into v_member
  from public.journey_members
  where journey_id = v_journey.id and auth_user_id = v_user
  limit 1;

  if not found then
    insert into public.journey_members (journey_id, display_name, role, auth_user_id)
    values (
      v_journey.id,
      coalesce(nullif(trim(p_display_name), ''), 'Member'),
      'viewer',
      v_user
    )
    returning * into v_member;
  end if;

  return jsonb_build_object(
    'id', v_journey.id,
    'name', v_journey.name,
    'start_date', v_journey.start_date,
    'default_headcount', v_journey.default_headcount,
    'invite_code', case when v_member.role = 'admin' then v_invite.invite_code else null end,
    'role', v_member.role
  );
end;
$$;

create or replace function public.regenerate_journey_invite_code(p_journey_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_code text;
begin
  if auth.uid() is null or not public.is_journey_admin(p_journey_id) then
    raise exception 'Only a journey admin can regenerate the invite code.';
  end if;

  insert into public.journey_invites (journey_id, invite_code, updated_at)
  values (
    p_journey_id,
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
    now()
  )
  on conflict (journey_id) do update
    set invite_code = excluded.invite_code,
        updated_at = now()
  returning invite_code into v_code;

  return v_code;
end;
$$;

revoke all on function public.create_journey_with_owner(text, date, int, text) from public, anon;
revoke all on function public.join_journey_by_code(text, text) from public, anon;
revoke all on function public.regenerate_journey_invite_code(uuid) from public, anon;
grant execute on function public.create_journey_with_owner(text, date, int, text) to authenticated;
grant execute on function public.join_journey_by_code(text, text) to authenticated;
grant execute on function public.regenerate_journey_invite_code(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Hardened Khidmat RPCs (SECURITY DEFINER + explicit auth & invariants)
--    Direct INSERT/UPDATE/DELETE policies on Khidmat tables are omitted so
--    every mutation MUST pass through these row-locked, validated entry points.
-- ---------------------------------------------------------------------------

-- Disable legacy 2-Sathi RPC from 0002 so it cannot bypass multi-Sathi/auth rules.
revoke all on function public.create_khidmat_duty(uuid, integer, date, text, text) from public, anon, authenticated;

drop function if exists public.create_khidmat_duty_team(uuid, integer, date, text[]);
create or replace function public.create_khidmat_duty_team(
  p_journey_id uuid,
  p_day_number integer,
  p_duty_date date,
  p_sathi_names text[],
  p_duty_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_duty_id uuid;
  v_clean text[];
  v_name text;
  v_idx integer := 0;
begin
  if auth.uid() is null or not public.can_write_journey(p_journey_id) then
    raise exception 'Permission denied: Finance or Admin role required.';
  end if;
  if p_day_number is null or p_day_number < 1 or p_day_number > 40 then
    raise exception 'Day number must be between 1 and 40.';
  end if;
  if p_duty_date is null then
    raise exception 'Duty date is required.';
  end if;

  select array_agg(trim(x) order by ord)
  into v_clean
  from unnest(coalesce(p_sathi_names, array[]::text[])) with ordinality as t(x, ord)
  where nullif(trim(x), '') is not null;

  if coalesce(array_length(v_clean, 1), 0) < 2 then
    raise exception 'At least two Khidmat Sathi names are required.';
  end if;
  if (select count(distinct lower(x)) from unnest(v_clean) as x) <> array_length(v_clean, 1) then
    raise exception 'All Khidmat Sathis must have different names.';
  end if;

  insert into public.khidmat_duties (id, journey_id, day_number, duty_date, created_by)
  values (coalesce(p_duty_id, gen_random_uuid()), p_journey_id, p_day_number, p_duty_date, auth.uid())
  returning id into v_duty_id;

  foreach v_name in array v_clean loop
    v_idx := v_idx + 1;
    insert into public.khidmat_duty_sathis (duty_id, sathi_number, display_name)
    values (v_duty_id, v_idx, v_name);
  end loop;

  return v_duty_id;
end;
$$;

create or replace function public.replace_khidmat_duty_sathis(
  p_duty_id uuid,
  p_duty_date date,
  p_sathi_names text[]
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_duty public.khidmat_duties%rowtype;
  v_clean text[];
  v_name text;
  v_idx integer := 0;
begin
  select * into v_duty from public.khidmat_duties where id = p_duty_id for update;
  if not found or not public.can_write_journey(v_duty.journey_id) then
    raise exception 'Khidmat duty not found or permission denied.';
  end if;
  if v_duty.status = 'settled' then
    raise exception 'A settled duty cannot be edited.';
  end if;
  if exists (select 1 from public.khidmat_transactions where duty_id = p_duty_id) then
    raise exception 'Sathi assignments cannot be changed after transactions begin.';
  end if;

  select array_agg(trim(x) order by ord)
  into v_clean
  from unnest(coalesce(p_sathi_names, array[]::text[])) with ordinality as t(x, ord)
  where nullif(trim(x), '') is not null;

  if coalesce(array_length(v_clean, 1), 0) < 2 then
    raise exception 'At least two Khidmat Sathi names are required.';
  end if;
  if (select count(distinct lower(x)) from unnest(v_clean) as x) <> array_length(v_clean, 1) then
    raise exception 'All Khidmat Sathis must have different names.';
  end if;

  update public.khidmat_duties
  set duty_date = coalesce(p_duty_date, duty_date)
  where id = p_duty_id;

  delete from public.khidmat_duty_sathis where duty_id = p_duty_id;
  foreach v_name in array v_clean loop
    v_idx := v_idx + 1;
    insert into public.khidmat_duty_sathis (duty_id, sathi_number, display_name)
    values (p_duty_id, v_idx, v_name);
  end loop;

  return p_duty_id;
end;
$$;

create or replace function public.delete_empty_khidmat_duty(p_duty_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_duty public.khidmat_duties%rowtype;
begin
  select * into v_duty from public.khidmat_duties where id = p_duty_id for update;
  if not found or not public.can_write_journey(v_duty.journey_id) then
    raise exception 'Khidmat duty not found or permission denied.';
  end if;
  if v_duty.status = 'settled' then
    raise exception 'A settled duty cannot be deleted.';
  end if;
  if exists (select 1 from public.khidmat_transactions where duty_id = p_duty_id) then
    raise exception 'Only a duty with zero transactions can be deleted.';
  end if;

  delete from public.khidmat_duties where id = p_duty_id;
  return p_duty_id;
end;
$$;

create or replace function public.record_khidmat_transaction(
  p_duty_id uuid,
  p_transaction_type text,
  p_amount numeric,
  p_description text,
  p_category text,
  p_expense_source text,
  p_paid_by_name text,
  p_payment_method text,
  p_occurred_at timestamptz,
  p_event_timezone text,
  p_device_recorded_at timestamptz,
  p_device_timezone text,
  p_receipt_path text,
  p_receipt_name text,
  p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_duty public.khidmat_duties%rowtype;
  v_given numeric(12,2);
  v_shared_expenses numeric(12,2);
  v_personal_expenses numeric(12,2);
  v_returns numeric(12,2);
  v_reimbursements numeric(12,2);
  v_cash_available numeric(12,2);
  v_reimbursement_due numeric(12,2);
  v_transaction_id uuid;
begin
  if p_transaction_type not in ('advance','expense','return','reimbursement') then
    raise exception 'Unsupported Khidmat transaction type.';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount = 'NaN'::numeric then
    raise exception 'Amount must be a finite number greater than zero.';
  end if;
  if nullif(trim(p_description), '') is null then
    raise exception 'Transaction description is required.';
  end if;
  if p_occurred_at is null or nullif(trim(p_event_timezone), '') is null
     or p_device_recorded_at is null or nullif(trim(p_device_timezone), '') is null then
    raise exception 'Event and device timestamps with timezones are required.';
  end if;
  if p_transaction_type = 'expense' and (p_expense_source is null or p_expense_source not in ('shared_advance','personal')) then
    raise exception 'Expense source must be shared_advance or personal.';
  end if;
  if p_transaction_type <> 'expense' and p_expense_source is not null then
    raise exception 'Only expense transactions may have an expense source.';
  end if;

  select * into v_duty from public.khidmat_duties where id = p_duty_id for update;
  if not found or not public.can_write_journey(v_duty.journey_id) then
    raise exception 'Khidmat duty was not found or permission denied.';
  end if;
  if v_duty.status = 'settled' then
    raise exception 'This Khidmat duty is already settled.';
  end if;
  if p_transaction_type = 'advance' and v_duty.completed_at is not null then
    raise exception 'A completed duty cannot receive another advance.';
  end if;

  select
    coalesce(sum(amount) filter (where transaction_type = 'advance' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'expense' and expense_source = 'shared_advance' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'expense' and expense_source = 'personal' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'return' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'reimbursement' and status = 'recorded'), 0)
  into v_given, v_shared_expenses, v_personal_expenses, v_returns, v_reimbursements
  from public.khidmat_transactions
  where duty_id = p_duty_id;

  v_cash_available := v_given - v_shared_expenses - v_returns;
  v_reimbursement_due := greatest(0, v_personal_expenses - v_reimbursements);

  if p_transaction_type = 'expense'
     and p_expense_source = 'shared_advance'
     and p_amount > v_cash_available then
    raise exception 'Shared-cash expense exceeds the cash currently held by the Sathis.';
  end if;
  if p_transaction_type = 'return' and p_amount > v_cash_available then
    raise exception 'Cash returned cannot exceed the cash held by the Sathis.';
  end if;
  if p_transaction_type = 'reimbursement' and p_amount > v_reimbursement_due then
    raise exception 'Reimbursement exceeds the outstanding personal expenses.';
  end if;

  insert into public.khidmat_transactions (
    duty_id, journey_id, transaction_type, amount, description, category,
    expense_source, paid_by_name, payment_method, occurred_at, event_timezone,
    device_recorded_at, device_timezone, receipt_path, receipt_name, notes,
    recorded_by
  ) values (
    p_duty_id, v_duty.journey_id, p_transaction_type, p_amount, trim(p_description), p_category,
    p_expense_source, p_paid_by_name, coalesce(p_payment_method, 'Cash'), p_occurred_at,
    p_event_timezone, p_device_recorded_at, p_device_timezone, p_receipt_path,
    p_receipt_name, p_notes, auth.uid()
  ) returning id into v_transaction_id;

  update public.khidmat_duties
  set submitted_at = null,
      status = case when completed_at is not null then 'awaiting_hisab' else 'in_progress' end
  where id = p_duty_id;

  return v_transaction_id;
end;
$$;

create or replace function public.void_khidmat_transaction(
  p_duty_id uuid,
  p_transaction_id uuid,
  p_reason text default null,
  p_voided_at timestamptz default now(),
  p_void_timezone text default 'Asia/Kolkata'
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_duty public.khidmat_duties%rowtype;
  v_tx public.khidmat_transactions%rowtype;
  v_given numeric(12,2);
  v_shared_expenses numeric(12,2);
  v_personal_expenses numeric(12,2);
  v_returns numeric(12,2);
  v_reimbursements numeric(12,2);
  v_has_active boolean;
begin
  select * into v_duty from public.khidmat_duties where id = p_duty_id for update;
  if not found or not public.can_write_journey(v_duty.journey_id) then
    raise exception 'Khidmat duty was not found or permission denied.';
  end if;
  if v_duty.status = 'settled' then raise exception 'Reopen this duty before voiding a transaction.'; end if;

  select * into v_tx from public.khidmat_transactions
  where id = p_transaction_id and duty_id = p_duty_id for update;
  if not found then raise exception 'Transaction not found.'; end if;
  if v_tx.status = 'void' then raise exception 'This transaction is already void.'; end if;

  select
    coalesce(sum(amount) filter (where id <> p_transaction_id and transaction_type = 'advance' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where id <> p_transaction_id and transaction_type = 'expense' and expense_source = 'shared_advance' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where id <> p_transaction_id and transaction_type = 'expense' and expense_source = 'personal' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where id <> p_transaction_id and transaction_type = 'return' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where id <> p_transaction_id and transaction_type = 'reimbursement' and status = 'recorded'), 0)
  into v_given, v_shared_expenses, v_personal_expenses, v_returns, v_reimbursements
  from public.khidmat_transactions
  where duty_id = p_duty_id;

  if (v_given - v_shared_expenses - v_returns) < -0.009 then
    raise exception 'Cannot void this advance because part of it has already been spent or returned.';
  end if;
  if (v_personal_expenses - v_reimbursements) < -0.009 then
    raise exception 'Cannot void this personal expense because it has already been reimbursed.';
  end if;

  update public.khidmat_transactions
  set status = 'void',
      voided_at = coalesce(p_voided_at, now()),
      void_timezone = nullif(trim(p_void_timezone), ''),
      void_reason = nullif(trim(p_reason), '')
  where id = p_transaction_id;

  select exists(
    select 1 from public.khidmat_transactions where duty_id = p_duty_id and status = 'recorded'
  ) into v_has_active;

  update public.khidmat_duties
  set submitted_at = null,
      status = case when completed_at is not null then 'awaiting_hisab' when v_has_active then 'in_progress' else 'assigned' end
  where id = p_duty_id;

  return p_transaction_id;
end;
$$;

create or replace function public.complete_khidmat_duty(
  p_duty_id uuid,
  p_completed_at timestamptz,
  p_completed_timezone text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_duty public.khidmat_duties%rowtype;
begin
  select * into v_duty from public.khidmat_duties where id = p_duty_id for update;
  if not found or not public.can_write_journey(v_duty.journey_id) then
    raise exception 'Khidmat duty was not found or permission denied.';
  end if;
  if v_duty.status = 'settled' then raise exception 'This Khidmat duty is already settled.'; end if;
  if v_duty.completed_at is not null then raise exception 'This Khidmat duty is already marked complete.'; end if;
  if p_completed_at is null or nullif(trim(p_completed_timezone), '') is null then
    raise exception 'Completion phone time and timezone are required.';
  end if;

  update public.khidmat_duties
  set completed_at = p_completed_at,
      completed_timezone = p_completed_timezone,
      status = 'awaiting_hisab',
      submitted_at = null
  where id = p_duty_id;

  return p_duty_id;
end;
$$;

create or replace function public.submit_khidmat_hisab(
  p_duty_id uuid,
  p_submitted_at timestamptz,
  p_submitted_timezone text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_duty public.khidmat_duties%rowtype;
  v_given numeric(12,2);
  v_shared_expenses numeric(12,2);
  v_personal_expenses numeric(12,2);
  v_returns numeric(12,2);
  v_reimbursements numeric(12,2);
  v_cash numeric(12,2);
  v_due numeric(12,2);
  v_revision integer;
  v_settlement_id uuid;
begin
  select * into v_duty from public.khidmat_duties where id = p_duty_id for update;
  if not found or not public.can_write_journey(v_duty.journey_id) then
    raise exception 'Khidmat duty was not found or permission denied.';
  end if;
  if v_duty.status = 'settled' then raise exception 'This Khidmat duty is already settled.'; end if;
  if v_duty.completed_at is null then raise exception 'Mark the duty completed before submitting the hisab.'; end if;
  if p_submitted_at is null or nullif(trim(p_submitted_timezone), '') is null then
    raise exception 'Submission phone time and timezone are required.';
  end if;

  select
    coalesce(sum(amount) filter (where transaction_type = 'advance' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'expense' and expense_source = 'shared_advance' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'expense' and expense_source = 'personal' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'return' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'reimbursement' and status = 'recorded'), 0)
  into v_given, v_shared_expenses, v_personal_expenses, v_returns, v_reimbursements
  from public.khidmat_transactions
  where duty_id = p_duty_id;

  v_cash := v_given - v_shared_expenses - v_returns;
  v_due := greatest(0, v_personal_expenses - v_reimbursements);
  if v_cash < -0.009 then raise exception 'Cash reconciliation is negative; review the entries.'; end if;
  select coalesce(max(submission_revision), 0) + 1 into v_revision
  from public.khidmat_settlements where duty_id = p_duty_id;

  insert into public.khidmat_settlements (
    duty_id, submission_revision, submitted_at, submitted_timezone,
    status, cash_with_sathis, reimbursement_due
  ) values (
    p_duty_id, v_revision, p_submitted_at, p_submitted_timezone,
    case when v_cash > 0.009 or v_due > 0.009 then 'partially_settled' else 'submitted' end,
    greatest(0, v_cash), v_due
  ) returning id into v_settlement_id;

  update public.khidmat_duties
  set submitted_at = p_submitted_at,
      status = case when v_cash > 0.009 or v_due > 0.009 then 'partially_settled' else 'submitted' end
  where id = p_duty_id;

  return v_settlement_id;
end;
$$;

create or replace function public.reopen_khidmat_duty(
  p_duty_id uuid,
  p_reason text default null,
  p_at timestamptz default now(),
  p_timezone text default 'Asia/Kolkata'
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_duty public.khidmat_duties%rowtype;
  v_has_active boolean;
  v_entry jsonb;
begin
  select * into v_duty from public.khidmat_duties where id = p_duty_id for update;
  if not found or not public.can_write_journey(v_duty.journey_id) then
    raise exception 'Khidmat duty was not found or permission denied.';
  end if;
  if v_duty.completed_at is null and v_duty.submitted_at is null and v_duty.status <> 'settled' then
    raise exception 'This Khidmat duty is already open.';
  end if;

  select exists(
    select 1 from public.khidmat_transactions where duty_id = p_duty_id and status = 'recorded'
  ) into v_has_active;

  v_entry := jsonb_build_object(
    'at', coalesce(p_at, now()),
    'timezone', coalesce(nullif(trim(p_timezone), ''), 'Asia/Kolkata'),
    'previousStatus', v_duty.status,
    'previousCompletedAt', v_duty.completed_at,
    'previousSubmittedAt', v_duty.submitted_at,
    'reason', nullif(trim(p_reason), '')
  );

  update public.khidmat_duties
  set completed_at = null,
      completed_timezone = null,
      submitted_at = null,
      status = case when v_has_active then 'in_progress' else 'assigned' end,
      reopen_history = coalesce(reopen_history, '[]'::jsonb) || jsonb_build_array(v_entry)
  where id = p_duty_id;

  return p_duty_id;
end;
$$;

drop function if exists public.verify_khidmat_settlement(uuid, timestamptz, text);
create or replace function public.verify_khidmat_settlement(
  p_duty_id uuid,
  p_verified_at timestamptz,
  p_verified_timezone text,
  p_verified_by_name text default 'Ameer',
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_duty public.khidmat_duties%rowtype;
  v_given numeric(12,2);
  v_shared_expenses numeric(12,2);
  v_personal_expenses numeric(12,2);
  v_returns numeric(12,2);
  v_reimbursements numeric(12,2);
  v_cash numeric(12,2);
  v_due numeric(12,2);
  v_revision integer;
  v_submitted_at timestamptz;
  v_submitted_timezone text;
  v_settlement_id uuid;
begin
  select * into v_duty from public.khidmat_duties where id = p_duty_id for update;
  if not found or not public.can_write_journey(v_duty.journey_id) then
    raise exception 'Khidmat duty was not found or permission denied.';
  end if;
  if v_duty.status = 'settled' then raise exception 'This Khidmat duty is already settled.'; end if;
  if v_duty.submitted_at is null then raise exception 'The Sathis must submit the hisab before verification.'; end if;
  if p_verified_at is null or nullif(trim(p_verified_timezone), '') is null then
    raise exception 'Verification phone time and timezone are required.';
  end if;

  select
    coalesce(sum(amount) filter (where transaction_type = 'advance' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'expense' and expense_source = 'shared_advance' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'expense' and expense_source = 'personal' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'return' and status = 'recorded'), 0),
    coalesce(sum(amount) filter (where transaction_type = 'reimbursement' and status = 'recorded'), 0)
  into v_given, v_shared_expenses, v_personal_expenses, v_returns, v_reimbursements
  from public.khidmat_transactions
  where duty_id = p_duty_id;

  v_cash := v_given - v_shared_expenses - v_returns;
  v_due := greatest(0, v_personal_expenses - v_reimbursements);
  if v_cash > 0.009 then raise exception 'There is still cash with the Sathis.'; end if;
  if v_due > 0.009 then raise exception 'Personal expenses are still awaiting reimbursement.'; end if;
  if v_cash < -0.009 then raise exception 'Cash reconciliation is negative; review the entries.'; end if;

  select coalesce(max(submission_revision), 0) + 1 into v_revision
  from public.khidmat_settlements where duty_id = p_duty_id;
  select submitted_at, submitted_timezone into v_submitted_at, v_submitted_timezone
  from public.khidmat_settlements where duty_id = p_duty_id order by submission_revision desc limit 1;

  insert into public.khidmat_settlements (
    duty_id, submission_revision, submitted_at, submitted_timezone,
    verified_at, verified_timezone, verified_by, verified_by_name,
    status, cash_with_sathis, reimbursement_due, notes
  ) values (
    p_duty_id, v_revision, v_submitted_at, v_submitted_timezone,
    p_verified_at, p_verified_timezone, auth.uid(),
    coalesce(nullif(trim(p_verified_by_name), ''), 'Ameer'),
    'settled', 0, 0, nullif(trim(p_notes), '')
  ) returning id into v_settlement_id;

  update public.khidmat_duties set status = 'settled' where id = p_duty_id;
  return v_settlement_id;
end;
$$;

revoke all on function public.enforce_ledger_entry_integrity() from public, anon, authenticated;
revoke all on function public.enforce_journey_member_update() from public, anon, authenticated;
revoke all on function public.create_khidmat_duty_team(uuid, integer, date, text[], uuid) from public, anon;
revoke all on function public.replace_khidmat_duty_sathis(uuid, date, text[]) from public, anon;
revoke all on function public.delete_empty_khidmat_duty(uuid) from public, anon;
revoke all on function public.record_khidmat_transaction(uuid, text, numeric, text, text, text, text, text, timestamptz, text, timestamptz, text, text, text, text) from public, anon;
revoke all on function public.void_khidmat_transaction(uuid, uuid, text, timestamptz, text) from public, anon;
revoke all on function public.complete_khidmat_duty(uuid, timestamptz, text) from public, anon;
revoke all on function public.submit_khidmat_hisab(uuid, timestamptz, text) from public, anon;
revoke all on function public.reopen_khidmat_duty(uuid, text, timestamptz, text) from public, anon;
revoke all on function public.verify_khidmat_settlement(uuid, timestamptz, text, text, text) from public, anon;

grant execute on function public.create_khidmat_duty_team(uuid, integer, date, text[], uuid) to authenticated;
grant execute on function public.replace_khidmat_duty_sathis(uuid, date, text[]) to authenticated;
grant execute on function public.delete_empty_khidmat_duty(uuid) to authenticated;
grant execute on function public.record_khidmat_transaction(uuid, text, numeric, text, text, text, text, text, timestamptz, text, timestamptz, text, text, text, text) to authenticated;
grant execute on function public.void_khidmat_transaction(uuid, uuid, text, timestamptz, text) to authenticated;
grant execute on function public.complete_khidmat_duty(uuid, timestamptz, text) to authenticated;
grant execute on function public.submit_khidmat_hisab(uuid, timestamptz, text) to authenticated;
grant execute on function public.reopen_khidmat_duty(uuid, text, timestamptz, text) to authenticated;
grant execute on function public.verify_khidmat_settlement(uuid, timestamptz, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Strict membership-based Row Level Security policies (authenticated only)
-- ---------------------------------------------------------------------------

-- journeys (no invite_code stored here)
drop policy if exists journeys_select_member on public.journeys;
drop policy if exists journeys_update_admin on public.journeys;
create policy journeys_select_member on public.journeys
  for select to authenticated
  using (public.is_journey_member(id));
create policy journeys_update_admin on public.journeys
  for update to authenticated
  using (public.is_journey_admin(id))
  with check (public.is_journey_admin(id));

-- journey_invites (admin-only!)
drop policy if exists journey_invites_select_admin on public.journey_invites;
create policy journey_invites_select_admin on public.journey_invites
  for select to authenticated
  using (public.is_journey_admin(journey_id));

-- journey_members
drop policy if exists journey_members_select on public.journey_members;
drop policy if exists journey_members_update_admin on public.journey_members;
drop policy if exists journey_members_delete_admin on public.journey_members;
create policy journey_members_select on public.journey_members
  for select to authenticated
  using (auth_user_id = auth.uid() or public.is_journey_member(journey_id));
create policy journey_members_update_admin on public.journey_members
  for update to authenticated
  using (public.is_journey_admin(journey_id))
  with check (public.is_journey_admin(journey_id));
create policy journey_members_delete_admin on public.journey_members
  for delete to authenticated
  using (public.is_journey_admin(journey_id) and auth_user_id is distinct from auth.uid());

-- fund_accounts
drop policy if exists fund_accounts_select on public.fund_accounts;
drop policy if exists fund_accounts_insert on public.fund_accounts;
drop policy if exists fund_accounts_update on public.fund_accounts;
create policy fund_accounts_select on public.fund_accounts
  for select to authenticated using (public.is_journey_member(journey_id));
create policy fund_accounts_insert on public.fund_accounts
  for insert to authenticated with check (public.can_write_journey(journey_id));
create policy fund_accounts_update on public.fund_accounts
  for update to authenticated
  using (public.can_write_journey(journey_id))
  with check (public.can_write_journey(journey_id));

-- ledger_entries (append/void only; integrity trigger prevents financial tampering)
drop policy if exists ledger_entries_select on public.ledger_entries;
drop policy if exists ledger_entries_insert on public.ledger_entries;
drop policy if exists ledger_entries_update on public.ledger_entries;
create policy ledger_entries_select on public.ledger_entries
  for select to authenticated using (public.is_journey_member(journey_id));
create policy ledger_entries_insert on public.ledger_entries
  for insert to authenticated
  with check (
    public.can_write_journey(journey_id)
    and status = 'recorded'
    and created_by = auth.uid()
  );
create policy ledger_entries_update on public.ledger_entries
  for update to authenticated
  using (public.can_write_journey(journey_id))
  with check (public.can_write_journey(journey_id));

-- daily_closings
drop policy if exists daily_closings_select on public.daily_closings;
drop policy if exists daily_closings_insert on public.daily_closings;
drop policy if exists daily_closings_update on public.daily_closings;
create policy daily_closings_select on public.daily_closings
  for select to authenticated using (public.is_journey_member(journey_id));
create policy daily_closings_insert on public.daily_closings
  for insert to authenticated
  with check (
    public.can_write_journey(journey_id)
    and (closed_by is null or closed_by = auth.uid())
  );
create policy daily_closings_update on public.daily_closings
  for update to authenticated
  using (public.can_write_journey(journey_id))
  with check (
    public.can_write_journey(journey_id)
    and (closed_by is null or closed_by = auth.uid())
  );

-- Khidmat tables: SELECT only via RLS; ALL mutations MUST use validated SECURITY DEFINER RPCs.
drop policy if exists khidmat_duties_select on public.khidmat_duties;
drop policy if exists khidmat_duties_insert on public.khidmat_duties;
drop policy if exists khidmat_duties_update on public.khidmat_duties;
drop policy if exists khidmat_duties_delete_empty on public.khidmat_duties;
create policy khidmat_duties_select on public.khidmat_duties
  for select to authenticated using (public.is_journey_member(journey_id));

drop policy if exists khidmat_duty_sathis_select on public.khidmat_duty_sathis;
drop policy if exists khidmat_duty_sathis_insert on public.khidmat_duty_sathis;
drop policy if exists khidmat_duty_sathis_delete on public.khidmat_duty_sathis;
create policy khidmat_duty_sathis_select on public.khidmat_duty_sathis
  for select to authenticated
  using (exists (
    select 1 from public.khidmat_duties d
    where d.id = khidmat_duty_sathis.duty_id and public.is_journey_member(d.journey_id)
  ));

drop policy if exists khidmat_transactions_select on public.khidmat_transactions;
drop policy if exists khidmat_transactions_insert on public.khidmat_transactions;
drop policy if exists khidmat_transactions_update on public.khidmat_transactions;
create policy khidmat_transactions_select on public.khidmat_transactions
  for select to authenticated using (public.is_journey_member(journey_id));

drop policy if exists khidmat_settlements_select on public.khidmat_settlements;
drop policy if exists khidmat_settlements_insert on public.khidmat_settlements;
create policy khidmat_settlements_select on public.khidmat_settlements
  for select to authenticated
  using (exists (
    select 1 from public.khidmat_duties d
    where d.id = khidmat_settlements.duty_id and public.is_journey_member(d.journey_id)
  ));

-- ---------------------------------------------------------------------------
-- 7. Enable Realtime publication for live multi-device sync
-- ---------------------------------------------------------------------------

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'journeys',
    'ledger_entries',
    'daily_closings',
    'khidmat_duties',
    'khidmat_transactions',
    'khidmat_settlements'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', tbl);
    exception when duplicate_object then
      null;
    end;
  end loop;
end $$;
