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
set search_path = public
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
