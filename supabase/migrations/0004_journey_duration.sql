-- Jamath Hisab — Variable Journey Duration (3 days, 40 days, 4 months / 120 days, or Custom 1-365 days)
-- Apply AFTER 0001_initial_schema.sql, 0002_khidmat_hisab.sql, and 0003_activate_supabase.sql.

do $$
begin
  if to_regclass('public.journey_invites') is null then
    raise exception 'Run supabase/migrations/0003_activate_supabase.sql before 0004_journey_duration.sql.';
  end if;
end $$;

-- 1. Add duration_days column on journeys (default 40 keeps existing journeys intact).
alter table public.journeys
  add column if not exists duration_days integer not null default 40;

do $$
declare
  c_name text;
begin
  select con.conname into c_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'journeys'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%duration_days%';
  if c_name is not null then
    execute format('alter table public.journeys drop constraint %I', c_name);
  end if;
end $$;

alter table public.journeys
  add constraint journeys_duration_days_check check (duration_days between 1 and 365);

-- 2. Widen day_number CHECK constraints from 1..40 to 1..365 across journey tables.
do $$
declare
  tbl text;
  c_name text;
begin
  foreach tbl in array array['ledger_entries', 'daily_closings', 'khidmat_duties'] loop
    for c_name in
      select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
      where nsp.nspname = 'public'
        and rel.relname = tbl
        and con.contype = 'c'
        and pg_get_constraintdef(con.oid) ilike '%day_number%'
    loop
      execute format('alter table public.%I drop constraint %I', tbl, c_name);
    end loop;
  end loop;
end $$;

alter table public.ledger_entries
  add constraint ledger_entries_day_number_check check (day_number is null or day_number between 1 and 365);
alter table public.daily_closings
  add constraint daily_closings_day_number_check check (day_number between 1 and 365);
alter table public.khidmat_duties
  add constraint khidmat_duties_day_number_check check (day_number between 1 and 365);

-- 3. Prevent shrinking duration_days below any day that already has entries.
create or replace function public.enforce_journey_duration_update()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_max_day integer := 0;
begin
  if new.duration_days is null or new.duration_days < 1 or new.duration_days > 365 then
    raise exception 'Journey duration must be between 1 and 365 days.';
  end if;

  if tg_op = 'UPDATE' and new.duration_days < old.duration_days then
    select greatest(
      coalesce((select max(day_number) from public.ledger_entries where journey_id = new.id and status <> 'void' and day_number is not null), 0),
      coalesce((select max(day_number) from public.khidmat_duties where journey_id = new.id), 0),
      coalesce((select max(day_number) from public.daily_closings where journey_id = new.id and closed = true), 0)
    ) into v_max_day;

    if new.duration_days < v_max_day then
      raise exception 'Cannot shorten journey below Day %, which already has recorded data.', v_max_day;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists journeys_duration_update_trg on public.journeys;
create trigger journeys_duration_update_trg
  before insert or update on public.journeys
  for each row execute function public.enforce_journey_duration_update();

revoke all on function public.enforce_journey_duration_update() from public, anon, authenticated;

-- 4. Update create_journey_with_owner to accept p_duration_days (drop old 4-arg overload cleanly).
drop function if exists public.create_journey_with_owner(text, date, int, text);
create or replace function public.create_journey_with_owner(
  p_name text default '40-Day Jamath Journey',
  p_start_date date default null,
  p_default_headcount int default 24,
  p_owner_display_name text default 'Admin',
  p_duration_days int default 40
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
  if p_duration_days is null or p_duration_days < 1 or p_duration_days > 365 then
    raise exception 'Journey duration must be between 1 and 365 days.';
  end if;

  insert into public.journeys (name, start_date, default_headcount, duration_days)
  values (
    coalesce(nullif(trim(p_name), ''), p_duration_days || '-Day Jamath Journey'),
    p_start_date,
    p_default_headcount,
    p_duration_days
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
    'duration_days', v_journey.duration_days,
    'invite_code', v_code,
    'role', 'admin'
  );
end;
$$;

-- 5. Return duration_days from join_journey_by_code as well.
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
    'duration_days', v_journey.duration_days,
    'invite_code', case when v_member.role = 'admin' then v_invite.invite_code else null end,
    'role', v_member.role
  );
end;
$$;

-- 6. Validate Khidmat duty day_number against the journey's configured duration_days.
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
  v_duration integer;
  v_duty_id uuid;
  v_clean text[];
  v_name text;
  v_idx integer := 0;
begin
  if auth.uid() is null or not public.can_write_journey(p_journey_id) then
    raise exception 'Permission denied: Finance or Admin role required.';
  end if;
  select duration_days into v_duration from public.journeys where id = p_journey_id;
  if v_duration is null then
    raise exception 'Journey not found.';
  end if;
  if p_day_number is null or p_day_number < 1 or p_day_number > v_duration then
    raise exception 'Day number must be between 1 and %.', v_duration;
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

revoke all on function public.create_journey_with_owner(text, date, int, text, int) from public, anon;
revoke all on function public.join_journey_by_code(text, text) from public, anon;
revoke all on function public.create_khidmat_duty_team(uuid, integer, date, text[], uuid) from public, anon;
grant execute on function public.create_journey_with_owner(text, date, int, text, int) to authenticated;
grant execute on function public.join_journey_by_code(text, text) to authenticated;
grant execute on function public.create_khidmat_duty_team(uuid, integer, date, text[], uuid) to authenticated;
