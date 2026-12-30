-- Khidmat Hisab: additive schema migration
-- Apply only after 0001_initial_schema.sql has been applied.
-- RLS is enabled with no permissive policies until authenticated journey membership is configured.

create table public.khidmat_duties (
  id uuid primary key default gen_random_uuid(),
  journey_id uuid not null references public.journeys(id) on delete cascade,
  day_number integer not null check (day_number between 1 and 40),
  duty_date date not null,
  status text not null default 'assigned'
    check (status in ('assigned','in_progress','awaiting_hisab','submitted','partially_settled','settled')),
  completed_at timestamptz,
  completed_timezone text,
  submitted_at timestamptz,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (journey_id, day_number)
);

create table public.khidmat_duty_sathis (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.khidmat_duties(id) on delete cascade,
  sathi_number smallint not null check (sathi_number in (1,2)),
  display_name text not null,
  auth_user_id uuid references auth.users(id) on delete set null,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now(),
  unique (duty_id, sathi_number)
);

create table public.khidmat_transactions (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.khidmat_duties(id) on delete cascade,
  journey_id uuid not null references public.journeys(id) on delete cascade,
  transaction_type text not null
    check (transaction_type in ('advance','expense','return','reimbursement','reversal')),
  amount numeric(12,2) not null check (amount > 0),
  description text not null,
  category text,
  expense_source text check (expense_source in ('shared_advance','personal')),
  paid_by_name text,
  payment_method text not null default 'Cash',
  occurred_at timestamptz not null,
  event_timezone text not null,
  device_recorded_at timestamptz not null,
  device_timezone text not null,
  server_received_at timestamptz not null default now(),
  receipt_path text,
  receipt_name text,
  notes text,
  corrects_transaction_id uuid references public.khidmat_transactions(id),
  linked_ledger_entry_id uuid references public.ledger_entries(id),
  status text not null default 'recorded' check (status in ('recorded','void')),
  recorded_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  check (
    (transaction_type = 'expense' and expense_source is not null)
    or (transaction_type <> 'expense' and expense_source is null)
  )
);

create table public.khidmat_settlements (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.khidmat_duties(id) on delete cascade,
  submission_revision integer not null default 1 check (submission_revision >= 1),
  submitted_at timestamptz,
  submitted_timezone text,
  server_received_at timestamptz not null default now(),
  verified_at timestamptz,
  verified_timezone text,
  verified_by uuid references auth.users(id),
  status text not null default 'submitted'
    check (status in ('submitted','partially_settled','settled')),
  cash_with_sathis numeric(12,2) not null default 0 check (cash_with_sathis >= 0),
  reimbursement_due numeric(12,2) not null default 0 check (reimbursement_due >= 0),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (duty_id, submission_revision)
);

create index khidmat_duties_journey_day_idx
  on public.khidmat_duties(journey_id, day_number);

create index khidmat_transactions_duty_time_idx
  on public.khidmat_transactions(duty_id, occurred_at);

create index khidmat_transactions_journey_idx
  on public.khidmat_transactions(journey_id, transaction_type, occurred_at desc);

alter table public.khidmat_duties enable row level security;
alter table public.khidmat_duty_sathis enable row level security;
alter table public.khidmat_transactions enable row level security;
alter table public.khidmat_settlements enable row level security;

comment on table public.khidmat_duties is
  'One shared-cash Khidmat duty per journey day, assigned to two Sathis.';
comment on table public.khidmat_transactions is
  'Append-only cash advances, expenses, returns and reimbursements. occurred_at is phone event time; server_received_at is database receipt time.';
comment on column public.khidmat_transactions.expense_source is
  'shared_advance expenses reduce cash custody; personal expenses create an amount due for reimbursement.';
comment on table public.khidmat_settlements is
  'Ameer submission and verification record; only settled after cash custody and reimbursement due reach zero.';

-- Intentionally no policies here. Do not expose these tables via anon access.
-- Add journey-membership and role policies only after authentication is configured.


-- Enforce exactly two distinct Sathi assignments for every committed duty.
create unique index khidmat_duty_sathi_name_unique
  on public.khidmat_duty_sathis(duty_id, lower(display_name));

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

    if assignment_count <> 2 then
      raise exception 'A Khidmat duty must have exactly two Sathi assignments.';
    end if;
  end if;

  return null;
end;
$$;

create constraint trigger khidmat_duty_two_sathis_check
  after insert or update on public.khidmat_duties
  deferrable initially deferred
  for each row execute function public.enforce_two_khidmat_sathis();

create constraint trigger khidmat_assignments_two_sathis_check
  after insert or update or delete on public.khidmat_duty_sathis
  deferrable initially deferred
  for each row execute function public.enforce_two_khidmat_sathis();


