-- Migration 0011: Replace placeholder WhatsApp number seeded by 0002 with the real Mix Hurt number.
UPDATE store_settings
SET whatsapp = '48880659992'
WHERE id = 1 AND whatsapp = '48500123456';
