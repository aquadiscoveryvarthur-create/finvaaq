# AquaOps Phase 3 — Order Details & Reliability

This development update adds a detailed in-page order view with fish photos, SKU, quantities, customer/PIN, rupee totals, packing evidence, shipment/tracking, delivery proof, and status history. It also adds a server-side guard against creating a second shipment for the same order.

## Upgrade an existing local installation

1. Stop the old server (Ctrl+C) and back up the entire project, especially `data.json`.
2. Extract this archive. Copy **only** `public/index.html` and `server/index.js` into the corresponding paths in your existing AquaOps folder.
3. **Do not replace your `data.json`.** This ZIP does not contain a data file.
4. Restart using `npm start`, then refresh Chrome using Ctrl+Shift+R.
5. In Orders, click **View Details** and verify the fish lines, history and shipment information. Test only with simulated orders.

## Limitations

This is still a single-process JSON-backed prototype, not PostgreSQL. It is not ready for actual payments, shipments, concurrent order processing, or public hosting. Delivery proof is a text reference, not a signed photo. Cancellation/refunds and full staff-management UI remain future work.
