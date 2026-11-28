# AquaOps worker panel upgrade

Adds fish details and a checklist to Packing; adds carrier verification and shipment reference to Dispatch; adds one-click success actions, issue controls, and recorded packing evidence. The existing JSON data store remains in use (this is **not** a PostgreSQL migration).

## Install
1. Stop the old server (Ctrl+C). Back up the whole existing project and its data file.
2. Extract this archive. Copy the old `data.json` into the matching new project folder if the previous deployment used that file. Do not overwrite the new source files.
3. In the `aquaops-admin` folder run `npm start` (Node.js 20+).
4. Open `http://localhost:3000`, sign in, and test with simulated orders.

## Safety
Do not treat the test route approval as actual live-fish carrier approval. Real shipments must have confirmed carrier approval. Verify roles, concurrency, database transactions, cancellation/refund paths, and audit logs before production.
