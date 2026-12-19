// scripts/google-sheets-sync.gs
// Google Apps Script cho Mix Hurt Wolka — đồng bộ D1 <-> Google Sheet
// Tuong thich chinh xac 6 tab: "Tong quan & Dieu khien", "San pham (Master)",
// "Sua Gia Hang Loat", "Bot Check & Bao Gia", "Log Chot Don Bot", "Cau Hinh D1 & Bot"
// Mat ma: doc WEB_BASE_URL, SHEETS_SYNC_SECRET, BOT_API_SECRET, SHEETS_LOG_WEBHOOK_URL
// tu PropertiesService.getScriptProperties() (KHONG luu o o Sheet).

const CONFIG = {
  SHEETS_SYNC_SECRET: PropertiesService.getScriptProperties().getProperty('SHEETS_SYNC_SECRET') || '',
  BOT_API_SECRET: PropertiesService.getScriptProperties().getProperty('BOT_API_SECRET') || '',
  WEB_BASE_URL: PropertiesService.getScriptProperties().getProperty('WEB_BASE_URL') || 'https://mixhurtwolka.shop',
  SHEETS_LOG_WEBHOOK_URL: PropertiesService.getScriptProperties().getProperty('SHEETS_LOG_WEBHOOK_URL') || '',
  BATCH_SIZE: 100,
  PAGE_LIMIT: 500,
};

// ---------------------------------------------------------------------------
// Helper: goi API Worker voi Bearer token
// ---------------------------------------------------------------------------
function apiFetch(path, method, body) {
  const url = CONFIG.WEB_BASE_URL + path;
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + CONFIG.SHEETS_SYNC_SECRET,
  };
  const options = {
    method: method || 'GET',
    headers: headers,
    muteHttpExceptions: true,
  };
  if (body) options.payload = JSON.stringify(body);
  const res = UrlFetchApp.fetch(url, options);
  return { status: res.getResponseCode(), data: res.getContentText() };
}

// ---------------------------------------------------------------------------
// Helper: parse CSV hang (tuong thong 33 cot A:AG)
// ---------------------------------------------------------------------------
function parseCsvLine(line) {
  const cols = [];
  let i = 0;
  let cur = '';
  let inQ = false;
  while (i < line.length) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') { cur += '"'; i += 2; }
        else { inQ = false; i++; }
      } else { cur += ch; i++; }
    } else {
      if (ch === '"') { inQ = true; i++; }
      else if (ch === ',') { cols.push(cur); cur = ''; i++; }
      else { cur += ch; i++; }
    }
  }
  cols.push(cur);
  return cols.map(c => c.replace(/^"|"$/g, ''));
}

// ---------------------------------------------------------------------------
// Custom Menu
// ---------------------------------------------------------------------------
function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('MixHurtWolka Sync')
    .addItem('1) Pull toan bo san pham tu D1', 'pullAllProducts')
    .addItem('2) Ap dung gia da duyet (Sua Gia Hang Loat)', 'applyApprovedPrices')
    .addItem('3) Push dong da chon len D1', 'pushSelectedRows')
    .addItem('4) Test Bot Check 1 SKU (o B5)', 'testBotCheckSku')
    .addSeparator()
    .addItem('Cap nhat Secret (Script Properties)', 'configureSecrets')
    .addToUi();
}

function configureSecrets() {
  const ui = SpreadsheetApp.getUi();
  const resp = ui.prompt('Nhap SHEETS_SYNC_SECRET (bo trong de gan tu ENV Worker):', ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() === ui.ButtonSet.OK) {
    PropertiesService.getScriptProperties().setProperty('SHEETS_SYNC_SECRET', resp.getResponseText());
    ui.alert('Da luu SHEETS_SYNC_SECRET vao Script Properties.');
  }
}

