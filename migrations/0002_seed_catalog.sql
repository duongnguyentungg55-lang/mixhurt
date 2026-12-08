-- Default store settings and 17 initial wholesale products for Mix Hurt Wolka

INSERT OR IGNORE INTO store_settings (
  id,
  store_name,
  whatsapp,
  messenger_id,
  custom_logo_url,
  announcement_text,
  promo_codes_json,
  admin_password_hash,
  updated_at
) VALUES (
  1,
  'Mix Hurt Wolka',
  '48500123456',
  '61597170003642',
  '',
  'Wysyłka 24h PL & UE • DPD / InPost / COD • Wólka Kosowska • Kartony i Palety',
  '{"HURT5":5,"SWIETA":10}',
  NULL,
  1765065600000
);

INSERT OR IGNORE INTO products (
  id, sku, category, name, pack_size, pack_price, variant, badge, stock, image_url, description, sort_order, created_at, updated_at
) VALUES
  ('p1', 'MHW-ODZ-101', 'Odzież', 'Bluza bawełniana z kapturem unisex 320g', 12, 540.00, 'Paczka 12 szt. • Rozmiary S–XXL', 'NOWOŚĆ', 'Dostępny', 'https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=800&q=80', 'Gruba bluza z bawełny czesanej 320g z podwójnym kapturem i kieszenią kangurką. Pełna rozmiarówka S–XXL w jednej paczce hurtowej.', 1, 1765065617000, 1765065617000),
  ('p2', 'MHW-ODZ-102', 'Odzież', 'Kurtka puchowa zimowa oversize damska', 6, 534.00, 'Paczka 6 szt. • Rozmiary S–XXL', 'HIT SEZONU', 'Dostępny', 'https://images.unsplash.com/photo-1539533018447-63fcce2678e3?auto=format&fit=crop&w=800&q=80', 'Ciepła, lekka kurtka puchowa o modnym kroju oversize z wysokim kołnierzem. Najwyższa rotacja w butikach i sprzedaży online.', 2, 1765065616000, 1765065616000),
  ('p3', 'MHW-ODZ-103', 'Odzież', 'Komplet dresowy welurowy damski premium', 8, 464.00, 'Paczka 8 szt. • S, M, L, XL', 'BESTSELLER', 'Dostępny', 'https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?auto=format&fit=crop&w=800&q=80', 'Miękki, elastyczny komplet dresowy z weluru w najpopularniejszych odcieniach sezonu. Gotowy zestaw rozmiarów S–XL.', 3, 1765065615000, 1765065615000),
  ('p4', 'MHW-ODZ-104', 'Odzież', 'Sweter dzianinowy gruby splot mix kolorów', 10, 390.00, 'Paczka 10 szt. • Uniwersalny S–XL', 'NOWOŚĆ', 'Dostępny', 'https://images.unsplash.com/photo-1576566588028-4147f3842f27?auto=format&fit=crop&w=800&q=80', 'Przyjemny w dotyku sweter dzianinowy o klasycznym kroju. Paczka 10 sztuk w świetnie sprzedających się kolorach.', 4, 1765065614000, 1765065614000),
  ('p5', 'MHW-ODZ-105', 'Odzież', 'T-shirt bawełniany basic 190g mix', 20, 340.00, 'Paczka 20 szt. • Rozmiary S–XXL', '', 'Dostępny', 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=800&q=80', 'Całoroczny T-shirt z wysokogatunkowej bawełny 190g. Idealna baza pod każdą kolekcję sklepową.', 5, 1765065613000, 1765065613000),
  ('p6', 'MHW-AGD-201', 'AGD', 'Czajnik bezprzewodowy szkło / LED 1.8L', 12, 444.00, 'Karton 12 szt. • Podświetlenie LED', 'BESTSELLER', 'Dostępny', 'https://images.unsplash.com/photo-1594213114663-d94db9b17125?auto=format&fit=crop&w=800&q=80', 'Szklany czajnik elektryczny z podświetleniem LED i obrotową podstawą 360°. Pakowany po 12 sztuk w kolorowe pudełka.', 6, 1765065612000, 1765065612000),
  ('p7', 'MHW-AGD-202', 'AGD', 'Zestaw przyborów kuchennych silikon + drewno', 16, 416.00, 'Karton 16 kpl. • 12 elementów', 'NOWOŚĆ', 'Dostępny', 'https://images.unsplash.com/photo-1556910103-1c02745aae4d?auto=format&fit=crop&w=800&q=80', 'Kompletny 12-elementowy zestaw przyborów kuchennych z silikonu odpornego na temperaturę i naturalnego drewna.', 7, 1765065611000, 1765065611000),
  ('p8', 'MHW-AGD-203', 'AGD', 'Kubek termiczny stalowy 450 ml + organizer', 24, 384.00, 'Karton 24 szt. • Mix 4 kolorów', '', 'Ostatnie sztuki', 'https://images.unsplash.com/photo-1514228742587-6b1558fcca3d?auto=format&fit=crop&w=800&q=80', 'Szczelny kubek termiczny ze stali nierdzewnej utrzymujący temperaturę do 8 godzin. Bestseller w dziale AGD.', 8, 1765065610000, 1765065610000),
  ('p9', 'MHW-ZAB-301', 'Zabawki', 'Pluszowy miś premium 50 cm z kokardą', 10, 290.00, 'Karton 10 szt. • Mix 3 kolorów', 'BESTSELLER', 'Dostępny', 'https://images.unsplash.com/photo-1559454403-b8fb88521f11?auto=format&fit=crop&w=800&q=80', 'Niezwykle miękki miś pluszowy z elegancką kokardą. Świetnie sprzedaje się przez cały rok i w sezonie świątecznym.', 9, 1765065609000, 1765065609000),
  ('p10', 'MHW-ZAB-302', 'Zabawki', 'Zestaw klocków konstrukcyjnych XXL 500 el.', 12, 336.00, 'Karton 12 szt. • Walizka', 'HIT SEZONU', 'Dostępny', 'https://images.unsplash.com/photo-1587654780291-39c9404d746b?auto=format&fit=crop&w=800&q=80', 'Kreatywny zestaw 500 kolorowych klocków w poręcznej walizce. Wysoka marża detaliczna w sklepach z zabawkami.', 10, 1765065608000, 1765065608000),
  ('p11', 'MHW-ZAB-303', 'Zabawki', 'Samochód terenowy RC 4x4 zdalnie sterowany', 12, 468.00, 'Karton 12 szt. • Pilot 2.4GHz', '', 'Dostępny', 'https://images.unsplash.com/photo-1594787318286-3d835c1d207f?auto=format&fit=crop&w=800&q=80', 'Wytrzymałe auto RC z dużymi kołami i amortyzacją w estetycznym pudełku z okienkiem.', 11, 1765065607000, 1765065607000),
  ('p12', 'MHW-PRZ-401', 'Prezenty', 'Zestaw kubków ceramicznych matowych 350 ml', 24, 192.00, 'Karton 24 szt. • Mix 6 kolorów', 'BESTSELLER', 'Dostępny', 'https://images.unsplash.com/photo-1577937927133-66ef06acdf18?auto=format&fit=crop&w=800&q=80', 'Minimalistyczne kubki ceramiczne o matowym wykończeniu. Idealne na prezent i do codziennego użytku.', 12, 1765065606000, 1765065606000),
  ('p13', 'MHW-PRZ-402', 'Prezenty', 'Zestaw prezentowy świeca sojowa + dyfuzor', 12, 288.00, 'Karton 12 kpl. • Pudełko ozdobne', 'NOWOŚĆ', 'Dostępny', 'https://images.unsplash.com/photo-1602874801007-bd458bb1b8b6?auto=format&fit=crop&w=800&q=80', 'Elegancki zestaw zapachowy gotowy do wręczenia w ozdobnym pudełku prezentowym.', 13, 1765065605000, 1765065605000),
  ('p14', 'MHW-SW-501', 'Kolekcja Świąteczna', 'Domek świąteczny LED ceramiczny', 12, 294.00, 'Karton 12 szt. • Ciepłe światło LED', 'HIT SEZONU', 'Dostępny', 'https://images.unsplash.com/photo-1543589077-47d81606c1bf?auto=format&fit=crop&w=800&q=80', 'Dekoracyjny biały domek ceramiczny z ciepłym podświetleniem LED. Numer 1 w kolekcji świątecznej.', 14, 1765065604000, 1765065604000),
  ('p15', 'MHW-SW-502', 'Kolekcja Świąteczna', 'Zestaw ozdób i kubków świątecznych', 20, 260.00, 'Karton 20 szt. • Mix wzorów', 'NOWOŚĆ', 'Dostępny', 'https://images.unsplash.com/photo-1512389142860-9c449e58a543?auto=format&fit=crop&w=800&q=80', 'Świąteczny mix dekoracji i kubków w kartonie zbiorczym 20 sztuk — natychmiastowa wysyłka 24h.', 15, 1765065603000, 1765065603000),
  ('p16', 'MHW-PAL-601', 'Palety i Kartony', 'Paleta MIX AGD + Dom + Prezenty (120 szt.)', 1, 1590.00, '1 euro-paleta • 120 produktów', 'BESTSELLER', 'Ostatnie sztuki', 'https://images.unsplash.com/photo-1586528116311-ad8dd3c8310d?auto=format&fit=crop&w=800&q=80', 'Kompletna paleta mix z najlepiej rotującymi artykułami AGD, wyposażenia domu i prezentami. Gotowa do odbioru lub wysyłki.', 16, 1765065602000, 1765065602000),
  ('p17', 'MHW-PAL-602', 'Palety i Kartony', 'Karton MIX Odzież Damska Sezonowa (30 szt.)', 1, 890.00, '1 karton • 30 szt. S–XL', 'NOWOŚĆ', 'Dostępny', 'https://images.unsplash.com/photo-1558769132-cb1aea458c5e?auto=format&fit=crop&w=800&q=80', 'Pakiet 30 sztuk nowej odzieży damskiej (swetry, bluzy, komplety) z metkami. Idealny na szybkie zatowarowanie.', 17, 1765065601000, 1765065601000);
