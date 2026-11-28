-- FINVA PRODUCTION PHASE 1 -- SCHEMA DESIGN DRAFT ONLY.
-- This does not migrate data.json or connect the currently running Node server.
-- Run only on a newly created TEST PostgreSQL database after review.
BEGIN;
CREATE TABLE IF NOT EXISTS finva_products (
 id uuid PRIMARY KEY,
 sku text NOT NULL UNIQUE,
 name text NOT NULL,
 category text NOT NULL DEFAULT '',
 price_paise bigint NOT NULL CHECK(price_paise>=0),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS finva_inventory (
 product_id uuid PRIMARY KEY REFERENCES finva_products(id),
 physical bigint NOT NULL DEFAULT 0 CHECK(physical>=0),
 reserved bigint NOT NULL DEFAULT 0 CHECK(reserved>=0),
 blocked bigint NOT NULL DEFAULT 0 CHECK(blocked>=0),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT finva_inventory_healthy CHECK(reserved+blocked<=physical)
);
CREATE TABLE IF NOT EXISTS finva_delivery_zones (
 pin char(6) PRIMARY KEY,
 area text NOT NULL,
 fee_paise bigint NOT NULL DEFAULT 0 CHECK(fee_paise>=0),
 active boolean NOT NULL DEFAULT false,
 approved boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS finva_orders (
 id uuid PRIMARY KEY,
 reference text NOT NULL UNIQUE,
 customer_name text NOT NULL,
 customer_phone varchar(15),
 delivery_address text,
 delivery_pin char(6),
 status text NOT NULL,
 payment_status text NOT NULL,
 delivery_fee_paise bigint NOT NULL DEFAULT 0 CHECK(delivery_fee_paise>=0),
 total_paise bigint NOT NULL CHECK(total_paise>=0),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS finva_orders_phone_created ON finva_orders(customer_phone,created_at DESC);
CREATE TABLE IF NOT EXISTS finva_order_items (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES finva_orders(id),
 product_id uuid NOT NULL REFERENCES finva_products(id),
 fish_name_snapshot text NOT NULL,
 quantity integer NOT NULL CHECK(quantity>0),
 unit_price_paise bigint NOT NULL CHECK(unit_price_paise>=0)
);
CREATE TABLE IF NOT EXISTS finva_payment_verifications (
 id uuid PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES finva_orders(id),
 status text NOT NULL,
 utr text,
 verified_by text,
 verified_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS finva_unique_verified_utr ON finva_payment_verifications(utr) WHERE utr IS NOT NULL AND status='verified';
CREATE TABLE IF NOT EXISTS finva_order_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES finva_orders(id),
 event_status text NOT NULL,
 actor text NOT NULL,
 reason text NOT NULL DEFAULT '',
 occurred_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
