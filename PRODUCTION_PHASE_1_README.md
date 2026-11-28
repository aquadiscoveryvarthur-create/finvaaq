# FINVA — Production Phase 1: Data Protection & Preflight

## What this release actually does

1. Improves `data.json` write durability using `fsync` before atomic replacement (still a single-server local-test database).
2. Adds a **read-only** integrity check: `npm run preflight`.
3. Adds encrypted backup creation, verification, and safe recovery COPY creation (AES-256-GCM + scrypt). No active login sessions are included in backups.
4. Adds a **draft** normalized PostgreSQL schema for a planned transactional migration.
5. Adds no-index/no-cache headers to static test pages.

## Installation (Windows PC)

**Back up your existing project and `data.json` first.**

1. Stop the running server (`Ctrl+C`).
2. Extract this ZIP. Copy `server/index.js` and the new `tools` and `postgres` folders to your existing FINVA project.
3. If you replace `package.json`, you get two convenient new commands (`npm run preflight` and `npm run backup`). No extra npm packages are required.
4. **DO NOT** copy, replace, or delete your `data.json`, `public/shop.html`, `public/index.html`, payment QR, or `server/finva-integrations.js`.
5. Run `npm run preflight`, then `npm test`, and start using `npm start`.
6. Visit `http://localhost:3000/shop` and confirm the catalogue, cart, login, and simulation order still work.

## Make an encrypted backup (Windows Command Prompt)

Choose a private 16+ character passphrase and do not share it:

```bat
set "FINVA_BACKUP_PASSPHRASE=YOUR_PRIVATE_LONG_PASSPHRASE"
npm run backup
```

Keep the generated `private-backups/*.encrypted.json` file away from the public web folder and maintain a second offline copy. **If you lose your passphrase, the encrypted backup cannot be recovered.**

Verify a specific backup:

```bat
node tools/finva-safe-backup.mjs verify "private-backups\YOUR_BACKUP_FILE.encrypted.json"
```

Make a **separate recovery copy** without replacing active data:

```bat
node tools/finva-safe-backup.mjs restore-copy "private-backups\YOUR_BACKUP_FILE.encrypted.json" "restore-check.json"
```

Remove the environment variable afterwards with `set FINVA_BACKUP_PASSPHRASE=`. `restore-check.json` contains private unencrypted records and must be stored securely or deleted after a test.

## Public launch blockers — NOT finished in this ZIP

- A live PostgreSQL connection and transactional migration of orders, inventory, users, and payments. `postgres/001_schema_draft.sql` is a starting design, **not** a running migration.
- Strong production authentication: remove on-screen test OTP, configure and independently verify a real OTP provider, protect sessions and owner/admin accounts.
- Internet hosting with TLS/HTTPS, strict CORS, domain setup, rate limiting at the proxy, session storage, monitoring, least-privilege database access, and automatic offsite backups with regular restore drills.
- Payment reconciliation and cancellation/refund policies. For now, UPI is manually verified. Never equate screenshots with actual bank receipt.
- Validate the Aqua Discovery QR recipient and provide appropriate business/legal documents for FINVA.

The app still **refuses `NODE_ENV=production`** intentionally. Do not remove that guard or expose this server to the public Internet.
