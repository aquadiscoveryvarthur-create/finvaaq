# AquaOps clean-start upgrade

Extract to a **new folder**, not over the old test installation. Requires Node.js 20+. Run `npm start` inside `aquaops-admin` and open http://localhost:3000.

No `data.json` is included. First launch starts with no users, products, orders, inventory, or sessions; create a fresh owner login.

Changes: Orders shows View Details instead of Advance; order event history; optional delivery staff assignment; mandatory text proof reference on delivery. Fish photos, picking, packing and dispatch remain.

This is a local JSON-backed prototype, **not PostgreSQL or production-ready**. Do not use for real shipments or payments.
