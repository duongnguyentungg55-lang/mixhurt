// Trilingual storefront i18n module: Polish (pl), Vietnamese (vi), Chinese (zh).
// Keeps raw SKUs, imported product names, and D1 pricing data untouched.

export type LangId = "pl" | "vi" | "zh";

const LANG_KEY = "mhw_lang";

const HTML_LANG: Record<LangId, string> = {
  pl: "pl",
  vi: "vi",
  zh: "zh-CN",
};

const DICT = {
  pl: {
    brand_sub: "HURTOWNIA WIELOBRANŻOWA",
    top_announcement: "Wysyłka 24h PL & UE • DPD / InPost / COD • Wólka Kosowska • Kartony i Palety",
    top_promos: "Kody rabatowe: HURT5 / SWIETA • Rabat ilościowy do -10%",
    top_vat: "Faktura VAT 23% • Wólka Kosowska Hub",
    admin_panel: "Panel",
    admin_logout: "Wyloguj",
    admin_btn: "Admin",
    search_ph: "Szukaj nazwy, SKU lub wpisz ⌘K...",
    search_mobile_ph: "Szukaj produktu, SKU lub zdjęciem...",
    ai_foto: "AI Foto",
    categories_nav: "Kategorie",
    categories_main: "Kategorie główne",
    groups_title: "Grupy produktów",
    tax_netto: "Netto",
    tax_brutto: "Brutto",
    hero_count_default: "✓ 15 000+ produktów w ofercie",
    hero_drop_label: "Nowa dostawa 06:00 za:",
    hero_title_pre: "Hurtownia Wielobranżowa Nowej Generacji •",
    hero_sub:
      "Odzież hurtowa w paczkach S–XXL, AGD, zabawki trendowe, prezenty, kolekcja świąteczna i palety mix. Przejrzyste ceny Netto/Brutto, rabat do -10% i błyskawiczne wyszukiwanie zdjęciem AI.",
    hero_cta_browse: "Przeglądaj katalog 🔥",
    hero_cta_ai: "Szukaj zdjęciem AI",
    hero_pill_ship: "✓ Wysyłka 24h PL & UE",
    hero_pill_vat: "✓ Faktura VAT 23%",
    hero_pill_disc: "✓ Rabat do -10%",
    hero_card_a_badge: "🧥 NOWOŚĆ • PACZKI S–XXL",
    hero_card_a_title: "Odzież Hurtowa (S–XXL)",
    hero_card_a_sub: "Bluzy, kurtki, swetry, komplety",
    hero_card_b_badge: "AI Match • W magazynie",
    hero_card_b_title: "Visual AI Scanner Na Żywo",
    hero_card_b_sub: "Wrzuć zdjęcie z telefonu lub Ctrl+V, aby dopasować produkt w hurtowni!",
    all_categories_opt: "Wszystkie kategorie",
    all_groups_opt: "Wszystkie rodzaje produktów",
    bestseller_title: "Najlepiej sprzedające się 🔥",
    bestseller_sub: "Hit sezonu i bestsellery hurtowe z Wólki Kosowskiej — sprawdzone przez setki sklepów.",
    bestseller_see_all: "Zobacz cały katalog →",
    bestseller_empty: "Nie znaleziono bestsellerów w tej chwili.",
    catalog_title: "Katalog Hurtowy",
    all_products_btn: "Wszystkie produkty",
    all_menu_cats: "Kategorie produktów",
    all_menu_sizes: "Produktów na stronę",
    reset_filters: "✕ Resetuj filtry",
    view_grid: "Kafelki",
    view_table: "Lista hurtowa",
    per_page_suffix: "/ stronę",
    sort_featured: "Sortuj: Polecane",
    sort_price_asc: "Cena rosnąco",
    sort_price_desc: "Cena malejąco",
    sort_newest: "Najnowsze",
    th_product: "Produkt / SKU",
    th_variant: "Rozmiary / Wariant",
    th_pack: "Pakiet",
    th_price_main_net: "Cena netto (paczka)",
    th_price_main_gross: "Cena brutto (paczka +23%)",
    th_price_calc: "Przeliczenie (szt. × pak.)",
    th_quick_add: "Szybkie dodawanie",
    unit_szt: "szt.",
    pack_short: "pak.",
    price_net_label: "netto",
    price_gross_label: "brutto",
    price_no_vat: "bez VAT",
    price_with_vat: "+23% VAT",
    price_on_request: "Cena na zapytanie",
    price_on_request_short: "Na zapytanie",
    contact_wa_quote: "Wycena hurtowa — kontakt WhatsApp",
    contact_wa_short: "kontakt WhatsApp",
    full_hd: "🔍 Full HD",
    quick_view: "Szybki podgląd",
    add_to_cart: "Dodaj do koszyka",
    add_short: "Dodaj",
    add_plus: "+ Dodaj",
    sold_out: "Wyprzedany",
    sold_out_short: "Brak",
    exact_ai_match: "✓ 100% Identyczny",
    load_more: "Pokaż więcej produktów",
    empty_title: "Brak produktów dla wybranych filtrów",
    empty_sub:
      "Prześlij zdjęcie w AI Foto lub napisz na WhatsApp / Messenger — sprawdzimy stan magazynowy i przygotujemy ofertę!",
    empty_show_all: "Pokaż wszystkie produkty",
    mid_badge: "Szybka wycena ze zdjęcia",
    mid_title: "Masz zdjęcie produktu do wyceny hurtowej?",
    mid_sub:
      "Prześlij zdjęcie do AI Foto, aby znaleźć pasujące SKU w naszej bazie 15 000+ produktów — lub wyślij prosto na WhatsApp / Messenger po cenę kartonową / paletową.",
    mid_cta_ai: "📷 Otwórz AI Foto",
    footer_about:
      "Bezpośredni import odzieży, AGD, zabawek, prezentów i kolekcji świątecznej w Wólce Kosowskiej. Sprzedaż hurtowa na pakiety, kartony i palety z wysyłką 24h PL & UE.",
    footer_cats: "Kategorie",
    footer_ship: "Magazyn & Wysyłka",
    footer_hours: "Poniedziałek – Sobota: 07:00 – 16:00",
    footer_contact: "Szybki kontakt",
    footer_admin: "🔒 Panel Admina",
    footer_rights: "© 2027 Mix Hurt Wolka — Hurtownia Wielobranżowa. Wszelkie prawa zastrzeżone.",
    footer_meta_net: "Wólka Kosowska • Wysyłka 24h PL & UE • Ceny netto (bez VAT)",
    footer_meta_gross: "Wólka Kosowska • Wysyłka 24h PL & UE • Ceny brutto (+23% VAT)",
    mobile_cart_title: "Twój koszyk",
    mobile_cart_order: "Zamów →",
    cart_title: "Twój koszyk hurtowy",
    cart_empty: "Twój koszyk jest pusty.<br>Dodaj pakiety lub kartony z katalogu.",
    cart_quote_ind: "Wycena ind.",
    cart_plus_quote: "+ wycena",
    cart_promo_ph: "Kod rabatowy (HURT5 lub SWIETA)",
    cart_apply: "Zastosuj",
    cart_form_title: "Dane do zamówienia",
    cart_name_ph: "Imię / Nazwa sklepu",
    cart_phone_ph: "Telefon kontaktowy",
    cart_city_ph: "Miasto / Kraj (PL/UE)",
    cart_notes_ph: "Uwagi do zamówienia (opcjonalnie)",
    cart_sum_base_net: "Wartość produktów (netto)",
    cart_sum_base_gross: "Wartość produktów (brutto)",
    cart_vol_disc: "Rabat ilościowy",
    cart_promo_disc: "Rabat z kodu",
    cart_sum_final_net: "Razem netto (bez VAT)",
    cart_sum_final_gross: "Razem brutto (z VAT 23%)",
    cart_order_wa: "Wyślij zamówienie na WhatsApp",
    cart_order_msg: "Wyślij zamówienie na Messenger",
    cart_order_direct: "Złóż zamówienie bezpośrednio (bez komunikatora)",
    cart_copy_order: "Kopiuj treść zamówienia",
    cart_after_confirm: "Po potwierdzeniu",
    cart_tier_start: "Start",
    cart_tier_3: "3 kartony (-5%)",
    cart_tier_10: "10+ kartonów (-10%)",
    qv_tiers_net: "Progi rabatowe w koszyku (ceny netto za paczkę)",
    qv_tiers_gross: "Progi rabatowe w koszyku (ceny brutto +23% za paczkę)",
    qv_c_1_2: "1–2 kartony",
    qv_c_3_9: "3–9 (-5%)",
    qv_c_10: "10+ (-10%)",
    qv_copy_title: "Kopiuj link do tego produktu",
    qv_default_desc: "Produkt hurtowy dostępny od ręki w magazynie Wólka Kosowska.",
    qv_pack_prefix: "Pakiet",
    del_dpd: "Dostawa: Kurier DPD",
    del_inpost: "Dostawa: InPost",
    del_pallet: "Dostawa: Paleta (PL / UE)",
    del_pickup: "Dostawa: Odbiór w Wólce Kosowskiej",
    search_empty: "Brak produktów dla",
    search_show_all: "Pokaż wszystkie wyniki",
    lightbox_hint:
      "Kliknij / kółko myszy / rozsuń palce aby powiększyć do 500% • ← → poprzedni/następny produkt • F pełny ekran • ESC zamknij",
    cmd_ph: "Szukaj produktu MHW lub wpisz komendę...",
    cmd_group_theme: "Motyw 2027",
    cmd_group_lang: "Język",
    cmd_group_actions: "Szybkie akcje",
    cmd_group_cats: "Kategorie",
    cmd_search_prefix: "Szukaj:",
    cmd_empty: "Brak dopasowanych akcji — naciśnij Enter, aby wyszukać w katalogu.",
    cmd_ai: "AI Wyszukiwanie zdjęciem (AI Foto)",
    cmd_cart: "Otwórz koszyk hurtowy B2B",
    cmd_tax: "Przełącz widok cen: Netto / Brutto (+23%)",
    cmd_grid: "Widok: Kafelki (Grid)",
    cmd_table: "Widok: Lista hurtowa (Tabela B2B)",
    cmd_admin: "Panel Admina",
  },
  vi: {
    brand_sub: "KHO SỈ ĐA NGÀNH B2B",
    top_announcement: "Giao hàng 24h Ba Lan & EU • DPD / InPost / COD • Wólka Kosowska • Thùng & Pallet",
    top_promos: "Mã giảm giá: HURT5 / SWIETA • Chiết khấu số lượng đến -10%",
    top_vat: "Hóa đơn VAT 23% • Kho Wólka Kosowska",
    admin_panel: "Quản trị",
    admin_logout: "Đăng xuất",
    admin_btn: "Admin",
    search_ph: "Tìm tên SP, SKU hoặc nhấn ⌘K...",
    search_mobile_ph: "Tìm sản phẩm, SKU hoặc bằng ảnh...",
    ai_foto: "AI Ảnh",
    categories_nav: "Danh mục",
    categories_main: "Danh mục chính",
    groups_title: "Nhóm sản phẩm",
    tax_netto: "Netto",
    tax_brutto: "Brutto",
    hero_count_default: "✓ 15 000+ sản phẩm đang có",
    hero_drop_label: "Đợt hàng mới 06:00 sau:",
    hero_title_pre: "Kho Sỉ Đa Ngành Thế Hệ Mới •",
    hero_sub:
      "Quần áo sỉ nguyên kiện S–XXL, gia dụng AGD, đồ chơi trend, quà tặng, hàng lễ hội & pallet mix. Giá Netto/Brutto minh bạch, chiết khấu đến -10% và tìm hàng bằng ảnh AI siêu tốc.",
    hero_cta_browse: "Xem danh mục 🔥",
    hero_cta_ai: "Tìm bằng ảnh AI",
    hero_pill_ship: "✓ Giao 24h PL & EU",
    hero_pill_vat: "✓ Hóa đơn VAT 23%",
    hero_pill_disc: "✓ Giảm đến -10%",
    hero_card_a_badge: "🧥 MỚI VỀ • KIỆN S–XXL",
    hero_card_a_title: "Thời Trang Sỉ (S–XXL)",
    hero_card_a_sub: "Áo nỉ, áo khoác, len, set bộ",
    hero_card_b_badge: "AI Match • Có sẵn kho",
    hero_card_b_title: "Quét Ảnh AI Trực Tiếp",
    hero_card_b_sub: "Tải ảnh từ điện thoại hoặc dán Ctrl+V để tìm đúng mã trong kho!",
    all_categories_opt: "Tất cả danh mục",
    all_groups_opt: "Tất cả loại sản phẩm",
    bestseller_title: "Bán chạy nhất 🔥",
    bestseller_sub: "Hàng Hot Hit theo mùa tại Wólka Kosowska — được hàng trăm shop tin nhập.",
    bestseller_see_all: "Xem toàn bộ kho →",
    bestseller_empty: "Hiện chưa có sản phẩm bán chạy.",
    catalog_title: "Danh mục bán sỉ",
    all_products_btn: "Tất cả sản phẩm",
    all_menu_cats: "Danh mục sản phẩm",
    all_menu_sizes: "Số sản phẩm / trang",
    reset_filters: "✕ Xóa bộ lọc",
    view_grid: "Lưới ảnh",
    view_table: "Bảng sỉ nhanh",
    per_page_suffix: "/ trang",
    sort_featured: "Sắp xếp: Nổi bật",
    sort_price_asc: "Giá tăng dần",
    sort_price_desc: "Giá giảm dần",
    sort_newest: "Mới nhất",
    th_product: "Sản phẩm / SKU",
    th_variant: "Size / Phân loại",
    th_pack: "Quy cách",
    th_price_main_net: "Giá netto (gói)",
    th_price_main_gross: "Giá brutto (gói +23%)",
    th_price_calc: "Chi tiết (cái × gói)",
    th_quick_add: "Thêm nhanh",
    unit_szt: "cái",
    pack_short: "gói",
    price_net_label: "netto",
    price_gross_label: "brutto",
    price_no_vat: "chưa VAT",
    price_with_vat: "+23% VAT",
    price_on_request: "Giá liên hệ",
    price_on_request_short: "Liên hệ",
    contact_wa_quote: "Báo giá sỉ — liên hệ WhatsApp",
    contact_wa_short: "liên hệ WhatsApp",
    full_hd: "🔍 Full HD",
    quick_view: "Xem nhanh",
    add_to_cart: "Thêm vào giỏ",
    add_short: "Thêm",
    add_plus: "+ Thêm",
    sold_out: "Hết hàng",
    sold_out_short: "Hết",
    exact_ai_match: "✓ Khớp 100%",
    load_more: "Xem thêm sản phẩm",
    empty_title: "Không tìm thấy sản phẩm theo bộ lọc",
    empty_sub:
      "Hãy tải ảnh lên AI Ảnh hoặc nhắn WhatsApp / Messenger — kho sẽ kiểm tra tồn và báo giá ngay!",
    empty_show_all: "Hiện tất cả sản phẩm",
    mid_badge: "Báo giá nhanh bằng ảnh",
    mid_title: "Bạn có ảnh sản phẩm cần báo giá sỉ?",
    mid_sub:
      "Tải ảnh lên AI Ảnh để tìm mã tương ứng trong kho 15 000+ sản phẩm — hoặc gửi thẳng WhatsApp / Messenger để nhận giá thùng / pallet.",
    mid_cta_ai: "📷 Mở AI Ảnh",
    footer_about:
      "Nhập khẩu trực tiếp quần áo, gia dụng AGD, đồ chơi, quà tặng & hàng lễ hội tại Wólka Kosowska. Bán sỉ theo gói, thùng và pallet, giao 24h PL & EU.",
    footer_cats: "Danh mục",
    footer_ship: "Kho & Vận chuyển",
    footer_hours: "Thứ 2 – Thứ 7: 07:00 – 16:00",
    footer_contact: "Liên hệ nhanh",
    footer_admin: "🔒 Trang quản trị",
    footer_rights: "© 2027 Mix Hurt Wolka — Kho sỉ đa ngành. Bảo lưu mọi quyền.",
    footer_meta_net: "Wólka Kosowska • Giao 24h PL & EU • Giá netto (chưa VAT)",
    footer_meta_gross: "Wólka Kosowska • Giao 24h PL & EU • Giá brutto (+23% VAT)",
    mobile_cart_title: "Giỏ hàng của bạn",
    mobile_cart_order: "Đặt hàng →",
    cart_title: "Giỏ hàng sỉ của bạn",
    cart_empty: "Giỏ hàng đang trống.<br>Hãy thêm gói hoặc thùng từ danh mục.",
    cart_quote_ind: "Báo giá riêng",
    cart_plus_quote: "+ báo giá",
    cart_promo_ph: "Mã giảm giá (HURT5 hoặc SWIETA)",
    cart_apply: "Áp dụng",
    cart_form_title: "Thông tin đặt hàng",
    cart_name_ph: "Tên / Tên cửa hàng",
    cart_phone_ph: "Số điện thoại",
    cart_city_ph: "Thành phố / Quốc gia (PL/EU)",
    cart_notes_ph: "Ghi chú đơn hàng (tùy chọn)",
    cart_sum_base_net: "Tiền hàng (netto)",
    cart_sum_base_gross: "Tiền hàng (brutto)",
    cart_vol_disc: "Chiết khấu số lượng",
    cart_promo_disc: "Giảm theo mã",
    cart_sum_final_net: "Tổng netto (chưa VAT)",
    cart_sum_final_gross: "Tổng brutto (+23% VAT)",
    cart_order_wa: "Gửi đơn qua WhatsApp",
    cart_order_msg: "Gửi đơn qua Messenger",
    cart_order_direct: "Đặt hàng trực tiếp (không qua chat)",
    cart_copy_order: "Sao chép nội dung đơn",
    cart_after_confirm: "Sau xác nhận",
    cart_tier_start: "Bắt đầu",
    cart_tier_3: "3 thùng (-5%)",
    cart_tier_10: "10+ thùng (-10%)",
    qv_tiers_net: "Bậc chiết khấu trong giỏ (giá netto / gói)",
    qv_tiers_gross: "Bậc chiết khấu trong giỏ (giá brutto +23% / gói)",
    qv_c_1_2: "1–2 thùng",
    qv_c_3_9: "3–9 (-5%)",
    qv_c_10: "10+ (-10%)",
    qv_copy_title: "Sao chép link sản phẩm này",
    qv_default_desc: "Hàng sỉ có sẵn tại kho Wólka Kosowska.",
    qv_pack_prefix: "Gói",
    del_dpd: "Giao hàng: Kurier DPD",
    del_inpost: "Giao hàng: InPost",
    del_pallet: "Giao hàng: Pallet (PL / EU)",
    del_pickup: "Giao hàng: Nhận tại kho Wólka Kosowska",
    search_empty: "Không tìm thấy sản phẩm cho",
    search_show_all: "Xem tất cả kết quả",
    lightbox_hint:
      "Nhấp / cuộn chuột / chụm ngón tay để phóng to 500% • ← → sản phẩm trước/sau • F toàn màn hình • ESC đóng",
    cmd_ph: "Tìm sản phẩm MHW hoặc gõ lệnh nhanh...",
    cmd_group_theme: "Giao diện 2027",
    cmd_group_lang: "Ngôn ngữ",
    cmd_group_actions: "Thao tác nhanh",
    cmd_group_cats: "Danh mục",
    cmd_search_prefix: "Tìm:",
    cmd_empty: "Không có lệnh khớp — nhấn Enter để tìm trong kho.",
    cmd_ai: "Tìm sản phẩm bằng ảnh (AI Ảnh)",
    cmd_cart: "Mở giỏ hàng sỉ B2B",
    cmd_tax: "Chuyển chế độ giá: Netto / Brutto (+23%)",
    cmd_grid: "Xem dạng: Lưới ảnh (Grid)",
    cmd_table: "Xem dạng: Bảng sỉ nhanh",
    cmd_admin: "Trang quản trị",
  },
  zh: {
    brand_sub: "综合批发中心 B2B",
    top_announcement: "波兰及欧盟24小时发货 • DPD / InPost / 货到付款 • Wólka Kosowska • 整箱/托盘",
    top_promos: "优惠码: HURT5 / SWIETA • 阶梯批发最高减10%",
    top_vat: "23% 增值税发票 • Wólka Kosowska 仓库",
    admin_panel: "后台",
    admin_logout: "退出",
    admin_btn: "管理",
    search_ph: "搜索品名、SKU 或按 ⌘K...",
    search_mobile_ph: "搜索商品、SKU 或拍照识货...",
    ai_foto: "AI识图",
    categories_nav: "商品分类",
    categories_main: "主分类",
    groups_title: "商品分组",
    tax_netto: "净价",
    tax_brutto: "含税",
    hero_count_default: "✓ 在库 15,000+ 款商品",
    hero_drop_label: "06:00 新货上新倒计时:",
    hero_title_pre: "新一代综合B2B批发中心 •",
    hero_sub:
      "S–XXL整包服装、小家电、爆款玩具、礼品、节日饰品及混装托盘。净价/含税价透明显示，阶梯折扣高达-10%，支持AI拍照极速找货。",
    hero_cta_browse: "浏览批发目录 🔥",
    hero_cta_ai: "AI拍照找货",
    hero_pill_ship: "✓ 24h发货 PL & EU",
    hero_pill_vat: "✓ 23% VAT发票",
    hero_pill_disc: "✓ 最高减 -10%",
    hero_card_a_badge: "🧥 新品 • S–XXL 整包",
    hero_card_a_title: "批发服装 (S–XXL)",
    hero_card_a_sub: "卫衣、夹克、毛衣、套装",
    hero_card_b_badge: "AI 匹配 • 现货充足",
    hero_card_b_title: "AI 实时拍照扫描",
    hero_card_b_sub: "上传手机图片或 Ctrl+V 粘贴图片，立即匹配仓库同款！",
    all_categories_opt: "全部分类",
    all_groups_opt: "全部商品类型",
    bestseller_title: "热销爆款 🔥",
    bestseller_sub: "Wólka Kosowska 应季热卖批发爆款 — 数百家门店复购验证。",
    bestseller_see_all: "查看全部商品 →",
    bestseller_empty: "暂无热销商品。",
    catalog_title: "批发商品目录",
    all_products_btn: "全部商品",
    all_menu_cats: "商品分类",
    all_menu_sizes: "每页显示",
    reset_filters: "✕ 重置筛选",
    view_grid: "网格视图",
    view_table: "批发列表",
    per_page_suffix: "/ 页",
    sort_featured: "排序: 推荐",
    sort_price_asc: "价格从低到高",
    sort_price_desc: "价格从高到低",
    sort_newest: "最新上架",
    th_product: "商品 / SKU",
    th_variant: "尺码 / 规格",
    th_pack: "包装",
    th_price_main_net: "净价 (每包)",
    th_price_main_gross: "含税价 (每包 +23%)",
    th_price_calc: "换算 (单价 × 数量)",
    th_quick_add: "快速加购",
    unit_szt: "件",
    pack_short: "包",
    price_net_label: "净价",
    price_gross_label: "含税",
    price_no_vat: "不含税",
    price_with_vat: "+23%税",
    price_on_request: "询价",
    price_on_request_short: "询价",
    contact_wa_quote: "批发报价 — 联系 WhatsApp",
    contact_wa_short: "联系 WhatsApp",
    full_hd: "🔍 高清图",
    quick_view: "快速预览",
    add_to_cart: "加入购物车",
    add_short: "加购",
    add_plus: "+ 加购",
    sold_out: "已售罄",
    sold_out_short: "缺货",
    exact_ai_match: "✓ 100% 同款",
    load_more: "加载更多商品",
    empty_title: "当前筛选条件下没有找到商品",
    empty_sub: "请上传图片到 AI 识图，或联系 WhatsApp / Messenger — 我们立即为您查库报价！",
    empty_show_all: "显示全部商品",
    mid_badge: "拍照快速报价",
    mid_title: "有商品图片需要批发报价吗？",
    mid_sub: "上传图片到 AI 识图在 15,000+ SKU 中查找同款，或直接发 WhatsApp / Messenger 获取整箱/托盘价。",
    mid_cta_ai: "📷 打开 AI 识图",
    footer_about:
      "Wólka Kosowska 源头直采服装、小家电、玩具、礼品及节日用品。支持整包、整箱和托盘批发，24小时发往波兰及欧盟。",
    footer_cats: "商品分类",
    footer_ship: "仓库与物流",
    footer_hours: "周一至周六：07:00 – 16:00",
    footer_contact: "快速联系",
    footer_admin: "🔒 管理后台",
    footer_rights: "© 2027 Mix Hurt Wolka — 综合批发中心。保留所有权利。",
    footer_meta_net: "Wólka Kosowska • 24h发货 PL & EU • 净价 (不含税)",
    footer_meta_gross: "Wólka Kosowska • 24h发货 PL & EU • 含税价 (+23% VAT)",
    mobile_cart_title: "我的购物车",
    mobile_cart_order: "去下单 →",
    cart_title: "批发购物车",
    cart_empty: "购物车为空。<br>请从目录添加整包或整箱商品。",
    cart_quote_ind: "单独询价",
    cart_plus_quote: "+ 询价",
    cart_promo_ph: "优惠码 (HURT5 或 SWIETA)",
    cart_apply: "应用",
    cart_form_title: "收货与联系信息",
    cart_name_ph: "姓名 / 店铺名称",
    cart_phone_ph: "联系电话",
    cart_city_ph: "城市 / 国家 (PL/EU)",
    cart_notes_ph: "订单备注（选填）",
    cart_sum_base_net: "商品金额 (净价)",
    cart_sum_base_gross: "商品金额 (含税)",
    cart_vol_disc: "阶梯数量折扣",
    cart_promo_disc: "优惠码减免",
    cart_sum_final_net: "合计净价 (不含税)",
    cart_sum_final_gross: "合计含税 (+23% VAT)",
    cart_order_wa: "通过 WhatsApp 发送订单",
    cart_order_msg: "通过 Messenger 发送订单",
    cart_order_direct: "直接提交订单（无需聊天工具）",
    cart_copy_order: "复制订单内容",
    cart_after_confirm: "待确认",
    cart_tier_start: "起步",
    cart_tier_3: "3箱 (-5%)",
    cart_tier_10: "10+箱 (-10%)",
    qv_tiers_net: "购物车阶梯价（每包净价）",
    qv_tiers_gross: "购物车阶梯价（每包含税 +23%）",
    qv_c_1_2: "1–2 箱",
    qv_c_3_9: "3–9 (-5%)",
    qv_c_10: "10+ (-10%)",
    qv_copy_title: "复制该商品链接",
    qv_default_desc: "Wólka Kosowska 仓库现货批发。",
    qv_pack_prefix: "整包",
    del_dpd: "配送：DPD 快递",
    del_inpost: "配送：InPost",
    del_pallet: "配送：托盘物流 (PL / EU)",
    del_pickup: "配送：Wólka Kosowska 仓库自提",
    search_empty: "未找到相关商品：",
    search_show_all: "查看全部结果",
    lightbox_hint: "点击 / 滚轮 / 双指缩放至500% • ← → 切换商品 • F 全屏 • ESC 关闭",
    cmd_ph: "搜索 MHW 商品或输入快捷命令...",
    cmd_group_theme: "2027 主题",
    cmd_group_lang: "语言",
    cmd_group_actions: "快捷操作",
    cmd_group_cats: "分类",
    cmd_search_prefix: "搜索:",
    cmd_empty: "无匹配命令 — 按 Enter 在目录中搜索。",
    cmd_ai: "AI 拍照搜索商品",
    cmd_cart: "打开 B2B 批发购物车",
    cmd_tax: "切换价格模式：净价 / 含税 (+23%)",
    cmd_grid: "视图：网格卡片",
    cmd_table: "视图：批发表格",
    cmd_admin: "管理后台",
  },
} as const;