// ---------------------------------------------------------------------------
// 1) Pull toan bo san pham tu D1 (phan trang limit=500)
// ---------------------------------------------------------------------------
function pullAllProducts() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('San pham (Master)');
  if (!sheet) {
    sheet = ss.insertSheet('San pham (Master)');
  }

  const headers = [
    'sku_upper','id','sku','name','name_pl','category','source_origin',
    'pack_size','units_per_pack','pack_price','unit_price_auto',
    'min_floor_price','currency','variant','badge','description',
    'stock','stock_status','is_published','sort_order','image_url',
    'full_image_url','created_at','updated_at','bot_reply_mode',
    'bot_keywords','bot_note','bot_check_status','sync_action',
    'sync_status','last_synced_at','sync_error','internal_note'
  ];

  // Xoa du lieu cu (giu tieu de)
  sheet.clearContents();
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');

  let offset = 0;
  let allRows = [];
  let hasMore = true;

  while (hasMore) {
    const res = apiFetch(`/api/internal/sheets/products?offset=${offset}&limit=${CONFIG.PAGE_LIMIT}&published=all`, 'GET');
    if (res.status !== 200) {
      SpreadsheetApp.getUi().alert('Loi pull D1: HTTP ' + res.status + '\n' + res.data);
      return;
    }
    const json = JSON.parse(res.data);
    const items = json.items || [];
    allRows = allRows.concat(items);
    hasMore = json.hasMore === true;
    offset += json.limit || CONFIG.PAGE_LIMIT;
    // Checkpoint tránh timeout 6 phút (dùng toast hợp lệ thay vì modelessHtmlOutput không tồn tại)
    if (allRows.length > 0 && allRows.length % 1000 === 0) {
      ss.toast('Đang tải... ' + allRows.length + ' sản phẩm', 'Mix Hurt Sync', 5);
    }
  }

  // Ghi du lieu vao sheet (bat dau tu hang 2)
  const data = allRows.map((it) => [
    it.sku_upper || '', it.id || '', it.sku || '', it.name || '', it.name_pl || '', it.category || '', it.source_origin || '',
    it.pack_size ?? 0, it.units_per_pack ?? 1, it.pack_price ?? '', it.unit_price_auto ?? '',
    it.min_floor_price ?? '', it.currency || 'PLN', it.variant || '', it.badge || '', it.description || '',
    it.stock || '', it.stock_status || '', it.is_published ?? 1, it.sort_order ?? 0,
    it.image_url || '', it.full_image_url || '', it.created_at || '', it.updated_at || '',
    it.bot_reply_mode || 'ASK_ADMIN', it.bot_keywords || '', it.bot_note || '', it.bot_check_status || '',
    it.sync_action || 'KEEP', it.sync_status || 'DA DONG BO', it.last_synced_at || '',
    it.sync_error || '', it.internal_note || ''
  ]);

  if (data.length > 0) {
    sheet.getRange(2, 1, data.length, headers.length).setValues(data);
  }

  // Danh dau 4 cot cong thuc (A, K, V, AB) de khong bi ghi de
  // A=sku_upper, K=unit_price_auto, V=full_image_url, AB=bot_check_status
  sheet.getRange(2, 1, data.length, 1).setFontColor('gray');
  sheet.getRange(2, 11, data.length, 1).setFontColor('gray');
  sheet.getRange(2, 22, data.length, 1).setFontColor('gray');
  sheet.getRange(2, 28, data.length, 1).setFontColor('gray');

  SpreadsheetApp.getUi().alert('Da pull ' + allRows.length + ' san pham tu D1 vao tab "San pham (Master)".');
}