-- Create the duty and its two Sathi rows in one database transaction.
-- The deferred constraint trigger above requires both assignments at COMMIT.
create or replace function public.create_khidmat_duty(
  p_journey_id uuid,
  p_day_number integer,
  p_duty_date date,
  p_sathi_one_name text,
  p_sathi_two_name text
)
returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_duty_id uuid;
begin
  if p_day_number < 1 or p_day_number > 40 then
    raise exception 'Day number must be between 1 and 40.';
  end if;
  if nullif(trim(p_sathi_one_name), '') is null
     or nullif(trim(p_sathi_two_name), '') is null then
    raise exception 'Both Khidmat Sathi names are required.';
  end if;
  if lower(trim(p_sathi_one_name)) = lower(trim(p_sathi_two_name)) then
    raise exception 'The two Khidmat Sathis must be different people.';
  end if;

  insert into public.khidmat_duties (
    journey_id, day_number, duty_date, created_by
  ) values (
    p_journey_id, p_day_number, p_duty_date, auth.uid()
  ) returning id into v_duty_id;

  insert into public.khidmat_duty_sathis (duty_id, sathi_number, display_name)
  values
    (v_duty_id, 1, trim(p_sathi_one_name)),
    (v_duty_id, 2, trim(p_sathi_two_name));

  return v_duty_id;
end;
$$;

-- Server-side validation for advances, shared-cash purchases, returns and reimbursements.
-- SECURITY INVOKER is intentional: table grants and RLS policies remain authoritative.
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
set search_path = public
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
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be greater than zero.';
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

  select * into v_duty
  from public.khidmat_duties
  where id = p_duty_id
  for update;

  if not found then
    raise exception 'Khidmat duty was not found or is not accessible.';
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

  -- A late transaction invalidates any previous submission; Sathis must submit the updated hisab.
  update public.khidmat_duties
  set submitted_at = null,
      status = case when completed_at is not null then 'awaiting_hisab' else 'in_progress' end
  where id = p_duty_id;

  return v_transaction_id;
end;
$$;

create or replace function public.submit_khidmat_hisab(
  p_duty_id uuid,
  p_submitted_at timestamptz,
  p_submitted_timezone text
)
returns uuid
language plpgsql
set search_path = public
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
  select * into v_duty
  from public.khidmat_duties
  where id = p_duty_id
  for update;
  if not found then raise exception 'Khidmat duty was not found or is not accessible.'; end if;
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

create or replace function public.verify_khidmat_settlement(
  p_duty_id uuid,
  p_verified_at timestamptz,
  p_verified_timezone text
)
returns uuid
language plpgsql
set search_path = public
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
  select * into v_duty
  from public.khidmat_duties
  where id = p_duty_id
  for update;
  if not found then raise exception 'Khidmat duty was not found or is not accessible.'; end if;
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
  select submitted_at into v_submitted_at from public.khidmat_settlements
  where duty_id = p_duty_id order by submission_revision desc limit 1;
  select submitted_timezone into v_submitted_timezone from public.khidmat_settlements
  where duty_id = p_duty_id order by submission_revision desc limit 1;

  insert into public.khidmat_settlements (
    duty_id, submission_revision, submitted_at, submitted_timezone,
    verified_at, verified_timezone, verified_by, status,
    cash_with_sathis, reimbursement_due
  ) values (
    p_duty_id, v_revision, v_submitted_at, v_submitted_timezone,
    p_verified_at, p_verified_timezone, auth.uid(), 'settled', 0, 0
  ) returning id into v_settlement_id;

  update public.khidmat_duties
  set status = 'settled'
  where id = p_duty_id;

  return v_settlement_id;
end;
$$;


-- Keep the RPC entry points unavailable to anonymous visitors.
-- Authenticated execution still depends on the journey membership RLS policies
-- that must be installed before the app switches from local mode to cloud mode.
revoke all on function public.create_khidmat_duty(uuid, integer, date, text, text) from public, anon;
revoke all on function public.record_khidmat_transaction(uuid, text, numeric, text, text, text, text, text, timestamptz, text, timestamptz, text, text, text, text) from public, anon;
revoke all on function public.submit_khidmat_hisab(uuid, timestamptz, text) from public, anon;
revoke all on function public.verify_khidmat_settlement(uuid, timestamptz, text) from public, anon;
revoke all on function public.enforce_two_khidmat_sathis() from public, anon, authenticated;

grant execute on function public.create_khidmat_duty(uuid, integer, date, text, text) to authenticated;
grant execute on function public.record_khidmat_transaction(uuid, text, numeric, text, text, text, text, text, timestamptz, text, timestamptz, text, text, text, text) to authenticated;
grant execute on function public.submit_khidmat_hisab(uuid, timestamptz, text) to authenticated;
grant execute on function public.verify_khidmat_settlement(uuid, timestamptz, text) to authenticated;


create or replace function public.complete_khidmat_duty(
  p_duty_id uuid,
  p_completed_at timestamptz,
  p_completed_timezone text
)
returns uuid
language plpgsql
set search_path = public
as $$
declare
  v_duty public.khidmat_duties%rowtype;
begin
  select * into v_duty
  from public.khidmat_duties
  where id = p_duty_id
  for update;
  if not found then raise exception 'Khidmat duty was not found or is not accessible.'; end if;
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

revoke all on function public.complete_khidmat_duty(uuid, timestamptz, text) from public, anon;
grant execute on function public.complete_khidmat_duty(uuid, timestamptz, text) to authenticated;
