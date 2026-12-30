# Khidmat Hisab — implementation notes

## Agreed operating model
- One Khidmat duty per journey day.
- Exactly two named Sathis share a single custody balance.
- The Ameer can issue an initial advance and multiple additional advances during the duty.
- Purchases are recorded as paid from the shared advance or from a Sathi's personal money.
- Cash returns are recorded separately and can happen after the duty day.
- Personal purchases create a reimbursement due; the Ameer records reimbursement as its own transaction.
- Remaining cash is returned to the Ameer. A new day's duty starts with a fresh advance.
- Duties may be marked complete, submitted later, and settled only after the custody balance and reimbursement due reach zero.

## Accounting
- Cash with Sathis = advances − purchases paid from shared advance − cash returned.
- Reimbursement due = personal purchases − reimbursements paid.
- Shared-advance purchases reduce the main journey fund once.
- Personal purchases appear as journey costs but do not reduce the fund until reimbursed.
- Reimbursement reduces the main fund but is not counted as a second journey purchase.
- Advances and returns are custody transfers, not expenses.
- A negative/over-return balance is rejected by the transaction rules.

## Time integrity
- `occurredAt` records the event time selected from the submitting phone's local date/time field.
- `timezone` records that phone's IANA timezone.
- `recordedAt` and `recordedTimezone` record when and where the app stored the transaction on the device.
- `serverReceivedAt` remains null in local mode. The database migration provides `server_received_at DEFAULT now()` for the eventual server receipt timestamp.
- A delayed submission keeps the original `occurredAt` and journey day.

## Current implementation boundary
The React module is offline/localStorage-first; small transaction records are kept in localStorage and receipt image blobs are kept separately in IndexedDB. JSON backups do not include receipt image files. The migration is a schema foundation only. Authentication, Ameer/Sathi authorization, RLS policies, Supabase writes, receipt Storage uploads, multi-device synchronization and cross-device conflict handling are not yet enabled. Do not use the local data store as the official shared ledger.


## Database RPC contract
The migration includes invoker-security RPC functions for atomic duty creation, validated transaction insertion, late-submission invalidation, hisab submission and Ameer verification. Duty creation must call `create_khidmat_duty` rather than inserting the duty row and Sathi rows in separate HTTP requests, because the deferred database constraint checks that both Sathi assignments exist at commit. These functions still require authenticated membership/role RLS policies and grants before browser use; no anonymous/public policies are installed by this migration.

- The Sathi-count trigger is a restricted security-definer invariant check; user-facing RPCs remain security-invoker and are granted only to authenticated users. Actual use still requires membership/role RLS policies.

- Duty-completion actions store the phone event timestamp and IANA timezone; the server also receives a database timestamp when the RPC is called.


## Apply the Supabase migration
1. Confirm migration `0001_initial_schema.sql` has already succeeded.
2. Open the Supabase SQL Editor and run `0002_khidmat_hisab.sql` once.
3. Verify the four new tables and four RPC entry points exist.
4. Do not add public/anonymous policies or disable RLS. Authenticated membership and role-based policies must be designed and tested before enabling cloud writes.
