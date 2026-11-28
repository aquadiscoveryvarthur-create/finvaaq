# Rupee pricing update

The Fish Catalogue price and Delivery Zones fee inputs now use Indian rupees (₹), including decimals (e.g., 49.50). Existing backend `pricePaise` and `feePaise` fields remain unchanged for safe integer monetary calculations. The UI converts rupees to paise on submission and displays monetary amounts in rupees.

To upgrade an existing installation, back up your folder and copy the new `public/index.html` file into it. **Do not replace your existing data file**. Restart the server and hard-refresh the browser (Ctrl+Shift+R). The categories from the prior update remain included.
