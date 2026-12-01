"use strict";
// Additive migration: existing quantities remain untouched. Every future variant
// insert/update/delete records its change in the same database transaction.
module.exports=async function installInventoryLedger(pool){
 await pool.query(`
 CREATE TABLE IF NOT EXISTS stock_movements (
   id BIGSERIAL PRIMARY KEY,
   variant_id TEXT NOT NULL, product_id TEXT NOT NULL,
   color TEXT NOT NULL, size TEXT NOT NULL,
   before_quantity INTEGER NOT NULL CHECK(before_quantity>=0),
   after_quantity INTEGER NOT NULL CHECK(after_quantity>=0),
   delta INTEGER NOT NULL,
   reason TEXT NOT NULL, actor TEXT NOT NULL, order_id TEXT,
   created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
   CHECK(delta=after_quantity-before_quantity)
 );
 CREATE INDEX IF NOT EXISTS stock_movements_product_idx ON stock_movements(product_id,id DESC);
 CREATE TABLE IF NOT EXISTS inventory_release_events (
   order_id TEXT NOT NULL, operation_id TEXT NOT NULL, line_index INTEGER NOT NULL CHECK(line_index>=0),
   quantity INTEGER NOT NULL CHECK(quantity>0), reason TEXT NOT NULL, actor TEXT NOT NULL,
   created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
   PRIMARY KEY(order_id,operation_id,line_index)
 );
 CREATE INDEX IF NOT EXISTS orders_reservation_expiry_idx ON orders ((data->>'reservationExpiresAt')) WHERE data->>'paymentStatus'='created' AND data->>'orderStatus'='awaiting_payment';
 CREATE INDEX IF NOT EXISTS inventory_release_order_line_idx ON inventory_release_events(order_id,line_index);
 CREATE TABLE IF NOT EXISTS inventory_adjustment_requests (
   request_id UUID PRIMARY KEY, variant_id TEXT NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL,
   actor TEXT NOT NULL, resulting_quantity INTEGER NOT NULL CHECK(resulting_quantity>=0),
   created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
 );
 CREATE OR REPLACE FUNCTION aerlon_record_stock_movement() RETURNS trigger LANGUAGE plpgsql AS $ledger$
 DECLARE previous INTEGER; current_quantity INTEGER; v inventory_variants%ROWTYPE;
 BEGIN
   IF TG_OP='INSERT' THEN previous:=0; current_quantity:=NEW.quantity; v:=NEW;
   ELSIF TG_OP='DELETE' THEN previous:=OLD.quantity; current_quantity:=0; v:=OLD;
   ELSE previous:=OLD.quantity; current_quantity:=NEW.quantity; v:=NEW;
   END IF;
   IF previous<>current_quantity OR TG_OP<>'UPDATE' THEN
     INSERT INTO stock_movements(variant_id,product_id,color,size,before_quantity,after_quantity,delta,reason,actor,order_id)
     VALUES(v.id,v.product_id,v.color,v.size,previous,current_quantity,current_quantity-previous,
       COALESCE(NULLIF(current_setting('aerlon.stock_reason',true),''),lower(TG_OP)||'_variant'),
       COALESCE(NULLIF(current_setting('aerlon.stock_actor',true),''),'system:'||current_user),
       NULLIF(current_setting('aerlon.stock_order',true),''));
   END IF;
   IF TG_OP='DELETE' THEN RETURN OLD; END IF;
   RETURN NEW;
 END;
 $ledger$;
 CREATE OR REPLACE FUNCTION aerlon_guard_inventory_identity() RETURNS trigger LANGUAGE plpgsql AS $guard$
 BEGIN
   IF TG_OP='UPDATE' THEN
     IF NEW.product_id=OLD.product_id AND NEW.color=OLD.color AND NEW.size=OLD.size AND NEW.id=OLD.id THEN RETURN NEW; END IF;
     RAISE EXCEPTION 'Variant identity is immutable; create a new variant instead' USING ERRCODE='23514';
   END IF;
   IF OLD.quantity>0 OR EXISTS (
     SELECT 1 FROM orders o
     CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(o.data->'stockReservations')='array' THEN o.data->'stockReservations' ELSE '[]'::jsonb END) WITH ORDINALITY AS line(value,ord)
     WHERE line.value->>'kind'='variant' AND line.value->>'id'=OLD.id
       AND COALESCE(o.data->>'stockReleased','false')<>'true'
       AND (line.value->>'quantity')::int > COALESCE((SELECT SUM(e.quantity) FROM inventory_release_events e WHERE e.order_id=o.id AND e.line_index=line.ord-1),0)
   ) THEN
     RAISE EXCEPTION 'Variant has remaining stock or unresolved order reservations' USING ERRCODE='23514';
   END IF;
   RETURN OLD;
 END;
 $guard$;
 DROP TRIGGER IF EXISTS aerlon_inventory_identity ON inventory_variants;
 CREATE TRIGGER aerlon_inventory_identity BEFORE UPDATE OF id,product_id,color,size OR DELETE ON inventory_variants
 FOR EACH ROW EXECUTE FUNCTION aerlon_guard_inventory_identity();
 DROP TRIGGER IF EXISTS aerlon_stock_ledger ON inventory_variants;
 CREATE TRIGGER aerlon_stock_ledger AFTER INSERT OR UPDATE OR DELETE ON inventory_variants
 FOR EACH ROW EXECUTE FUNCTION aerlon_record_stock_movement();
 `);
};
