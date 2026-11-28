# AquaOps — Combined Order Processing

Picking, Packing, and Dispatch are now combined under one **Order processing** menu item, with Pick, Pack and Dispatch buttons. Existing server permissions are retained.

## Install
1. Stop AquaOps with Ctrl+C.
2. Back up your existing data.json.
3. Extract the ZIP.
4. Copy ONLY `public/index.html` into the existing AquaOps project's `public` folder.
5. Restart with `npm start`, then press Ctrl+Shift+R in Chrome.

Do not replace data.json or server/index.js. This is a frontend-only change.

## Test
Sign in as Owner, open Order processing, and switch between Pick, Pack, and Dispatch. Complete a test order through all three steps. Stock, Packing, and Dispatch users see only their own step. Simulation mode is unchanged.
