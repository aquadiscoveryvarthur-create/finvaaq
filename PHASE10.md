# AquaOps Phase 10 — Data Safety & Backup (Simulation)

This release extends the tested Phase 9 system. It makes **no database migration** and does not change current inventory, orders, or staff records during upgrade.

## New functionality

- Owner-only **Data safety** screen in the navigation.
- **Download private database backup**: creates a complete offline JSON backup, but excludes live login sessions. A `backup_export` event is recorded in audit history.
- **Read-only data checks**: looks for missing product/inventory references, negative/invalid stock, overcommitted stock, reservation mismatches for active orders, missing shipment records, duplicate SKUs and duplicate shipments.
- **Safer database writes**: writes a new temporary file and replaces `data.json` after the write completes, reducing the risk of truncated files if interrupted.
- A **manual offline restore utility** (`tools/restore-backup.mjs`) that validates a backup, makes another copy of the current database and clears login sessions. Restore is **never automatic**.

Important: these are basic checks, **not a full financial audit or a substitute for regular backups**. Real customer payments and messages remain disabled.

## Install on Windows — preserve your existing data

1. Stop AquaOps (`Ctrl+C` in its Command Prompt window).
2. Open your installed `aquaops-admin` directory. Make a **separate private copy** of its existing `data.json` before upgrading (for example in a private folder outside the project).
3. Extract this ZIP to a separate location. Copy its `server/index.js` and `public/index.html` into the matching folders in your installed AquaOps project.
4. Copy `tools/restore-backup.mjs` into your existing project's `tools` directory. Optional but recommended: copy `tests/phase10.test.mjs`, `PHASE10.md`.
5. **Do not overwrite or delete your existing `data.json`.** The ZIP intentionally does **not** include one.
6. Run `npm start` from your installed project and refresh `http://localhost:3000` with `Ctrl+Shift+R`.
7. Sign in as Owner → open **Data safety** → review the integrity report → click **Download private database backup**. Keep it in a private, backed-up folder. Never publish it or upload it to shared spreadsheets.

## Test checklist

- Owner sees **Data safety**; Admin, Stock, Packing, and Dispatch do not.
- Owner can run diagnostics and download an `aquaops-private-backup-YYYY-MM-DD.json` file.
- The backup contains the orders and inventory from your test system; it **also includes confidential customer details and password hashes**. No active login sessions are included.
- Exporting a backup should add a `backup_export` audit event.
- Existing order, stock, packing, dispatch, reports, alerts and operations screens should still work.
- To run automated backend tests without modifying your actual PC data: `npm test` (Node.js 20+).

## Recover manually from a private backup — only when needed

**CAUTION:** Restoring a backup replaces current test records with the backup's older records. Any orders or stock changes made after that backup will be lost from the active database (the utility saves a copy of the pre-restore database). Do not run this unless you intentionally want to recover an older database.

1. Stop the AquaOps server (`Ctrl+C`).
2. Open Command Prompt **inside your installed `aquaops-admin` directory**.
3. Run: `node tools/restore-backup.mjs "C:\\Users\\YOUR_USERNAME\\Downloads\\aquaops-private-backup-YYYY-MM-DD.json"` with the actual full backup file path.
4. The script validates the file and saves the current `data.json` to a `data-before-restore-...json` file if one exists, then restores the saved test records without active login sessions.
5. Restart the server (`npm start`), sign in again, and verify stock and orders.

**Security:** Both the downloaded backup and `data-before-restore-...json` can contain private customer and staff information. Keep them off public storage. This is a **local test system**, not a production-grade disaster-recovery setup.
