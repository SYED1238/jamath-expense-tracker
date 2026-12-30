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
Supabase project: `pvaxjctpyfwgmraecwia`. The `.env.example` includes the project URL and publishable key. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in your local `.env` and hosting environment (Vercel/Netlify/Cloudflare Pages) and redeploy.

To activate cloud sync, auth, invite codes, and Realtime updates:
1. In the Supabase SQL Editor, run `supabase/migrations/0001_initial_schema.sql`, `0002_khidmat_hisab.sql`, and `0003_activate_supabase.sql` in order.
2. Open the app, tap the **Local** status pill in the header (or **Journey settings → Connect Supabase cloud**), create an account or sign in.
3. Create a cloud journey (optionally checking **Upload existing local records** to migrate your device data) or join an existing journey with its 8-character invite code.
4. New members join as read-only **Viewers**; an **Admin** can promote trusted members to **Finance** or **Admin** from the Cloud Sync dialog.

Receipt photos stay in local IndexedDB (max 3 MB per image) and are not yet uploaded to Supabase Storage. Never place `sb_secret_` or service-role keys in browser code, `VITE_*` variables or Git. Rotate any secret shared in chat.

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
