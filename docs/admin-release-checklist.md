# Admin hardening release checklist

This branch contains four database migrations that must be applied before deploying the matching application code:

1. `20261228150000_admin_adjust_idempotency.sql`
   - Adds the idempotent admin balance-deduction RPC.
   - Keeps balance changes and ledger writes in one transaction.
   - Restricts RPC execution to `service_role`.

2. `20261228151000_admin_audit_log.sql`
   - Adds the admin audit log and indexes.
   - Adds `updated_by` to model setting tables.
   - Adds transactional triggers for balance and model-setting changes.
   - Keeps the audit table unavailable to anonymous and authenticated client roles.

3. `20261228153000_remove_obsolete_cron_jobs.sql`
   - Removes only two scheduled requests whose routes no longer exist and currently return 404.
   - Leaves the active video monitor, Telegram progress, and activity dispatch schedules untouched.

4. `20261228154000_harden_trigger_search_path.sql`
   - Sets a fixed empty search path on the existing aspect-ratio fallback trigger function.

## Required release order

1. Back up and review the production database.
2. Apply all four migrations in timestamp order only after explicit production approval.
3. Verify the new RPC, audit table, columns, triggers, grants, and RLS.
4. Deploy the application branch only after the migrations are confirmed.
5. Verify admin pagination, filters, balance idempotency, audit history, model settings, and website/Telegram synchronization.
6. Confirm the background monitor schedule separately. Do not assume it is active merely because the route exists.

## Manual verification checklist

- [ ] Customer list returns all accounts across pages, 50 per page.
- [ ] Search supports customer name, email, account ID, and Telegram identifier.
- [ ] Filters return admins, regular customers, positive balances, and zero balances.
- [ ] A repeated top-up request with the same reference does not credit twice.
- [ ] A repeated deduction request with the same reference does not deduct twice.
- [ ] Insufficient balance is rejected without creating a ledger entry.
- [ ] Balance changes appear in the ledger and admin audit history.
- [ ] Model price, display-name, and visibility changes create audit entries.
- [ ] Model settings are shared by website and Telegram, with website refresh while Studio is open and Telegram rechecks at confirmation.
- [ ] If the retail price changes between display and submit, website and Telegram require reconfirmation before any balance charge.
- [ ] If model settings cannot be read, the customer-facing model list fails closed.
- [ ] No paid generation test is performed without separate approval.
- [ ] No deployment or production configuration change occurs without explicit approval.