export type I18nKey = keyof typeof DICT.pl;

const BADGE_MAP: Record<LangId, Record<string, string>> = {
  pl: {
    "NOWOŚĆ": "NOWOŚĆ",
    BESTSELLER: "BESTSELLER",
    "HIT SEZONU": "HIT SEZONU",
  },
  vi: {
    "NOWOŚĆ": "MỚI VỀ",
    BESTSELLER: "BÁN CHẠY",
    "HIT SEZONU": "HOT MÙA",
  },
  zh: {
    "NOWOŚĆ": "新品",
    BESTSELLER: "热销",
    "HIT SEZONU": "爆款",
  },
};

const STOCK_MAP: Record<LangId, Record<string, string>> = {
  pl: {
    "Dostępny": "Dostępny",
    "Ostatnie sztuki": "Ostatnie sztuki",
    Wyprzedany: "Wyprzedany",
  },
  vi: {
    "Dostępny": "Còn hàng",
    "Ostatnie sztuki": "Sắp hết",
    Wyprzedany: "Hết hàng",
  },
  zh: {
    "Dostępny": "现货",
    "Ostatnie sztuki": "库存紧张",
    Wyprzedany: "已售罄",
  },
};

const CAT_MAP: Record<LangId, Record<string, string>> = {
  pl: {},
  vi: {
    "Odzież": "Quần áo",
    "Piżamy i Bielizna": "Đồ ngủ & Đồ lót",
    Obuwie: "Giày dép",
    "Torebki i Plecaki": "Túi xách & Balo",
    "Biżuteria": "Trang sức",
    "Rękawiczki": "Găng tay",
    Skarpety: "Tất / Vớ",
    Akcesoria: "Phụ kiện",
    AGD: "Gia dụng AGD",
    "Perfumy, Kosmetyki i Zapachy": "Nước hoa & Mỹ phẩm",
    Zabawki: "Đồ chơi",
    Prezenty: "Quà tặng",
    "Kolekcja Świąteczna": "Bộ sưu tập Lễ hội",
    "Palety i Kartony": "Pallet & Thùng Mix",
    Wszystkie: "Tất cả",
  },
  zh: {
    "Odzież": "服装",
    "Piżamy i Bielizna": "睡衣与内衣",
    Obuwie: "鞋类",
    "Torebki i Plecaki": "箱包背包",
    "Biżuteria": "饰品",
    "Rękawiczki": "手套",
    Skarpety: "袜子",
    Akcesoria: "配饰",
    AGD: "小家电 AGD",
    "Perfumy, Kosmetyki i Zapachy": "香水美妆",
    Zabawki: "玩具",
    Prezenty: "礼品",
    "Kolekcja Świąteczna": "节日系列",
    "Palety i Kartony": "托盘与整箱",
    Wszystkie: "全部",
  },
};

