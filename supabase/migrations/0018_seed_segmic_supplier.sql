-- 0018_seed_segmic_supplier.sql
--
-- One-off data seed: add "Segmic Engineering" to every product's suppliers
-- list, only where it isn't already present. Idempotent — re-running is a
-- no-op once the supplier has been added.

update public.products
set suppliers = suppliers || array['Segmic Engineering']
where not ('Segmic Engineering' = any(suppliers));
