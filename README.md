# Jamath Hisab — 40-Day Expense Tracker

A mobile-first shared-fund ledger for a 40-day Jamath journey. Different contributions enter one common pool. Expenses are recorded with payer, method, category and day. The system reports daily spend, estimated cost per traveller and the final fund position.

## Run locally

```bash
npm install
npm run dev
npm test
npm run build
```

## Supabase
Apply `supabase/migrations/0001_initial_schema.sql`, then configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` using `.env.example`. RLS is enabled and intentionally has no permissive policies yet. Complete and test membership-based policies before enabling multi-user access.

Never put `sb_secret_` or service-role keys in browser code, `VITE_` variables, or Git. Rotate any secret shared in chat.

## Accounting rules
- Contributions are unequal but pooled.
- A fund-paid expense reduces the fund; a personal out-of-pocket claim reduces it only when reimbursed.
- Cash/bank/UPI transfers are not expenses.
- Daily cost per person is daily spend divided by actual attendance. It is an informational average, not a debt.
- Day close records headcount and physical cash/bank reconciliation.

The current starter UI uses browser local storage. Supabase authentication, membership RLS, receipt storage, realtime sync and server-side audit controls remain to be implemented before using it as the authoritative live ledger.