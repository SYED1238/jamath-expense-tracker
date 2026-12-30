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
Supabase project: `pvaxjctpyfwgmraecwia`. The `.env.example` includes the project URL. Set `VITE_SUPABASE_PUBLISHABLE_KEY` to the project's publishable key in your local `.env` and hosting environment. `src/lib/supabase.js` initializes the browser client, but the current UI still persists to this device's local storage. Apply `supabase/migrations/0001_initial_schema.sql`, implement and test membership-based RLS policies, authentication, receipt storage and realtime sync before using it as the authoritative shared ledger.

Never place `sb_secret_` or service-role keys in browser code, `VITE_*` variables or Git. Rotate any secret shared in chat.

## Accounting
Contributions are pooled without equalising individual amounts. Personal out-of-pocket expenses reduce the common fund only when reimbursed. Transfers between fund accounts are not expenses. Daily per-person cost is a reporting average, not an individual debt. See `docs/ACCOUNTING_MODEL.md`.

## Install as a PWA
- The Vite build generates a web app manifest and service worker through `vite-plugin-pwa`.
- The app uses standalone display mode and pre-caches the production app shell for offline launch.
- On Android Chrome, open the deployed HTTPS site and use the **Install app** button or Chrome menu → **Install app**.
- On iPhone/iPad Safari, use Share → **Add to Home Screen**.
- After a new deployment, the service worker updates the app automatically.

Note: offline mode keeps this device's localStorage data available; it does not sync records between devices. Shared cloud sync still requires authenticated Supabase integration and membership-based RLS policies.


## Khidmat module
The Khidmat module supports one shared daily cash duty for two assigned Sathis, multiple advances, purchases paid from the shared advance or personal money, cash returns, personal-expense reimbursements, delayed hisab submission and Ameer settlement verification. Each transaction stores the phone event timestamp and timezone separately from the device-recorded timestamp; the Supabase migration also records the database receipt timestamp.

The module is currently offline/localStorage-first, consistent with the rest of the app. Receipt photos are kept in local IndexedDB storage (maximum 3 MB per image) and are not uploaded to Supabase yet. JSON backups do not include receipt image files. Apply `supabase/migrations/0002_khidmat_hisab.sql` after the initial schema when preparing the cloud backend. This migration enables RLS and deliberately installs no access policies; do not expose the new tables until authenticated membership and Ameer/Sathi role policies are implemented and tested. Do not use browser-local records as the shared authoritative ledger.
