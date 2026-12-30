-- Migration 0020: Expert Upgrade — Zero-CLI AES-256-GCM Vault, 50 Whitelist Stalls,
-- M1 Deposit/QC Ledger, and 6 M2 TikTok Shop Polska Reference Presets.
-- 100% idempotent & non-destructive (never touches existing products or orders).

CREATE TABLE IF NOT EXISTS ecosystem_vault_secrets (
  key_name TEXT PRIMARY KEY,
  ciphertext_b64 TEXT NOT NULL,
  iv_b64 TEXT NOT NULL,
  hint TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL DEFAULT 'admin',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS m1_whitelist_stalls (
  id TEXT PRIMARY KEY,
  zone_code TEXT NOT NULL,
  zone_label TEXT NOT NULL,
  open_hours TEXT NOT NULL,
  stall_code TEXT NOT NULL UNIQUE,
  category_focus TEXT NOT NULL,
  vip_discount_pct REAL NOT NULL DEFAULT 2,
  has_ce INTEGER NOT NULL DEFAULT 0,
  has_gpsr INTEGER NOT NULL DEFAULT 1,
  has_en71 INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_m1_stalls_zone ON m1_whitelist_stalls(zone_code, stall_code);

CREATE TABLE IF NOT EXISTS m1_deposit_ledger (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  customer_phone TEXT NOT NULL DEFAULT '',
  expected_pln REAL NOT NULL DEFAULT 0,
  deposited_pln REAL NOT NULL DEFAULT 0,
  deposit_status TEXT NOT NULL DEFAULT 'pending',
  qc_r2_key TEXT NOT NULL DEFAULT '',
  ocr_variance_pln REAL NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_m1_deposit_order ON m1_deposit_ledger(order_id);

CREATE TABLE IF NOT EXISTS m2_reference_presets (
  id TEXT PRIMARY KEY,
  name_pl TEXT NOT NULL,
  name_vi TEXT NOT NULL,
  category_mix TEXT NOT NULL,
  units INTEGER NOT NULL,
  unit_cost_pln REAL NOT NULL,
  unit_sale_netto_pln REAL NOT NULL,
  length_cm REAL NOT NULL,
  width_cm REAL NOT NULL,
  height_cm REAL NOT NULL,
  weight_kg REAL NOT NULL,
  expected_return_pct REAL NOT NULL DEFAULT 4,
  warning_tag TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

-- Seed 6 M2 Reference Presets (idempotent)
INSERT OR IGNORE INTO m2_reference_presets
  (id, name_pl, name_vi, category_mix, units, unit_cost_pln, unit_sale_netto_pln, length_cm, width_cm, height_cm, weight_kg, expected_return_pct, warning_tag, sort_order)
VALUES
  ('preset_kettle_led', 'Czajnik elektryczny LED 1.8L (zestaw 4 szt.)', 'Ấm siêu tốc LED 4c × 48 PLN', 'agd_small', 4, 28.00, 48.00, 48, 36, 30, 5.2, 3.0, '', 1),
  ('preset_handbag_6', 'Torebka damska listonoszka (pakiet 6 szt.)', 'Túi ví 6c × 28 PLN', 'bags_accessories', 6, 15.00, 28.00, 42, 32, 26, 3.4, 5.0, '', 2),
  ('preset_mixer_260w', 'Mikser ręczny 260W (pakiet 6 szt.)', 'Máy đánh trứng 260W 6c × 18 PLN', 'agd_small', 6, 9.50, 18.00, 44, 34, 28, 4.8, 3.5, '', 3),
  ('preset_squishy_24', 'Zabawka antystresowa Squishy (karton 24 szt.)', 'Đồ chơi Squishy 24c × 2,50 PLN', 'toys', 24, 1.10, 2.50, 38, 28, 24, 2.8, 2.5, '', 4),
  ('preset_lingerie_warn', 'Bielizna damska komplet S-XL (referencja)', 'Đồ lót nữ (mốc cảnh báo hoàn cao)', 'bags_accessories', 6, 12.00, 26.00, 35, 25, 16, 1.2, 12.0, 'WARN_HIGH_RETURN_12PCT', 5),
  ('preset_fashion_warn', 'Odzież damska sukienka XS-XXL (referencja)', 'Thời trang nữ nhiều size (chặn TikTok)', 'bags_accessories', 6, 25.00, 59.00, 40, 30, 22, 2.4, 18.0, 'BLOCK_HIGH_RETURN_18PCT', 6);

-- Seed 50 Wólka Kosowska Whitelist Stalls across 5 real zones & opening hours
INSERT OR IGNORE INTO m1_whitelist_stalls (id, zone_code, zone_label, open_hours, stall_code, category_focus, vip_discount_pct, has_ce, has_gpsr, has_en71, notes, updated_at) VALUES
  ('st_pch_01', 'PCH', 'Polskie Centrum Handlowe', '02:30–03:00', 'PCH-A01', 'AGD małe', 4, 1, 1, 0, 'Sạp mở đêm, sẵn chứng từ CE/RoHS', 1798657200000),
  ('st_pch_02', 'PCH', 'Polskie Centrum Handlowe', '02:30–03:00', 'PCH-A04', 'Torby i plecaki', 3, 0, 1, 0, 'Mẫu không logo, sạch Điều 305 PWP', 1798657200000),
  ('st_pch_03', 'PCH', 'Polskie Centrum Handlowe', '02:30–03:00', 'PCH-A09', 'Zabawki miękkie', 5, 1, 1, 1, 'Đủ EN 71 tiếng Ba Lan', 1798657200000),
  ('st_pch_04', 'PCH', 'Polskie Centrum Handlowe', '02:30–03:00', 'PCH-B02', 'Akcesoria kuchenne', 3, 1, 1, 0, 'Hỗ trợ đóng kiện 40x37x63 cm', 1798657200000),
  ('st_pch_05', 'PCH', 'Polskie Centrum Handlowe', '02:30–03:00', 'PCH-B07', 'Lampy LED USB', 6, 1, 1, 0, 'VIP sỉ từ 10 kartonów', 1798657200000),
  ('st_pch_06', 'PCH', 'Polskie Centrum Handlowe', '02:30–03:00', 'PCH-B11', 'Portfele eko-skóra', 4, 0, 1, 0, 'Tem GPSR nhà nhập khẩu UE', 1798657200000),
  ('st_pch_07', 'PCH', 'Polskie Centrum Handlowe', '02:30–03:00', 'PCH-C03', 'Zabawki edukacyjne', 5, 1, 1, 1, 'Đồ chơi gỗ / silicone EN 71', 1798657200000),
  ('st_pch_08', 'PCH', 'Polskie Centrum Handlowe', '02:30–03:00', 'PCH-C08', 'Organizer do domu', 2, 0, 1, 0, 'Đóng lố 6c/12c chuẩn Paczkomat C', 1798657200000),
  ('st_pch_09', 'PCH', 'Polskie Centrum Handlowe', '02:30–03:00', 'PCH-D05', 'Czajniki i miksery', 5, 1, 1, 0, 'Hàng M2 chủ lực 40% AGD', 1798657200000),
  ('st_pch_10', 'PCH', 'Polskie Centrum Handlowe', '02:30–03:00', 'PCH-D12', 'Sezonowe prezenty', 3, 0, 1, 0, 'Ưu tiên đơn đặt trước 02:30', 1798657200000),
  ('st_eacc_01', 'EACC', 'EACC', '05:00', 'EACC-A02', 'AGD małe', 4, 1, 1, 0, 'Máy đánh trứng, máy xay cầm tay', 1798657200000),
  ('st_eacc_02', 'EACC', 'EACC', '05:00', 'EACC-A06', 'Torby damskie', 4, 0, 1, 0, 'Túi basic không monogram', 1798657200000),
  ('st_eacc_03', 'EACC', 'EACC', '05:00', 'EACC-A10', 'Zabawki Squishy', 6, 1, 1, 1, 'Lố 24c sẵn nhãn PL', 1798657200000),
  ('st_eacc_04', 'EACC', 'EACC', '05:00', 'EACC-B03', 'Akcesoria GSM', 3, 1, 1, 0, 'Cáp, đèn ring USB có CE/RoHS', 1798657200000),
  ('st_eacc_05', 'EACC', 'EACC', '05:00', 'EACC-B08', 'Kosmetyczki podróżne', 3, 0, 1, 0, 'Tỷ lệ hoàn thấp <4%', 1798657200000),
  ('st_eacc_06', 'EACC', 'EACC', '05:00', 'EACC-B14', 'Blender przenośny', 5, 1, 1, 0, 'Sẵn tờ khai CE tiếng PL', 1798657200000),
  ('st_eacc_07', 'EACC', 'EACC', '05:00', 'EACC-C01', 'Klocki kreatywne', 4, 1, 1, 1, 'Không nhân vật bản quyền', 1798657200000),
  ('st_eacc_08', 'EACC', 'EACC', '05:00', 'EACC-C05', 'Termosy i kubki', 2, 0, 1, 0, 'Kiểm tra chứng từ tiếp xúc thực phẩm', 1798657200000),
  ('st_eacc_09', 'EACC', 'EACC', '05:00', 'EACC-C09', 'Oświetlenie nocne LED', 5, 1, 1, 0, 'Mùa đông bán chạy TikTok/Allegro', 1798657200000),
  ('st_eacc_10', 'EACC', 'EACC', '05:00', 'EACC-D04', 'Walizki i plecaki', 4, 0, 1, 0, 'Gom kiện DPD <19,5 kg', 1798657200000),
  ('st_gd_01', 'GD', 'GD1–GD6', '07:00', 'GD1-A03', 'AGD domowe', 5, 1, 1, 0, 'GD1 — chiết khấu VIP bậc 2', 1798657200000),
  ('st_gd_02', 'GD', 'GD1–GD6', '07:00', 'GD1-B12', 'Portfele i etui', 3, 0, 1, 0, 'GD1 — 35% cơ cấu túi ví', 1798657200000),
  ('st_gd_03', 'GD', 'GD1–GD6', '07:00', 'GD2-A05', 'Zabawki antystresowe', 6, 1, 1, 1, 'GD2 — sẵn phiếu nhiệt in nhanh', 1798657200000),
  ('st_gd_04', 'GD', 'GD1–GD6', '07:00', 'GD2-C08', 'Szczotki i suszarki', 4, 1, 1, 0, 'GD2 — AGD chăm sóc cá nhân', 1798657200000),
  ('st_gd_05', 'GD', 'GD1–GD6', '07:00', 'GD3-A01', 'Torby shopper', 4, 0, 1, 0, 'GD3 — vải ghi rõ bawełna/poliester', 1798657200000),
  ('st_gd_06', 'GD', 'GD1–GD6', '07:00', 'GD3-B07', 'Lampki biurkowe', 5, 1, 1, 0, 'GD3 — bảo hành nội bộ 6 tháng', 1798657200000),
  ('st_gd_07', 'GD', 'GD1–GD6', '07:00', 'GD4-A09', 'Gry zręcznościowe', 3, 1, 1, 1, 'GD4 — độ tuổi 3+ đầy đủ PL', 1798657200000),
  ('st_gd_08', 'GD', 'GD1–GD6', '07:00', 'GD4-B14', 'Paski i apaszki', 2, 0, 1, 0, 'GD4 — tuân thủ EU 1007/2011', 1798657200000),
  ('st_gd_09', 'GD', 'GD1–GD6', '07:00', 'GD5-A02', 'Wagi kuchenne LED', 5, 1, 1, 0, 'GD5 — bán lố 6c biên lãi cao', 1798657200000),
  ('st_gd_10', 'GD', 'GD1–GD6', '07:00', 'GD5-C06', 'Plecaki szkolne', 4, 0, 1, 0, 'GD5 — không hình bản quyền', 1798657200000),
  ('st_gd_11', 'GD', 'GD1–GD6', '07:00', 'GD6-A11', 'Wentylatory mini USB', 4, 1, 1, 0, 'GD6 — hàng hè chủ lực', 1798657200000),
  ('st_gd_12', 'GD', 'GD1–GD6', '07:00', 'GD6-B04', 'Pluszaki neutralne', 5, 1, 1, 1, 'GD6 — chứng từ EN 71 sạch', 1798657200000),
  ('st_asg_01', 'ASG', 'ASG', '08:00', 'ASG-A01', 'AGD małe', 3, 1, 1, 0, 'Mở muộn 08:00 — tuyến cuối', 1798657200000),
  ('st_asg_02', 'ASG', 'ASG', '08:00', 'ASG-A07', 'Torebki wizytowe', 4, 0, 1, 0, 'Chụp QC tải thẳng lên R2', 1798657200000),
  ('st_asg_03', 'ASG', 'ASG', '08:00', 'ASG-B02', 'Zestawy kuchenne', 5, 1, 1, 0, 'VIP khi gom >= 3 đơn/tuần', 1798657200000),
  ('st_asg_04', 'ASG', 'ASG', '08:00', 'ASG-B09', 'Biżuteria stalowa', 3, 0, 1, 0, 'Không logo hãng thời trang', 1798657200000),
  ('st_asg_05', 'ASG', 'ASG', '08:00', 'ASG-C04', 'Zabawki sensoryczne', 6, 1, 1, 1, 'Hỗ trợ mẫu test 1c + lố 12c', 1798657200000),
  ('st_asg_06', 'ASG', 'ASG', '08:00', 'ASG-C10', 'Akcesoria łazienkowe', 2, 0, 1, 0, 'Đóng hộp chống va đập', 1798657200000),
  ('st_asg_07', 'ASG', 'ASG', '08:00', 'ASG-D03', 'Czajniki turystyczne', 4, 1, 1, 0, 'Gắn sẵn tem CE/RoHS', 1798657200000),
  ('st_asg_08', 'ASG', 'ASG', '08:00', 'ASG-D08', 'Okulary UV400', 3, 1, 1, 0, 'Khai rõ UV400 theo chuẩn EU', 1798657200000),
  ('st_asg_09', 'ASG', 'ASG', '08:00', 'ASG-D15', 'Dekoracje sezonowe', 2, 0, 1, 0, 'Phù hợp Selmo Live & Allegro', 1798657200000),
  ('st_eu_01', 'EUROPEAN', 'European', '08:30+', 'EU-A02', 'AGD premium', 4, 1, 1, 0, 'Hàng EU chứng từ đầy đủ', 1798657200000),
  ('st_eu_02', 'EUROPEAN', 'European', '08:30+', 'EU-A08', 'Torby podróżne', 3, 0, 1, 0, 'Cân lại sau dán keo <24 kg', 1798657200000),
  ('st_eu_03', 'EUROPEAN', 'European', '08:30+', 'EU-B01', 'Zabawki drewniane', 5, 1, 1, 1, 'EN 71 bản PDF sẵn sàng', 1798657200000),
  ('st_eu_04', 'EUROPEAN', 'European', '08:30+', 'EU-B06', 'Nawilżacze powietrza', 6, 1, 1, 0, 'Chiết khấu VIP cao nhất 6%', 1798657200000),
  ('st_eu_05', 'EUROPEAN', 'European', '08:30+', 'EU-B11', 'Organizer kosmetyczny', 2, 0, 1, 0, 'Ít hoàn, dễ upsell gói 6c', 1798657200000),
  ('st_eu_06', 'EUROPEAN', 'European', '08:30+', 'EU-C03', 'Spieniacze do mleka', 4, 1, 1, 0, 'Nhẹ, gọn, chuẩn Paczkomat A/C', 1798657200000),
  ('st_eu_07', 'EUROPEAN', 'European', '08:30+', 'EU-C09', 'Parasole automatyczne', 3, 0, 1, 0, 'Tỷ lệ bán chạy mùa thu PL', 1798657200000),
  ('st_eu_08', 'EUROPEAN', 'European', '08:30+', 'EU-D02', 'Gadżety biurowe LED', 5, 1, 1, 0, 'Chạy tốt cả Kênh A & B', 1798657200000),
  ('st_eu_09', 'EUROPEAN', 'European', '08:30+', 'EU-D07', 'Zestawy prezentowe', 4, 0, 1, 0, 'Kiểm tra cấm mystery box Kênh A', 1798657200000);