export function isValidLang(value: string | null): value is LangId {
  return value === "pl" || value === "vi" || value === "zh";
}

export function getStoredLang(): LangId {
  try {
    const raw = localStorage.getItem(LANG_KEY);
    return isValidLang(raw) ? raw : "pl";
  } catch {
    return "pl";
  }
}

let currentLang: LangId = typeof window !== "undefined" ? getStoredLang() : "pl";

export function getLang(): LangId {
  return currentLang;
}

export function t(key: I18nKey, lang: LangId = currentLang): string {
  return DICT[lang][key] ?? DICT.pl[key];
}

export function translateBadge(badge: string, lang: LangId = currentLang): string {
  return BADGE_MAP[lang][badge] || badge;
}

export function translateStock(stock: string, lang: LangId = currentLang): string {
  return STOCK_MAP[lang][stock] || stock;
}

export function translateCategory(cat: string, lang: LangId = currentLang): string {
  if (lang === "pl") return cat;
  return CAT_MAP[lang][cat] || cat;
}

export function applyDomTranslations(lang: LangId = currentLang): void {
  document.documentElement.setAttribute("lang", HTML_LANG[lang]);
  document.documentElement.setAttribute("data-lang", lang);

  document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n") as I18nKey | null;
    if (!key || !(key in DICT.pl)) return;
    el.textContent = t(key, lang);
  });

  document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-i18n-ph]").forEach((el) => {
    const key = el.getAttribute("data-i18n-ph") as I18nKey | null;
    if (!key || !(key in DICT.pl)) return;
    el.placeholder = t(key, lang);
  });

  document.querySelectorAll<HTMLElement>("[data-i18n-title]").forEach((el) => {
    const key = el.getAttribute("data-i18n-title") as I18nKey | null;
    if (!key || !(key in DICT.pl)) return;
    el.setAttribute("title", t(key, lang));
  });

  document.querySelectorAll<HTMLElement>("[data-i18n-aria]").forEach((el) => {
    const key = el.getAttribute("data-i18n-aria") as I18nKey | null;
    if (!key || !(key in DICT.pl)) return;
    el.setAttribute("aria-label", t(key, lang));
  });

  const idxMap: Record<LangId, number> = { pl: 0, vi: 1, zh: 2 };
  document.querySelectorAll<HTMLElement>("[data-lang-thumb]").forEach((thumb) => {
    thumb.style.transform = `translateX(${idxMap[lang] * 100}%)`;
  });
  document.querySelectorAll<HTMLElement>("[data-lang-toggle]").forEach((btn) => {
    const active = btn.getAttribute("data-lang-toggle") === lang;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

export function setLang(lang: LangId): void {
  const safeLang: LangId = isValidLang(lang) ? lang : "pl";
  currentLang = safeLang;
  try {
    localStorage.setItem(LANG_KEY, safeLang);
  } catch {
    // ignore private-mode storage errors
  }
  applyDomTranslations(safeLang);
  window.dispatchEvent(new CustomEvent("mhw:langchange", { detail: { lang: safeLang } }));
}