// ---------------------------------------------------------------------------
// 2) Ap dung gia da duyet tu tab "Sua Gia Hang Loat" sang "San pham (Master)"
// ---------------------------------------------------------------------------
function applyApprovedPrices() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const master = ss.getSheetByName('San pham (Master)');
  const priceSheet = ss.getSheetByName('Sua Gia Hang Loat');
  if (!master || !priceSheet) {
    SpreadsheetApp.getUi().alert('Thieu tab "San pham (Master)" hoac "Sua Gia Hang Loat".');
    return;
  }

  const masterLastRow = master.getLastRow();
  const priceLastRow = priceSheet.getLastRow();
  if (masterLastRow < 2 || priceLastRow < 2) {
    SpreadsheetApp.getUi().alert('Khong co du lieu de ap dung.');
    return;
  }

  // Xay map sku_upper -> row tren Master
  const masterData = master.getRange(2, 1, masterLastRow - 1, 33).getValues();
  const skuToRow = new Map();
  for (let i = 0; i < masterData.length; i++) {
    const skuUpper = String(masterData[i][0] || '').trim().toUpperCase();
    if (skuUpper) skuToRow.set(skuUpper, i + 2); // hang 1 la header
  }

  const priceData = priceSheet.getRange(2, 1, priceLastRow - 1, 13).getValues(); // A:M
  let updated = 0;
  const batch = [];

  for (let i = 0; i < priceData.length; i++) {
    const row = priceData[i];
    const skuUpper = String(row[0] || '').trim().toUpperCase();
    const status = String(row[12] || '').trim(); // cot M = trang thai duyet
    const packPrice = row[9] !== '' ? Number(row[9]) : null;    // cot J
    const minFloor = row[11] !== '' ? Number(row[11]) : null;   // cot L
    if (!skuUpper || status !== 'DA DUYET') continue;
    if (packPrice === null) continue;

    const masterRow = skuToRow.get(skuUpper);
    if (!masterRow) continue;

    // Cap nhat cot J (pack_price) va L (min_floor_price) tren Master
    master.getRange(masterRow, 10).setValue(packPrice); // J
    master.getRange(masterRow, 12).setValue(minFloor !== null ? minFloor : ''); // L
    master.getRange(masterRow, 29).setValue('PUSH_PRICE'); // AC sync_action
    master.getRange(masterRow, 30).setValue('CHO PUSH');   // AD sync_status
    updated++;
    batch.push({ sku: String(row[2] || ''), id: String(row[1] || ''), pack_price: packPrice, min_floor_price: minFloor, sync_action: 'PUSH_PRICE' });
  }

  SpreadsheetApp.getUi().alert('Da danh dau ' + updated + ' san pham PUSH_PRICE. Chon "3) Push dong da chon len D1" de gui len Worker.');
}

// ---------------------------------------------------------------------------
// 3) Push dong co AC != KEEP len D1 (batch 100 dong/lan)
// ---------------------------------------------------------------------------
function pushSelectedRows() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const master = ss.getSheetByName('San pham (Master)');
  if (!master) {
    SpreadsheetApp.getUi().alert('Thieu tab "San pham (Master)".');
    return;
  }

  const lastRow = master.getLastRow();
  if (lastRow < 2) { SpreadsheetApp.getUi().alert('Khong co du lieu.'); return; }

  const data = master.getRange(2, 1, lastRow - 1, 33).getValues();
  const toPush = [];
  for (let i = 0; i < data.length; i++) {
    const r = data[i];
    const action = String(r[28] || '').trim(); // AC sync_action
    if (action && action !== 'KEEP') {
      toPush.push({
        sku: r[2] || '',
        id: r[1] || '',
        name: r[3] || '',
        category: r[6] || '',
        pack_size: Number(r[7]) || 1,
        pack_price: r[9] !== '' ? Number(r[9]) : null,
        min_floor_price: r[11] !== '' ? Number(r[11]) : null,
        variant: r[13] || '',
        badge: r[14] || '',
        stock: r[16] || '',
        image_url: r[20] || '',
        description: r[15] || '',
        sort_order: Number(r[19]) || 0,
        units_per_pack: Number(r[8]) || 1,
        name_pl: r[4] || '',
        stock_status: r[17] || '',
        bot_reply_mode: r[24] || 'ASK_ADMIN',
        bot_keywords: r[25] || '',
        bot_note: r[26] || '',
        internal_note: r[32] || '',
        sync_action: action,
      });
    }
  }

  if (toPush.length === 0) {
    SpreadsheetApp.getUi().alert('Khong co dong nao co sync_action khac KEEP.');
    return;
  }

  // Xac neu co xoa
  const hasDelete = toPush.some((it) => it.sync_action === 'DELETE');
  if (hasDelete) {
    const ui = SpreadsheetApp.getUi();
    const resp = ui.alert('Canh bao', 'Phat hien ' + toPush.filter((it) => it.sync_action === 'DELETE').length + ' dong co sync_action = DELETE. Ban co chac chan muon xoa?', ui.ButtonSet.YES_NO);
    if (resp !== ui.ButtonSet.YES) return;
  }

  let processed = 0;
  let okCount = 0;
  const failRows = [];

  for (let i = 0; i < toPush.length; i += CONFIG.BATCH_SIZE) {
    const batch = toPush.slice(i, i + CONFIG.BATCH_SIZE);
    const res = apiFetch('/api/internal/sheets/products/batch', 'POST', { items: batch, confirmDelete: hasDelete });
    if (res.status !== 200) {
      SpreadsheetApp.getUi().alert('Loi push batch: HTTP ' + res.status + '\n' + res.data);
      return;
    }
    const json = JSON.parse(res.data);
    const results = json.results || [];
    for (let j = 0; j < results.length; j++) {
      const r = results[j];
      const idx = i + j;
      const masterRow = idx + 2; // hang 1 header
      processed++;
      if (r.ok) {
        okCount++;
        master.getRange(masterRow, 2).setValue(r.id || '');           // B id
        master.getRange(masterRow, 30).setValue('DA DONG BO');       // AD sync_status
        master.getRange(masterRow, 31).setValue(new Date().toISOString()); // AE last_synced_at
        master.getRange(masterRow, 32).setValue('');                 // AF sync_error
        master.getRange(masterRow, 29).setValue('KEEP');             // AC reset
      } else {
        failRows.push(masterRow);
        master.getRange(masterRow, 30).setValue('LOI');              // AD
        master.getRange(masterRow, 32).setValue(r.error || '');      // AF
      }
    }
  }

  SpreadsheetApp.getUi().alert('Da push ' + okCount + '/' + processed + ' dong thanh cong.' + (failRows.length > 0 ? ' ' + failRows.length + ' dong loi (xem cot AF).' : ''));
}

