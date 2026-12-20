-- Preserve exact supplier prices to 2 decimals (grosze) when zero-markup (markup_percent = 0) is active.
-- Idempotent: only updates row id=1 if markup_percent is already 0 and legacy price_rounding=1 is set.
UPDATE viber_settings
SET price_rounding = 0
WHERE id = 1
  AND markup_percent = 0
  AND price_rounding = 1;
