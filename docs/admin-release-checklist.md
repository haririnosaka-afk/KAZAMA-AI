# KAZAMA AI full-system release checklist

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

## Full-system release checks

The release is not considered ready until the following areas have been reviewed and verified:

- [ ] Website authentication, account sessions, Studio, model catalog, upload, generation submission, history, playback, and download.
- [ ] Telegram account linking/login, model selection, reference upload, confirmation, progress, result delivery, and shared history.
- [ ] Model request payloads, allowed inputs, durations, resolutions, aspect ratios, price lookup, idempotency, timeout recovery, and provider status reconciliation against the supplied official API documentation.
- [ ] All new reference uploads are stored in Syln; legacy reference URLs are transferred to Syln before generation and temporary copies are cleaned up.
- [ ] Completed results from both generation paths are persisted to Syln by the background monitor, not only when a customer opens the result page.
- [ ] Telegram receives automatic SML progress updates and a result link after background completion; repeat delivery is checked against the stored delivery marker.
- [ ] Result download redirects are validated before following them.
- [ ] Customer-facing responses, Telegram messages, and operational logs do not include raw upstream errors or credentials.
- [ ] Casaku QRIS order creation, signature verification, amount matching, status polling, idempotent settlement, and account ownership.
- [ ] Affiliate referral attribution, commission accounting, withdrawal requests, and admin review.
- [ ] Admin permissions, customer pagination, balance operations, model controls, and audit history.
- [ ] Monitoring outbox delivery, background job polling, retry behavior, and cleanup schedules.
- [ ] Supabase security warnings are reviewed. Leaked-password protection and the public-schema extension warning remain separate infrastructure items requiring explicit approval and dependency review.

## Known items requiring owner/provider decision

- The supplied PosBot API documentation does not document an idempotency header or a client-supplied correlation reference for generation submission. A request timeout can therefore leave a local job in `submission_unknown`. The system must not blindly resubmit or match a provider transaction by model/time alone, because that could attach another customer's video. This case requires safe provider-side correlation support or manual reconciliation.
- Two existing catalog entries, `happywan_ref_480p_30s` and `happywan_ref_720p_30s`, are documented as HappyWan R2V while the current catalog display names identify them as Seedance R2V. Their labels are intentionally unchanged pending owner approval.
- Complete provider-name concealment is incompatible with the repository remaining public while provider endpoints and integration identifiers are stored in source. Do not change repository visibility or move integrations without owner approval.

## Verification boundaries

- A successful build and protected-route smoke test do not prove live database transactions or real generation flows.
- Database migrations, real provider submissions, real QRIS payments, and production configuration changes require separate approval.
- The public repository contains server-side integration code and endpoint identifiers. Customer-facing labels and errors can be neutralized, but those identifiers cannot be fully concealed while the repository remains public.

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