// ---------------------------------------------------------------------------
// 4) Test Bot Check 1 SKU (lay SKU tu o B5 tren tab "Bot Check & Bao Gia")
// ---------------------------------------------------------------------------
function testBotCheckSku() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName('Bot Check & Bao Gia');
  if (!sheet) {
    SpreadsheetApp.getUi().alert('Thieu tab "Bot Check & Bao Gia".');
    return;
  }
  const sku = sheet.getRange('B5').getValue();
  if (!sku) {
    SpreadsheetApp.getUi().alert('Nhap SKU vao o B5.');
    return;
  }
  const res = apiFetch('/api/internal/bot/price?sku=' + encodeURIComponent(sku), 'GET');
  if (res.status !== 200) {
    SpreadsheetApp.getUi().alert('Loi API: HTTP ' + res.status + '\n' + res.data);
    return;
  }
  const json = JSON.parse(res.data);
  let msg = 'SKU: ' + json.sku + '\n';
  msg += 'Tim thay: ' + json.found + '\n';
  msg += 'Quyet dinh: ' + json.decision + '\n';
  msg += 'Gia: ' + (json.pack_price !== null ? json.pack_price + ' PLN' : 'chua co') + '\n';
  msg += 'Gia san: ' + (json.min_floor_price !== null ? json.min_floor_price + ' PLN' : 'chua co') + '\n';
  msg += 'Ton kho: ' + json.stock + ' (' + json.stock_status + ')\n';
  msg += 'Tra loi khach: ' + json.suggestedReplyPl;
  SpreadsheetApp.getUi().alert(msg);
}

// ---------------------------------------------------------------------------
// doPost: nhan log don tu /api/internal/bot/order-log va ghi vao tab "Log Chot Don Bot"
// ---------------------------------------------------------------------------
function doPost(e) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName('Log Chot Don Bot');
  if (!sheet) {
    sheet = ss.insertSheet('Log Chot Don Bot');
    const headers = [
      'Ma don Bot','Thoi gian','Kenh','Ten khach / SDT','SKU','Ten san pham (Master)',
      'So luong','Gia si Master (PLN)','Gia san (PLN)','Gia Bot bao (PLN)','Thanh tien (PLN)',
      'Kiem tra gia san','Ton kho Master','Kiem tra ton kho','Van chuyen','Dia chi giao hang',
      'Trang thai don','Nguoi xu ly','Ghi chu don hang'
    ];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  }

  let body;
  try {
    body = JSON.parse(e.postData.getDataAsString());
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'JSON khong hop le' })).setMimeType(ContentService.MimeType.JSON);
  }

  const row = [
    body.order_id || '',
    new Date(),
    body.channel || 'messenger',
    body.customer || '',
    body.sku || '',
    body.name || '',
    body.qty || 0,
    body.master_price ?? '',
    body.floor_price ?? '',
    body.bot_price ?? '',
    body.line_total ?? '',
    body.price_check || '',
    body.stock || '',
    body.stock_check || '',
    body.shipping || '',
    body.address || '',
    body.status || 'CHO XU LY',
    body.operator || '',
    body.note || ''
  ];
  sheet.appendRow(row);

  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}
