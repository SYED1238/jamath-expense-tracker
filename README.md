# Jamath Hisab — 40-Day Expense Tracker

Mobile-first shared-fund ledger for a 40-day Jamath journey. Unequal contributions are pooled; expenses are recorded with day, category, payer and payment method; daily cost per traveller uses actual headcount.

## Features
- 40-day calendar with daily expense history and close/reopen controls
- Unequal contribution register and pooled fund summary
- Expense ledger, categories, payer and payment source
- Daily headcount and per-person cost metric (not an amount owed)
- CSV export and JSON backup
- Responsive cream/plum/coral interface inspired by SMM Ramanagara
- Supabase schema foundation with RLS enabled and no permissive default policies

## Run
```bash
npm install
npm run dev
npm test
npm run build
```

## Supabase
Apply `supabase/migrations/0001_initial_schema.sql`, then configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from `.env.example`. RLS is enabled but membership policies, auth, realtime sync and secure receipt storage are not yet implemented. Current app persists data in the current browser's local storage; do not use it as the authoritative shared ledger until backend controls are complete.

Never place `sb_secret_` or service-role keys in browser code, `VITE_*` variables or Git. Rotate any secret shared in chat.

## Accounting
Contributions are pooled without equalising individual amounts. Personal out-of-pocket expenses reduce the common fund only when reimbursed. Transfers between fund accounts are not expenses. Daily per-person cost is a reporting average, not an individual debt. See `docs/ACCOUNTING_MODEL.md`.
