# Jamath Hisab accounting rules

- Different amounts are accepted from contributors and pooled into one common fund.
- A fund-paid expense reduces the common fund. A member-paid personal expense is a reimbursement claim and does not reduce the fund until reimbursed.
- Transfers between cash, bank and UPI accounts are balance movements, not spending.
- Daily per-person cost = approved daily expenses / actual attendance. This is a reporting metric, not a personal debt or settlement.
- Day close records headcount and reconciled physical cash/bank balances.
- Corrections should be auditable; avoid silently deleting or overwriting financial records.

Production requirements before real group use: authenticated users, membership/role-based RLS, immutable audit trail, secure receipt storage, approval flow, backups, realtime sync and tested final reconciliation. Current UI uses local browser storage only.
