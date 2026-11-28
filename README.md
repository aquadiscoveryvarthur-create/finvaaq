# AquaOps Admin — Phase 1 working development build

Internal administration prototype based on the supplied Aquarium E-Commerce & Warehouse Management System roadmap.

## Start

Requires Node.js 20+. No npm packages required.

```bash
npm start
```

Open http://127.0.0.1:3000. On the first run, enter the owner email and a password of at least 12 characters. This creates the first owner account. Subsequent runs use that login.

## Included

- Owner account setup, password hashing, bearer-token sessions, and server-side role checks
- Dashboard, fish SKU creation and editing API, categories listing
- Quantity-based stock receipt, quarantine/block, release and write-off with audit entries
- Inventory sellable calculation, reservation and stock validation
- Admin-only **manual test order** creation API; order status transitions, stock/picking/packing/dispatch workflow
- Packing checklist and approved-carrier guards at API level
- Delivery PIN zones (new zones disabled/unapproved by default)
- Read-only payments, complaints, customers, staff and audit views
- Role-specific navigation and operational reports

## Important limitations

This is a **development prototype**, not a complete production admin system. The frontend does not yet expose all backend capabilities, including product editing, staff creation, zone approvals, or manual test order creation. The server stores records in a JSON file, not PostgreSQL. Do not use it with real customer data, real payments, or live-fish shipments. Do not expose the server publicly. Login has no rate limiting or CSRF protection; there is no payment gateway, SMS, real carrier integration, photo storage, backups, migrations, or production monitoring. The UI's first-time setup convenience flow should be replaced by an explicit onboarding screen. Production requires stronger transaction handling, PostgreSQL row locking, and thorough tests for concurrent reservations.

Customer website/app UI is intentionally deferred.

## Next engineering milestone

Migrate to PostgreSQL, implement transaction-safe stock reservations and payment webhook idempotency, complete all admin forms, add tests and production authentication safeguards, then deploy a private staging environment.


## Test order workflow (added in this update)
1. Sign in with your existing owner account. Your existing database file is not bundled or overwritten.
2. In **Delivery zones**, add a 6-digit Bengaluru PIN and use **Approve test route**. This approval is for local simulation only, not real carrier validation.
3. In **Orders**, enter a test customer, select a fish SKU, quantity 10, and the approved PIN. Click **Create test order**.
4. In **Inventory**, verify `reserved` increased by 10, `physical` stayed unchanged, and `sellable` decreased by 10.
5. No real payment is collected or verified. Do not use this simulation as a live checkout.

This package updates the **Phase 1 JSON-storage application** you uploaded; it is not the PostgreSQL Phase 2 build. Preserve the existing `data` directory when upgrading.
