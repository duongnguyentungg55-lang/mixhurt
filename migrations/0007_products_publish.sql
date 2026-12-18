-- Migration 0007: Add is_published column to products table for web visibility control
-- Existing 15,291 products keep their data; new column defaults to 1 (published)

ALTER TABLE products ADD COLUMN is_published INTEGER NOT NULL DEFAULT 1;

-- Backfill: ensure all existing products are published
UPDATE products SET is_published = 1 WHERE is_published IS NULL OR is_published = 0;

-- Index for fast filtered catalog queries
CREATE INDEX IF NOT EXISTS idx_products_is_published ON products(is_published);
CREATE INDEX IF NOT EXISTS idx_products_published_sort ON products(is_published, sort_order ASC, created_at DESC);
