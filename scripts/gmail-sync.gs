// ==========================================
// 1. CẤU TRÚC GIAO DIỆN & HÀM TIỆN ÍCH
// ==========================================

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || "";
  if (action === "syncToVercel") {
    const res = syncKianDataToVercel();
    return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
  }
  if (action === "syncAllEmails" || action === "syncEmails" || action === "triggerEmailSync") {
    const resSync = triggerManualEmailSync();
    return ContentService.createTextOutput(JSON.stringify(resSync)).setMimeType(ContentService.MimeType.JSON);
  }
  if (action === "updateProcessedLabels" || action === "updateGmailLabels") {
    const count = updateProcessedEmailLabelsInGmail();
    return ContentService.createTextOutput(JSON.stringify({ success: true, count: count })).setMimeType(ContentService.MimeType.JSON);
  }
  if (action === "syncOrderEmails") {
    const oCount = syncOrderEmailsToApp(false);
    return ContentService.createTextOutput(JSON.stringify({ success: true, orderCount: oCount })).setMimeType(ContentService.MimeType.JSON);
  }
  if (action === "syncBankEmails") {
    const bCount = syncBankEmailsToApp(false);
    return ContentService.createTextOutput(JSON.stringify({ success: true, bankCount: bCount })).setMimeType(ContentService.MimeType.JSON);
  }
  return ContentService.createTextOutput("Kian Sync Service Active");
}

function doPost(e) {
  let action = (e && e.parameter && e.parameter.action) || "";
  try {
    if (e && e.postData && e.postData.contents) {
      const postJson = JSON.parse(e.postData.contents);
      if (!action && postJson.action) action = postJson.action;
    }
  } catch(err) {}

  if (action === "syncAllEmails" || action === "syncEmails" || action === "triggerEmailSync") {
    const resSync = triggerManualEmailSync();
    return ContentService.createTextOutput(JSON.stringify(resSync)).setMimeType(ContentService.MimeType.JSON);
  }
  if (action === "updateProcessedLabels" || action === "updateGmailLabels") {
    const count = updateProcessedEmailLabelsInGmail();
    return ContentService.createTextOutput(JSON.stringify({ success: true, count: count })).setMimeType(ContentService.MimeType.JSON);
  }
  return ContentService.createTextOutput(JSON.stringify({ success: true, message: "POST received" })).setMimeType(ContentService.MimeType.JSON);
}

function include(filename) {
  try {
    return HtmlService.createTemplateFromFile(filename).evaluate().getContent();
  } catch (e) {
    return HtmlService.createHtmlOutputFromFile(filename).getContent();
  }
}

/**
 * HÀM CHUẨN HÓA TOÀN BỘ DATABASE THEO BỘ 7 TRẠNG THÁI CHUẨN
 */
function standardizeAllSheetStatuses() {
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss) return { success: false, message: "❌ Không tìm thấy Spreadsheet!" };

    let updatedCountP = 0;
    let updatedCountF = 0;
    let updatedCountD = 0;

    // 1. Standardize Sheet Purchase (13 columns)
    const pSheet = ss.getSheetByName("Purchase");
    if (pSheet && pSheet.getLastRow() >= 2) {
      const lastColP = Math.max(pSheet.getLastColumn(), 13);
      const pRange = pSheet.getRange(2, 1, pSheet.getLastRow() - 1, lastColP);
      const pData = pRange.getValues();
      let pChanged = false;

      for (let i = 0; i < pData.length; i++) {
        const row = pData[i];
        const wh = String(row[3] || "").trim();
        const lowerWh = wh.toLowerCase();
        const nguonTien = String(row[8] || "").trim();
        const cardStatus = String(row[9] || "").trim();
        const lowerCardStatus = cardStatus.toLowerCase();
        const ghiChu = String(row[10] || "").trim();
        const lowerGhiChu = ghiChu.toLowerCase();

        const nameClean = nguonTien.toLowerCase();
        const isCredit = nameClean.includes("credit") || nameClean.includes("tín dụng") || nameClean.includes("thẻ visa") ||
                         (nameClean.includes("rakuten") && !nameClean.includes("rakub") && !nameClean.includes("rakuten bank")) ||
                         nameClean.includes("jcb") || nameClean.includes("master") ||
                         nameClean.includes("trả sau") || nameClean.startsWith("c-") || nameClean.startsWith("c_") ||
                         nameClean.includes("bic chi") ||
                         nameClean.includes("amazon chi");

        let targetStatus = cardStatus;

        if (lowerWh.includes("hủy") || lowerWh.includes("bị hủy") || lowerWh.includes("cancel")) {
          if (lowerWh.includes("hoàn") || lowerCardStatus.includes("hoàn")) {
            targetStatus = "ĐÃ HOÀN TIỀN";
          } else {
            targetStatus = "Hủy";
          }
        } else if (
          lowerCardStatus.includes("pre-order") || lowerCardStatus.includes("preorder") ||
          lowerCardStatus.includes("pre_order") || lowerCardStatus.includes("sao kê") ||
          lowerCardStatus.includes("chờ trừ") || lowerGhiChu.includes("pre-order") ||
          lowerGhiChu.includes("preorder") || lowerGhiChu.includes("chờ sao kê") ||
          lowerGhiChu.includes("chờ trừ thẻ") || (isCredit && (lowerWh === "chờ ship" || lowerWh.includes("chờ ship") || lowerWh.includes("chusen")))
        ) {
          if (lowerCardStatus.includes("đã sao kê") || lowerCardStatus.includes("đã trừ thẻ")) {
            targetStatus = "HOAN_TAT";
          } else {
            targetStatus = "PRE-ORDER";
          }
        } else if (!targetStatus) {
          targetStatus = "HOAN_TAT";
        } else if (targetStatus !== "ĐÃ SAO KÊ" && targetStatus !== "PRE-ORDER" && targetStatus !== "BỊ HỦY" && targetStatus !== "Hủy" && targetStatus !== "ĐÃ HOÀN TIỀN") {
          targetStatus = "HOAN_TAT";
        }

        if (row[9] !== targetStatus) {
          row[9] = targetStatus;
          pChanged = true;
          updatedCountP++;
        }
      }

      if (pChanged) {
        pRange.setValues(pData);
      }
    }

    // 2. Standardize Sheet Family (11 columns)
    const fSheet = ss.getSheetByName("Family") || ss.getSheetByName("ThuChi");
    if (fSheet && fSheet.getLastRow() >= 2) {
      const lastColF = Math.max(fSheet.getLastColumn(), 11);
      const fRange = fSheet.getRange(2, 1, fSheet.getLastRow() - 1, lastColF);
      const fData = fRange.getValues();
      let fChanged = false;

      for (let i = 0; i < fData.length; i++) {
        const row = fData[i];
        const statusVal = String(row[9] || "").trim();
        const lowerStatus = statusVal.toLowerCase();
        const ghiChu = String(row[8] || "").toLowerCase();
        const noiDung = String(row[4] || "").toLowerCase();

        let targetStatus = statusVal;
        if (
          lowerStatus.includes("pre-order") || lowerStatus.includes("preorder") || lowerStatus.includes("sao kê") ||
          ghiChu.includes("pre-order") || ghiChu.includes("preorder") || ghiChu.includes("chờ sao kê") ||
          noiDung.includes("pre-order") || noiDung.includes("preorder") || noiDung.includes("chờ sao kê")
        ) {
          targetStatus = (lowerStatus.includes("đã sao kê") || lowerStatus.includes("hoan_tat")) ? "HOAN_TAT" : "PRE-ORDER";
        } else if (!targetStatus || (targetStatus !== "PRE-ORDER" && targetStatus !== "ĐÃ SAO KÊ")) {
          targetStatus = "HOAN_TAT";
        }

        if (row[9] !== targetStatus) {
          row[9] = targetStatus;
          fChanged = true;
          updatedCountF++;
        }
      }

      if (fChanged) {
        fRange.setValues(fData);
      }
    }

    // 3. Standardize Sheet Debt
    const dSheet = ss.getSheetByName("Debt") || ss.getSheetByName("CongNo");
    if (dSheet && dSheet.getLastRow() >= 2) {
      const lastColD = Math.max(dSheet.getLastColumn(), 13);
      const dRange = dSheet.getRange(2, 1, dSheet.getLastRow() - 1, lastColD);
      const dData = dRange.getValues();
      let dChanged = false;

      for (let i = 0; i < dData.length; i++) {
        const row = dData[i];
        const duNo = Number(row[9]) || 0;
        let targetStatus = duNo > 0 ? "DANG_NO" : "DA_TRA";
        if (row[10] !== targetStatus) {
          row[10] = targetStatus;
          dChanged = true;
          updatedCountD++;
        }
      }

      if (dChanged) {
        dRange.setValues(dData);
      }
    }

    return {
      success: true,
      message: `✅ Đã chuẩn hóa toàn bộ database theo 7 trạng thái chuẩn (Purchase: ${updatedCountP}, Family: ${updatedCountF}, Debt: ${updatedCountD})!`
    };
  } catch (err) {
    return { success: false, message: "❌ Lỗi khi chuẩn hóa database: " + err.toString() };
  }
}

function runSyncHistoricalPreOrders() {
  return syncMissingHistoricalPreOrdersToLedger();
}

function onEdit(e) {
  try {
    const sheet = e && e.range && typeof e.range.getSheet === 'function' ? e.range.getSheet() : null;
    const sheetName = sheet && typeof sheet.getName === 'function' ? String(sheet.getName() || "").trim() : "";

    if (typeof clearAppDataCache === 'function') clearAppDataCache();
    if (typeof clearAllWalletStatementCaches === 'function') {
      try { clearAllWalletStatementCaches(); } catch (err) {}
    }
    if (typeof incrementDataVersion === 'function') {
      try { incrementDataVersion(); } catch (err) {}
    }
    if ((!sheetName || sheetName === "WalletLedger") && typeof checkAndSyncWalletLedgerChanges === 'function') {
      const ss = (e && e.source) || (sheet && typeof sheet.getParent === 'function' ? sheet.getParent() : null);
      try { checkAndSyncWalletLedgerChanges(ss, true); } catch (err) {}
    }
  } catch (err) {}
}

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('🚀 Vercel Cloud')
      .addItem('💾 Backup Về Sheet Ngay', 'manualBackupFromVercelToSheet')
      .addItem('💾 Backup STien (File Sheet Riêng)', 'manualBackupStienFromVercelToSheet')
      .addItem('🔗 Cấu Hình File Sheet Backup STien', 'configureStienBackupSpreadsheet')
      .addItem('🕒 Bật Tự Động Backup (3 ngày/lần · 08:00 JST)', 'enableAutomatic3DayBackup')
      .addItem('⏹ Tắt Tự Động Backup', 'disableAutomaticBackup')
      .addSeparator()
      .addItem('🔄 Quét Mail Ngay (Mua hàng + Ngân hàng)', 'manualSyncAllEmailsFromMenu')
      .addItem('📧 Bật Tự Động Bắt Mail (3h/lần · ngủ đêm)', 'enableAutomaticEmailSync')
      .addItem('🔑 Mở Lại Quét Mail (Xóa Cờ Ngắt Neon)', 'clearQuotaPauseAndResume')
      .addItem('⏸ Tạm Dừng Tự Động Bắt Mail', 'disableAutomaticEmailSync')
      .addToUi();
  } catch (err) {}
}

/**
 * ============================================================
 * TỰ ĐỘNG BẮT MAIL NGÂN HÀNG & MUA HÀNG (KIAN & KICHU) GỬI VỀ VERCEL
 * Đã tối ưu hạn mức Gmail (< 500 lượt gọi / ngày)
 * ============================================================
 */
var GMAIL_BANK_FOLDER = "NGANHANG";
var GMAIL_ORDER_FOLDER = "MUAHANG";
var VERCEL_WEBHOOK_URL = "https://qlytaichinh.vercel.app/api/gas";
var VERCEL_API_KEY = "KIAN_FIN_2026";

// Cấu hình tiết kiệm hạn mức Neon Postgres (giờ Nhật JST = UTC+9)
var PAUSE_AUTO_SYNC_UNTIL_JST = "2027-01-01"; // Tạm ngừng tự động quét tới đầu tháng sau (đặt "" để tắt tạm ngừng)
var QUIET_HOURS_START_JST = 0;                // 00:00 JST bắt đầu ngủ ban đêm
var QUIET_HOURS_END_JST = 7;                  // 07:00 JST tự động thức dậy quét lại
var AUTO_SYNC_INTERVAL_HOURS = 3;             // Quét mỗi 3 tiếng/lần ban ngày để tránh đánh thức DB liên tục
var MAX_AUTO_SYNCS_PER_MONTH = 220;           // Giới hạn an toàn số lần tự quét/tháng (~180 lần là bình thường ở chu kỳ 3h)

function getJstTodayIso() {
  return Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy-MM-dd");
}

function getJstYearMonth() {
  return Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy-MM");
}

function isQuietHoursJST() {
  var hourJst = parseInt(Utilities.formatDate(new Date(), "Asia/Tokyo", "H"), 10);
  if (isNaN(hourJst)) return false;
  if (QUIET_HOURS_START_JST === QUIET_HOURS_END_JST) return false;
  if (QUIET_HOURS_START_JST < QUIET_HOURS_END_JST) {
    return hourJst >= QUIET_HOURS_START_JST && hourJst < QUIET_HOURS_END_JST;
  }
  return hourJst >= QUIET_HOURS_START_JST || hourJst < QUIET_HOURS_END_JST;
}

function checkAutoSyncBlockedReason() {
  var todayJst = getJstTodayIso();
  if (PAUSE_AUTO_SYNC_UNTIL_JST && todayJst < PAUSE_AUTO_SYNC_UNTIL_JST) {
    return "Đang tạm ngừng quét tự động đến " + PAUSE_AUTO_SYNC_UNTIL_JST + " (JST) để chờ đầu tháng mới.";
  }

  var props = PropertiesService.getScriptProperties();
  var curMonth = getJstYearMonth();
  var pausedMonth = props.getProperty("NEON_AUTO_SYNC_PAUSED_MONTH") || "";
  if (pausedMonth === curMonth) {
    var reason = props.getProperty("NEON_AUTO_SYNC_PAUSED_REASON") || "Phát hiện hết/gần hết hạn mức Neon.";
    return "Đã tự ngắt quét tự động trong tháng " + curMonth + " (" + reason + ") — vui lòng quét thủ công.";
  }

  var countMonth = props.getProperty("AUTO_SYNC_COUNT_MONTH") || "";
  var runCount = (countMonth === curMonth) ? parseInt(props.getProperty("AUTO_SYNC_COUNT_VAL") || "0", 10) : 0;
  if (MAX_AUTO_SYNCS_PER_MONTH > 0 && runCount >= MAX_AUTO_SYNCS_PER_MONTH) {
    return "Đã đạt ngưỡng an toàn " + MAX_AUTO_SYNCS_PER_MONTH + " lần tự quét trong tháng " + curMonth + " — chuyển sang quét thủ công.";
  }

  return "";
}

function incrementMonthlyAutoSyncCount() {
  var props = PropertiesService.getScriptProperties();
  var curMonth = getJstYearMonth();
  var countMonth = props.getProperty("AUTO_SYNC_COUNT_MONTH") || "";
  var runCount = (countMonth === curMonth) ? parseInt(props.getProperty("AUTO_SYNC_COUNT_VAL") || "0", 10) : 0;
  props.setProperty("AUTO_SYNC_COUNT_MONTH", curMonth);
  props.setProperty("AUTO_SYNC_COUNT_VAL", String(runCount + 1));
}

function detectAndPauseOnQuotaExceeded(httpCode, bodyText) {
  var textLow = String(bodyText || "").toLowerCase();
  var isQuota = (httpCode === 402) ||
    textLow.indexOf("exceeded the quota") !== -1 ||
    textLow.indexOf("quota") !== -1 && (httpCode >= 400 || textLow.indexOf("upgrade your plan") !== -1 || textLow.indexOf("402") !== -1);
  if (!isQuota) return false;

  var props = PropertiesService.getScriptProperties();
  var curMonth = getJstYearMonth();
  props.setProperty("NEON_AUTO_SYNC_PAUSED_MONTH", curMonth);
  props.setProperty("NEON_AUTO_SYNC_PAUSED_REASON", "HTTP " + httpCode + " Neon quota exceeded lúc " + Utilities.formatDate(new Date(), "Asia/Tokyo", "yyyy-MM-dd HH:mm") + " JST");
  console.error("🛑 Đã tự động NGẮT quét mail tự động tháng " + curMonth + " do Neon báo hết hạn mức (HTTP " + httpCode + ")!");
  return true;
}

function clearQuotaPauseAndResume() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty("NEON_AUTO_SYNC_PAUSED_MONTH");
  props.deleteProperty("NEON_AUTO_SYNC_PAUSED_REASON");
  props.setProperty("AUTO_SYNC_COUNT_MONTH", getJstYearMonth());
  props.setProperty("AUTO_SYNC_COUNT_VAL", "0");
  try {
    SpreadsheetApp.getUi().alert("Đã Mở Lại", "✅ Đã xóa cờ ngắt hạn mức và reset bộ đếm tháng. Có thể quét tự động lại (trừ khi đang trong PAUSE_AUTO_SYNC_UNTIL_JST).", SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) {
    console.log("Đã reset cờ ngắt hạn mức Neon.");
  }
}

function enableAutomaticEmailSync() {
  var ui = SpreadsheetApp.getUi();
  try {
    disableAutomaticEmailSync(true);
    ensureSyncLabelsExist();

    ScriptApp.newTrigger('syncAllEmailsToApp')
      .timeBased()
      .everyHours(AUTO_SYNC_INTERVAL_HOURS)
      .create();

    ui.alert(
      'Kích Hoạt Thành Công',
      '✅ Đã bật chế độ TỰ ĐỘNG BẮT MAIL SIÊU TIẾT KIỆM!\n\n' +
      '• Chu kỳ ban ngày: mỗi ' + AUTO_SYNC_INTERVAL_HOURS + ' tiếng/lần\n' +
      '• Ban đêm (' + QUIET_HOURS_START_JST + ':00 – ' + QUIET_HOURS_END_JST + ':00 JST): tự ngủ\n' +
      (PAUSE_AUTO_SYNC_UNTIL_JST ? ('• Tạm ngừng hiện tại đến: ' + PAUSE_AUTO_SYNC_UNTIL_JST + ' (JST)\n') : '') +
      '• Cầu dao an toàn: tự NGẮT cả tháng nếu Neon báo HTTP 402/hết quota hoặc chạm ' + MAX_AUTO_SYNCS_PER_MONTH + ' lần/tháng\n\n' +
      'Bạn vẫn có thể bấm Quét thủ công bất cứ lúc nào.',
      ui.ButtonSet.OK
    );
  } catch (err) {
    ui.alert('Lỗi Kích Hoạt', 'Không thể tạo trigger tự động: ' + err.message, ui.ButtonSet.OK);
  }
}

function disableAutomaticEmailSync(silent) {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    var fn = triggers[i].getHandlerFunction();
    if (fn === 'syncBankEmailsToApp' || fn === 'syncAllEmailsToApp' || fn === 'syncOrderEmailsToApp') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  if (!silent) {
    var ui = SpreadsheetApp.getUi();
    ui.alert('Thông Báo', '⏸ Đã tạm dừng tự động bắt mail.', ui.ButtonSet.OK);
  }
}

function syncAllEmailsToApp(forceRun) {
  var isManual = forceRun === true;
  if (!isManual) {
    var blockReason = checkAutoSyncBlockedReason();
    if (blockReason) {
      console.log("⏸ " + blockReason);
      return { bankCount: 0, orderCount: 0, total: 0, skipped: true, reason: blockReason };
    }
    if (isQuietHoursJST()) {
      console.log("🌙 Đang trong giờ ngủ ban đêm (" + QUIET_HOURS_START_JST + ":00–" + QUIET_HOURS_END_JST + ":00 JST) — bỏ qua lần quét tự động để Neon tự ngủ.");
      return { bankCount: 0, orderCount: 0, total: 0, skippedQuietHours: true };
    }
    incrementMonthlyAutoSyncCount();
  }

  var bankCount = 0;
  var orderCount = 0;

  try {
    bankCount = syncBankEmailsToApp(true);
  } catch (bErr) {
    console.error("Lỗi sync bank emails:", bErr);
  }

  if (!isManual && checkAutoSyncBlockedReason()) {
    return { bankCount: bankCount, orderCount: 0, total: bankCount, pausedByQuota: true };
  }

  try {
    orderCount = syncOrderEmailsToApp(true);
  } catch (oErr) {
    console.error("Lỗi sync order emails:", oErr);
  }

  if (!isManual && checkAutoSyncBlockedReason()) {
    return { bankCount: bankCount, orderCount: orderCount, total: bankCount + orderCount, pausedByQuota: true };
  }

  try {
    updateProcessedEmailLabelsInGmail();
  } catch (labelErr) {
    console.error("Lỗi cập nhật nhãn Gmail:", labelErr);
  }

  return { bankCount: bankCount, orderCount: orderCount, total: bankCount + orderCount };
}

function manualSyncAllEmailsFromMenu() {
  var res = syncAllEmailsToApp(true);
  var ui = SpreadsheetApp.getUi();
  ui.alert(
    'Kết Quả Quét Mail',
    '✅ Đã quét và đồng bộ thành công sang Vercel:\n' +
    '• 💳 Ngân hàng: ' + res.bankCount + ' email\n' +
    '• 📦 Mua hàng: ' + res.orderCount + ' email',
    ui.ButtonSet.OK
  );
}

function manualSyncOrderEmailsFromMenu() {
  var count = syncOrderEmailsToApp(false);
  var ui = SpreadsheetApp.getUi();
  ui.alert('Kết Quả Quét Mail Mua Hàng', 'Đã quét và đồng bộ ' + count + ' email đơn mua hàng sang Vercel!', ui.ButtonSet.OK);
}

function manualSyncBankEmailsFromMenu() {
  var count = syncBankEmailsToApp(false);
  var ui = SpreadsheetApp.getUi();
  ui.alert('Kết Quả Quét Mail Ngân Hàng', 'Đã quét và đồng bộ ' + count + ' email ngân hàng sang Vercel!', ui.ButtonSet.OK);
}

function triggerManualEmailSync() {
  var bCount = 0;
  var oCount = 0;
  try {
    oCount = syncOrderEmailsToApp(true);
  } catch (e1) {
    console.error("Lỗi sync order:", e1);
  }
  try {
    bCount = syncBankEmailsToApp(true);
  } catch (e2) {
    console.error("Lỗi sync bank:", e2);
  }
  try {
    updateProcessedEmailLabelsInGmail();
  } catch (e3) {}
  return { success: true, bankCount: bCount, orderCount: oCount, total: bCount + oCount };
}

function ensureSyncLabelsExist() {
  try {
    if (!GmailApp.getUserLabelByName(GMAIL_ORDER_FOLDER + "/Đã lên đơn")) {
      try { GmailApp.createLabel(GMAIL_ORDER_FOLDER + "/Đã lên đơn"); } catch(e1) {}
    }
    if (!GmailApp.getUserLabelByName(GMAIL_BANK_FOLDER + "/Đã lên đơn")) {
      try { GmailApp.createLabel(GMAIL_BANK_FOLDER + "/Đã lên đơn"); } catch(e2) {}
    }
  } catch(e) {}
}

function syncOrderEmailsToApp(silent) {
  var shopSenders = 'from:(auto-confirm@amazon.co.jp OR amazon.co.jp OR order@rakuten.co.jp OR shopping-order-master@mail.yahoo.co.jp OR no-reply@mercari.jp OR p-bandai.jp)';
  var orderKeywords = 'subject:(注文済み OR ご注文承りました OR ご注文受付確認 OR ご注文ありがとうございます OR 注文内容ご確認 OR ご注文の確認 OR "Amazon.co.jpでのご注文")';
  var query = '((label:MUAHANG OR label:"MUA HANG" OR (' + shopSenders + ' ' + orderKeywords + ' -{荷物が発送されました 配達中 配達済み 発送完了} newer_than:3d)) -label:"MUAHANG/Đã lên đơn") OR (label:"MUAHANG/Đã lên đơn" is:unread)';

  var threads = [];
  try {
    threads = GmailApp.search(query, 0, 15);
  } catch (sqErr) {
    console.error("Lỗi search Gmail MUAHANG:", sqErr);
    return 0;
  }
  if (!threads || threads.length === 0) return 0;

  var muahangLbl = null;
  try { muahangLbl = GmailApp.getUserLabelByName(GMAIL_ORDER_FOLDER); } catch(e) {}
  var syncedCount = 0;

  for (var i = 0; i < threads.length; i++) {
    var thread = threads[i];
    var labels = thread.getLabels();
    var isProcessed = false;
    var hasMuahang = false;

    for (var l = 0; l < labels.length; l++) {
      var lRaw = labels[l].getName();
      var lName = lRaw.toLowerCase();
      if (lRaw === GMAIL_ORDER_FOLDER) hasMuahang = true;
      if (lName.indexOf('đã lên đơn') !== -1 || lName.indexOf('đã xử lý') !== -1 || lName.indexOf('processed') !== -1) {
        isProcessed = true;
      }
    }
    if (isProcessed && !thread.isUnread()) continue;

    if (muahangLbl && !hasMuahang) {
      try { thread.addLabel(muahangLbl); } catch(lblErr) {}
    }

    var messages = thread.getMessages();
    for (var j = 0; j < messages.length; j++) {
      var msg = messages[j];
      if (isProcessed && !msg.isUnread()) continue;
      var plain = msg.getPlainBody() || "";
      var html = msg.getBody() || "";
      var emailText = (plain && plain.trim().length > 30) ? plain : html;

      var payload = {
        apiKey: VERCEL_API_KEY,
        emailType: "ORDER",
        folder: GMAIL_ORDER_FOLDER,
        messageId: msg.getId(),
        from: msg.getFrom(),
        to: msg.getTo(),
        subject: msg.getSubject(),
        date: msg.getDate() ? msg.getDate().toISOString() : new Date().toISOString(),
        rawEmail: emailText,
        htmlBody: html
      };

      try {
        var response = UrlFetchApp.fetch(VERCEL_WEBHOOK_URL, {
          method: "post",
          contentType: "application/json",
          payload: JSON.stringify(payload),
          muteHttpExceptions: true
        });
        var respText = response.getContentText();
        if (detectAndPauseOnQuotaExceeded(response.getResponseCode(), respText)) {
          return syncedCount;
        }
        var resJson = JSON.parse(respText);
        if (resJson && resJson.success) {
          syncedCount++;
        }
      } catch (err) {
        console.error("Lỗi gửi webhook email mua hàng:", err);
      }
    }
  }

  if (!silent) {
    try { updateProcessedEmailLabelsInGmail(); } catch (e) {}
  }

  return syncedCount;
}

function syncBankEmailsToApp(silent) {
  var query = '((label:NGANHANG OR label:"NGAN HANG" OR label:nganhang OR label:"Ngân hàng") -label:"NGANHANG/Đã lên đơn") OR (label:"NGANHANG/Đã lên đơn" is:unread) OR (from:(rakuten-bank.co.jp OR mail.rakuten-card.co.jp OR resonabank.co.jp OR mufg.jp OR smbc-card.com OR aeon.co.jp OR saisoncard.co.jp OR epocard.jp) newer_than:2d is:unread)';

  var threads = [];
  try {
    threads = GmailApp.search(query, 0, 15);
  } catch (sqErr) {
    console.error("Lỗi search Gmail NGANHANG:", sqErr);
    return 0;
  }
  if (!threads || threads.length === 0) return 0;

  var syncedCount = 0;

  for (var i = 0; i < threads.length; i++) {
    var thread = threads[i];
    var labels = thread.getLabels();
    var isProcessed = false;

    for (var l = 0; l < labels.length; l++) {
      var lName = labels[l].getName().toLowerCase();
      if (lName.indexOf('đã lên đơn') !== -1 || lName.indexOf('đã xử lý') !== -1 || lName.indexOf('processed') !== -1) {
        isProcessed = true;
        break;
      }
    }
    if (isProcessed && !thread.isUnread()) continue;

    var messages = thread.getMessages();
    for (var j = 0; j < messages.length; j++) {
      var msg = messages[j];
      if (isProcessed && !msg.isUnread()) continue;
      var plain = msg.getPlainBody() || "";
      var html = msg.getBody() || "";
      var emailText = (plain && plain.trim().length > 30) ? plain : html;

      var payload = {
        apiKey: VERCEL_API_KEY,
        emailType: "BANK",
        folder: GMAIL_BANK_FOLDER,
        messageId: msg.getId(),
        from: msg.getFrom(),
        to: msg.getTo(),
        subject: msg.getSubject(),
        date: msg.getDate() ? msg.getDate().toISOString() : new Date().toISOString(),
        rawEmail: emailText,
        htmlBody: html
      };

      try {
        var response = UrlFetchApp.fetch(VERCEL_WEBHOOK_URL, {
          method: "post",
          contentType: "application/json",
          payload: JSON.stringify(payload),
          muteHttpExceptions: true
        });
        var respText = response.getContentText();
        if (detectAndPauseOnQuotaExceeded(response.getResponseCode(), respText)) {
          return syncedCount;
        }
        var resJson = JSON.parse(respText);
        if (resJson && resJson.success && (resJson.addedCount > 0 || resJson.isConfirmation || resJson.skippedCount > 0)) {
          syncedCount++;
          try { if (msg.isUnread()) msg.markRead(); } catch(mrErr) {}
        }
      } catch (err) {
        console.error("Lỗi gửi webhook:", err);
      }
    }
  }

  if (!silent) {
    try { updateProcessedEmailLabelsInGmail(); } catch (labelErr) {
      console.error("Lỗi cập nhật nhãn Gmail:", labelErr);
    }
  }

  return syncedCount;
}

function manualUpdateProcessedEmailLabels() {
  var count = updateProcessedEmailLabelsInGmail();
  var ui = SpreadsheetApp.getUi();
  ui.alert('Đánh Dấu Gmail', 'Đã gắn nhãn "Đã lên đơn" và sao vàng ⭐ cho ' + count + ' email đã lên sổ sách!', ui.ButtonSet.OK);
}

function updateProcessedEmailLabelsInGmail() {
  var resp = UrlFetchApp.fetch(VERCEL_WEBHOOK_URL, {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify({
      action: "getPendingGmailLabels",
      apiKey: VERCEL_API_KEY,
      args: [{ apiKey: VERCEL_API_KEY }]
    }),
    muteHttpExceptions: true
  });

  var respText = resp.getContentText();
  if (detectAndPauseOnQuotaExceeded(resp.getResponseCode(), respText)) {
    return 0;
  }

  var resJson = JSON.parse(respText);
  if (!resJson || !resJson.success || !Array.isArray(resJson.items) || resJson.items.length === 0) {
    return 0;
  }

  cleanupDuplicateFlatProcessedLabel();

  var labelCache = {};
  function getOrCreateLabel(name) {
    if (labelCache[name]) return labelCache[name];
    var lbl = GmailApp.getUserLabelByName(name);
    if (!lbl) {
      if (name.indexOf('/') !== -1) {
        var parentName = name.split('/')[0];
        if (!GmailApp.getUserLabelByName(parentName)) {
          try { GmailApp.createLabel(parentName); } catch(pErr) {}
        }
      }
      try {
        lbl = GmailApp.createLabel(name);
      } catch (e) {
        console.error("Không thể tạo nhãn " + name + ":", e);
      }
    }
    labelCache[name] = lbl;
    return lbl;
  }

  var rootFlat = null;
  try { rootFlat = GmailApp.getUserLabelByName("Đã lên đơn"); } catch(e) {}

  var successIds = [];
  for (var k = 0; k < resJson.items.length; k++) {
    var it = resJson.items[k];
    var mId = it.message_id;
    if (!mId) {
      successIds.push(it.id);
      continue;
    }

    var targetFolder = it.folder || (it.email_type === 'ORDER' ? GMAIL_ORDER_FOLDER : GMAIL_BANK_FOLDER);
    var isDismissed = String(it.status || '').toUpperCase() === 'DISMISSED';
    var targetLabelName = targetFolder + (isDismissed ? "/Đã bỏ qua" : "/Đã lên đơn");
    var processedLabel = getOrCreateLabel(targetLabelName);

    try {
      var msg = GmailApp.getMessageById(mId);
      if (msg) {
        var thread = msg.getThread();
        if (processedLabel) {
          thread.addLabel(processedLabel);
        }
        if (rootFlat) {
          try { thread.removeLabel(rootFlat); } catch(rfErr) {}
        }

        var threadLabels = thread.getLabels();
        for (var t = 0; t < threadLabels.length; t++) {
          var tName = threadLabels[t].getName().toLowerCase();
          if (tName === 'muahang' || tName === 'mua hang' || tName === 'nganhang' || tName === 'ngan hang' || tName === targetFolder.toLowerCase()) {
            try { thread.removeLabel(threadLabels[t]); } catch(remErr) {}
          }
        }

        if (!isDismissed) {
          msg.star();
        }
        // Đánh dấu đã đọc & lưu trữ khỏi Hộp thư đến (Inbox) để Gmail gốc luôn sạch
        try { thread.markRead(); } catch(mrErr) {}
        try { thread.moveToArchive(); } catch(arErr) {}
      }
      successIds.push(it.id);
    } catch (err) {
      console.error("Lỗi xử lý message " + mId + ":", err);
      successIds.push(it.id);
    }
  }

  if (successIds.length > 0) {
    UrlFetchApp.fetch(VERCEL_WEBHOOK_URL, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({
        action: "markGmailLabelsApplied",
        apiKey: VERCEL_API_KEY,
        ids: successIds,
        args: [{ apiKey: VERCEL_API_KEY, ids: successIds }]
      }),
      muteHttpExceptions: true
    });
  }

  return successIds.length;
}

function cleanupDuplicateFlatProcessedLabel() {
  try {
    var flatLabel = GmailApp.getUserLabelByName("Đã lên đơn");
    if (flatLabel) {
      var threads = flatLabel.getThreads();
      for (var i = 0; i < threads.length; i++) {
        try { threads[i].removeLabel(flatLabel); } catch(e1) {}
      }
      try { flatLabel.deleteLabel(); } catch(delErr) {}
    }
  } catch(e) {
    console.error("cleanupDuplicateFlatProcessedLabel error:", e);
  }
}

function extractCategoriesFromSheet(ss) {
  const categories = [];
  const catSheet = ss.getSheetByName("Categories") || ss.getSheetByName("DanhMuc");
  if (catSheet && catSheet.getLastRow() >= 2) {
    const data = catSheet.getRange(2, 1, catSheet.getLastRow() - 1, Math.max(catSheet.getLastColumn(), 10)).getValues();
    data.forEach(r => {
      if (r[0]) categories.push({ type: 'PARTNER', name: String(r[0]).trim() });
      const tpl = String(r[1] || '').replace(/\s+/g, ' ').trim();
      const mapHu = String(r[2] || '').replace(/\s+/g, ' ').trim();
      const mapSrc = String(r[3] || '').replace(/\s+/g, ' ').trim();
      if (tpl && !['Nội dung', 'Nội dung mẫu', 'Tên Mẫu', 'Mẫu Nội Dung Thu Chi'].includes(tpl)) {
        categories.push({
          type: 'TEMPLATE',
          name: tpl,
          content_template: tpl,
          auto_hu_name: mapHu,
          auto_wallet_name: mapSrc
        });
      }
      if (r[5]) categories.push({ type: 'WAREHOUSE', name: String(r[5]).trim() });
      if (r[6]) categories.push({ type: 'ACCOUNT', name: String(r[6]).trim() });
      if (r[7]) categories.push({ type: 'SHOP', name: String(r[7]).trim() });
    });
  }
  return categories;
}

function syncKianCategoriesToVercel() {
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) {}
  if (!ss) {
    try { ss = SpreadsheetApp.openById("1BqVjW1-C3VjLQK-wx2JvKgLAsSELd_j2wfWm73bpw04"); } catch (err) {}
  }
  if (!ss) return { success: false, message: "Không tìm thấy Spreadsheet của Kian" };

  const categories = extractCategoriesFromSheet(ss);
  const payload = {
    secret: "kian_migrate_2026",
    tenant: "kian",
    data: { categories: categories }
  };

  const response = UrlFetchApp.fetch("https://qlytaichinh.vercel.app/api/import", {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const resJson = JSON.parse(response.getContentText());
  Logger.log("Vercel Categories Import Result: " + JSON.stringify(resJson));
  try {
    SpreadsheetApp.getUi().alert("Kết quả đồng bộ Categories & Mẫu Thu Chi:\n" + JSON.stringify(resJson, null, 2));
  } catch (e) {}
  return resJson;
}

function syncKianDataToVercel() {
  let ss = null;
  try { ss = SpreadsheetApp.getActiveSpreadsheet(); } catch (e) {}
  if (!ss) {
    try { ss = SpreadsheetApp.openById("1BqVjW1-C3VjLQK-wx2JvKgLAsSELd_j2wfWm73bpw04"); } catch (err) {}
  }
  if (!ss) return { success: false, message: "Không tìm thấy Spreadsheet của Kian" };

  function toDateStr(val) {
    if (!val) return "";
    if (val instanceof Date) {
      if (isNaN(val.getTime())) return "";
      const y = val.getFullYear();
      const m = String(val.getMonth() + 1).padStart(2, '0');
      const d = String(val.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    return String(val).trim();
  }

  function fmtField(val) {
    if (val === null || val === undefined) return "";
    if (val instanceof Date) {
      if (isNaN(val.getTime())) return "";
      const day = String(val.getDate()).padStart(2, '0');
      const m = String(val.getMonth() + 1).padStart(2, '0');
      const y = val.getFullYear();
      return `${day}/${m}/${y}`;
    }
    return String(val).trim();
  }

  function fmtExp(val) {
    if (val === null || val === undefined) return "";
    if (val instanceof Date) {
      if (isNaN(val.getTime())) return "";
      const m = String(val.getMonth() + 1).padStart(2, '0');
      const y = String(val.getFullYear()).slice(-2);
      return m + "/" + y;
    }
    return String(val).trim();
  }

  function decryptField(val) {
    if (!val) return "";
    const s = String(val).trim();
    if (typeof decryptCardField === 'function') {
      try { return decryptCardField(s); } catch(e) { return s; }
    }
    return s;
  }

  // 1. Wallets
  const wallets = [];
  const wSheet = ss.getSheetByName("DANH_SACH_VI") || ss.getSheetByName("Wallets") || ss.getSheetByName("Ví") || ss.getSheetByName("ViThe");
  if (wSheet && wSheet.getLastRow() >= 2) {
    const lastCol = Math.max(wSheet.getLastColumn(), 25);
    const data = wSheet.getRange(2, 1, wSheet.getLastRow() - 1, lastCol).getValues();
    data.forEach((r, index) => {
      const rowNum = index + 2;
      const name = String(r[1] || '').trim();
      if (name) {
        const isCredit = String(r[2] || 'DEBIT').trim().toUpperCase() === 'CREDIT' || name.startsWith('C-');
        const limit = Number(r[3] || 0);
        const initBal = Number(r[6] || 0);
        const inc = Number(r[7] || 0);
        const dec = Number(r[8] || 0);
        const preorder = Number(r[9] || 0);
        const curBal = Number(r[10] || 0);

        let debt = 0;
        if (isCredit) {
          if (dec > 0 || inc > 0) debt = Math.max(0, dec - inc);
          else if (curBal < 0) debt = Math.abs(curBal);
          else if (initBal < 0) debt = Math.abs(initBal);
        }

        const finalBalance = isCredit
          ? (limit > 0 ? Math.max(0, limit - debt - preorder) : curBal)
          : (curBal !== 0 ? curBal : (initBal + inc - dec));

        let stmtFileH = "";
        let stmtPasteH = "";
        if (r.length >= 22 && r[21]) {
          const pV = (typeof parseWalletTemplateCell === 'function') ? parseWalletTemplateCell(r[21]) : null;
          if (pV && Array.isArray(pV.headers)) stmtFileH = pV.headers.join(', ');
          else if (typeof r[21] === 'string') stmtFileH = r[21];
        }
        if (r.length >= 23 && r[22]) {
          const pW = (typeof parseWalletTemplateCell === 'function') ? parseWalletTemplateCell(r[22]) : null;
          if (pW && Array.isArray(pW.headers)) stmtPasteH = pW.headers.join(', ');
          else if (typeof r[22] === 'string') stmtPasteH = r[22];
        }

        wallets.push({
          id: String(r[0] || ('w_' + Date.now() + '_' + index)),
          name: name,
          type: isCredit ? 'CREDIT' : 'DEBIT',
          credit_limit: isCredit ? limit : 0,
          current_balance: finalBalance,
          debt: debt,
          preorder: preorder,
          initial_balance: initBal,
          total_increase: inc,
          total_decrease: dec,
          status: String(r[13] || 'ACTIVE'),
          closing_date: fmtField(r[4]),
          due_date: fmtField(r[5]),
          settle_source: String(r[11] || '').trim(),
          card_number: decryptField(fmtField(r[14])),
          card_exp: decryptField(fmtExp(r[15])),
          card_cvv: decryptField(fmtField(r[16])),
          stmt_file_headers: stmtFileH,
          stmt_paste_headers: stmtPasteH
        });
      }

      const vCardName = decryptField(fmtField(r[17]));
      const vCardNum  = decryptField(fmtField(r[18]));
      const vCardExp  = decryptField(fmtExp(r[19]));
      const vCardCvv  = decryptField(fmtField(r[20]));

      if (vCardName || vCardNum || vCardExp || vCardCvv) {
        wallets.push({
          id: "VC_" + rowNum,
          name: vCardName || ("Thẻ Ảo R" + rowNum),
          type: "VIRTUAL",
          credit_limit: 0,
          current_balance: 0,
          debt: 0,
          preorder: 0,
          initial_balance: 0,
          total_increase: 0,
          total_decrease: 0,
          status: "ACTIVE",
          closing_date: "",
          due_date: "",
          settle_source: "",
          card_number: vCardNum || "",
          card_exp: vCardExp || "",
          card_cvv: vCardCvv || "",
          stmt_file_headers: "",
          stmt_paste_headers: ""
        });
      }
    });
  }

  // 2. Family
  const family = [];
  const fSheet = ss.getSheetByName("Family");
  if (fSheet && fSheet.getLastRow() >= 2) {
    const data = fSheet.getRange(2, 1, fSheet.getLastRow() - 1, Math.max(fSheet.getLastColumn(), 10)).getValues();
    data.forEach(r => {
      if (r[0]) {
        family.push({
          id: String(r[0]),
          date: toDateStr(r[1]),
          type: String(r[2] || ''),
          hu: String(r[3] || ''),
          content: String(r[4] || ''),
          amount: Number(r[5] || 0),
          wallet_name: String(r[6] || ''),
          is_fixed: r[7] === "Có" || r[7] === true,
          note: String(r[8] || ''),
          status: String(r[9] || 'ACTIVE')
        });
      }
    });
  }

  // 3. Orders (Purchase)
  const orders = [];
  const pSheet = ss.getSheetByName("Purchase");
  if (pSheet && pSheet.getLastRow() >= 2) {
    const data = pSheet.getRange(2, 1, pSheet.getLastRow() - 1, Math.max(pSheet.getLastColumn(), 19)).getValues();
    data.forEach(r => {
      if (r[0] || r[4]) {
        const qty = Number(r[5] || 0);
        const price = Number(r[6] || 0);
        const total = Number(r[7] || 0) || (qty * price);
        orders.push({
          id: String(r[0]),
          date: toDateStr(r[1]),
          shop: String(r[2] || ''),
          warehouse: String(r[3] || ''),
          product_name: String(r[4] || ''),
          quantity: qty,
          unit_price: price,
          total_amount: total,
          inventory_remaining: Number(r[11] || 0),
          wallet_name: String(r[8] || ''),
          status: String(r[9] || ''),
          note: String(r[10] || ''),
          account: String(r[13] || ''),
          order_status: String(r[17] || 'HOAN_TAT'),
          is_deleted: r[18] === true || String(r[18]).trim().toUpperCase() === 'TRUE'
        });
      }
    });
  }

  // 4. Debts
  const debts = [];
  const dSheet = ss.getSheetByName("Debt") || ss.getSheetByName("Debts");
  if (dSheet && dSheet.getLastRow() >= 2) {
    const data = dSheet.getRange(2, 1, dSheet.getLastRow() - 1, Math.max(dSheet.getLastColumn(), 11)).getValues();
    data.forEach(r => {
      if (r[0] || r[2]) {
        debts.push({
          id: String(r[0] || ('d_' + Date.now())),
          date: toDateStr(r[1]),
          name: String(r[2] || ''),
          type: String(r[3] || ''),
          content: String(r[4] || ''),
          amount: Number(r[5] || 0),
          wallet_name: String(r[6] || ''),
          remaining_debt: Number(r[9] || 0),
          status: String(r[10] || 'ACTIVE'),
          note: String(r[8] || '')
        });
      }
    });
  }

  // 5. Categories
  const categories = extractCategoriesFromSheet(ss);

  // 6. Sales
  const sales = [];
  const sSheet = ss.getSheetByName("Sales") || ss.getSheetByName("BanHang");
  if (sSheet && sSheet.getLastRow() >= 2) {
    const data = sSheet.getRange(2, 1, sSheet.getLastRow() - 1, Math.max(sSheet.getLastColumn(), 15)).getValues();
    data.forEach(r => {
      if (r[0] || r[2]) {
        const qty = Number(r[4] || 0);
        const price = Number(r[5] || 0);
        const total = Number(r[6] || 0) || (qty * price);
        sales.push({
          id: String(r[0] || ('s_' + Date.now())),
          date: toDateStr(r[1]),
          product_name: String(r[2] || ''),
          warehouse: String(r[3] || ''),
          quantity: qty,
          unit_price: price,
          total_amount: total,
          wallet_name: String(r[8] || ''),
          status: String(r[9] || 'HOAN_TAT'),
          note: String(r[10] || ''),
          cogs: Number(r[11] || 0),
          order_status: String(r[13] || 'HOAN_TAT'),
          is_deleted: r[14] === true || String(r[14]).trim().toUpperCase() === 'TRUE'
        });
      }
    });
  }

  // 7. Split Families (Tab 7)
  const split_families = [];
  const sfSheet = ss.getSheetByName("SplitFamilies");
  if (sfSheet && sfSheet.getLastRow() >= 2) {
    const data = sfSheet.getRange(2, 1, sfSheet.getLastRow() - 1, Math.max(sfSheet.getLastColumn(), 8)).getValues();
    data.forEach((r, idx) => {
      const famId = String(r[0] || '').trim();
      const famName = String(r[1] || '').trim();
      const memId = String(r[2] || ('MEB-' + idx)).trim();
      const memName = String(r[3] || '').trim();
      if (!famId && !famName && !memName) return;
      split_families.push({
        id: (famId || 'FAM') + '_' + memId,
        family_id: famId,
        family_name: famName,
        member_id: memId,
        member_name: memName,
        member_type: String(r[4] || 'ADULT').toUpperCase(),
        weight: Number(r[5]) || 1.0,
        is_me: r[6] === true || String(r[6]).toLowerCase() === 'true',
        is_rep: r[7] === true || String(r[7]).toLowerCase() === 'true',
        sort_order: idx
      });
    });
  }

  // 8. Split Groups (Tab 7)
  const split_groups = [];
  const sgSheet = ss.getSheetByName("SplitGroups");
  if (sgSheet && sgSheet.getLastRow() >= 2) {
    const data = sgSheet.getRange(2, 1, sgSheet.getLastRow() - 1, Math.max(sgSheet.getLastColumn(), 15)).getValues();
    const grpMap = {};
    data.forEach(r => {
      const id = String(r[0] || '').trim();
      if (!id) return;
      const col6Str = String(r[6] || '').trim();
      if (col6Str.startsWith('[') || col6Str.startsWith('{')) {
        let mems = [];
        try { mems = JSON.parse(col6Str); } catch(e) {}
        if (!grpMap[id]) {
          grpMap[id] = {
            id: id,
            name: String(r[1] || id).trim(),
            currency: String(r[2] || 'JPY').trim(),
            created_at: toDateStr(r[3]),
            note: String(r[4] || '').trim(),
            status: String(r[5] || 'OPEN').trim().toUpperCase(),
            category: String(r[7] || 'TRIP').trim().toUpperCase(),
            members: mems
          };
        }
        return;
      }
      if (!grpMap[id]) {
        grpMap[id] = {
          id: id,
          name: String(r[2] || id).trim(),
          category: String(r[1] || 'TRIP').trim().toUpperCase(),
          currency: String(r[3] || 'JPY').trim(),
          status: String(r[4] || 'OPEN').trim().toUpperCase(),
          created_at: toDateStr(r[5]),
          note: '',
          members: []
        };
      }
      const memName = String(r[8] || '').trim();
      if (memName) {
        grpMap[id].members.push({
          id: String(r[7] || r[6] || ('m_' + grpMap[id].members.length)).trim(),
          groupMemberId: String(r[6] || '').trim(),
          name: memName,
          familyId: String(r[9] || '').trim(),
          family: String(r[10] || '').trim(),
          type: String(r[11] || 'ADULT').toUpperCase(),
          weight: Number(r[12]) || 1.0,
          sortOrder: Number(r[13]) || 99,
          status: String(r[14] || 'ACTIVE').toUpperCase()
        });
      }
    });
    Object.values(grpMap).forEach(g => split_groups.push(g));
  }

  // 9. Split Expenses (Tab 7)
  const split_expenses = [];
  const seSheet = ss.getSheetByName("SplitExpenses");
  if (seSheet && seSheet.getLastRow() >= 2) {
    const data = seSheet.getRange(2, 1, seSheet.getLastRow() - 1, Math.max(seSheet.getLastColumn(), 16)).getValues();
    const expMap = {};
    data.forEach(r => {
      const id = String(r[0] || '').trim();
      const gId = String(r[1] || '').trim();
      if (!id) return;
      const col8Str = String(r[8] || '').trim();
      if (col8Str.startsWith('[') || col8Str.startsWith('{')) {
        let parts = [];
        try { parts = JSON.parse(col8Str); } catch(e) {}
        let stls = [];
        try { if (r[9]) stls = JSON.parse(r[9]); } catch(e) {}
        if (!expMap[id]) {
          expMap[id] = {
            id: id,
            group_id: gId,
            date: toDateStr(r[2]),
            description: String(r[3] || '').trim(),
            amount: Number(r[4]) || 0,
            payer_id: String(r[5] || '').trim(),
            wallet_name: String(r[6] || '').trim(),
            split_type: String(r[7] || 'WEIGHT').trim().toUpperCase(),
            round_unit: 1,
            status: 'ACTIVE',
            participants: parts,
            settlements: stls
          };
        }
        return;
      }
      if (!expMap[id]) {
        expMap[id] = {
          id: id,
          group_id: gId,
          date: toDateStr(r[2]),
          description: String(r[3] || '').trim(),
          amount: Number(r[4]) || 0,
          payer_id: String(r[5] || '').trim(),
          payer_name: String(r[6] || '').trim(),
          wallet_name: String(r[7] || '').trim(),
          split_type: String(r[8] || 'WEIGHT').trim().toUpperCase(),
          round_unit: Number(r[9]) || 1,
          status: String(r[15] || 'ACTIVE').trim().toUpperCase(),
          participants: [],
          settlements: []
        };
      }
      const splitMemberName = String(r[11] || '').trim();
      if (splitMemberName) {
        expMap[id].participants.push({
          memberId: String(r[10] || '').trim(),
          memberName: splitMemberName,
          inputValue: Number(r[12]) || 0,
          calculatedAmount: Number(r[13]) || 0,
          note: String(r[14] || '').trim()
        });
      }
    });
    Object.values(expMap).forEach(e => split_expenses.push(e));
  }

  // 10. Supplies (Tab 8)
  const supplies = [];
  const supSheet = ss.getSheetByName("Supplies") || ss.getSheetByName("HoaMyPham") || ss.getSheetByName("DoDung");
  if (supSheet && supSheet.getLastRow() >= 2) {
    const data = supSheet.getRange(2, 1, supSheet.getLastRow() - 1, Math.max(supSheet.getLastColumn(), 4)).getValues();
    data.forEach((r, idx) => {
      const name = String(r[0] || '').trim();
      if (!name || name === "Tên món") return;
      supplies.push({
        name: name,
        category: String(r[1] || 'Khác').trim() || 'Khác',
        current_qty: Number(r[2]) || 0,
        min_qty: Number(r[3]) || 0,
        sort_order: idx + 1
      });
    });
  }

  // 11. Wallet Ledger
  const ledger = [];
  const lSheet = ss.getSheetByName("WalletLedger");
  if (lSheet && lSheet.getLastRow() >= 2) {
    const data = lSheet.getRange(2, 1, lSheet.getLastRow() - 1, Math.max(lSheet.getLastColumn(), 16)).getValues();
    data.forEach((r, idx) => {
      const id = String(r[0] || ('LEDG_' + (idx + 2))).trim();
      const wName = String(r[2] || '').trim();
      if (!wName) return;
      ledger.push({
        id: id,
        wallet_id: String(r[1] || '').trim(),
        wallet_name: wName,
        transaction_date: toDateStr(r[3]),
        amount: Number(r[4]) || 0,
        direction: String(r[5] || '').trim(),
        effect_type: String(r[6] || '').trim(),
        source_module: String(r[7] || '').trim(),
        order_id: String(r[8] || '').trim(),
        event_type: String(r[9] || '').trim(),
        idempotency_key: String(r[10] || '').trim(),
        status: String(r[11] || 'POSTED').trim(),
        note: String(r[12] || '').trim(),
        statement_date: toDateStr(r[14]),
        checkpoint_ref: String(r[15] || '').trim()
      });
    });
  }

  // 12. Wallet Checkpoints
  const checkpoints = [];
  const cpSheet = ss.getSheetByName("WalletCheckpoints") || ss.getSheetByName("ChotSo");
  if (cpSheet && cpSheet.getLastRow() >= 2) {
    const data = cpSheet.getRange(2, 1, cpSheet.getLastRow() - 1, Math.max(cpSheet.getLastColumn(), 6)).getValues();
    data.forEach(r => {
      const wName = String(r[2] || r[1] || '').trim();
      if (!wName) return;
      checkpoints.push({
        wallet_name: wName,
        checkpoint_date: toDateStr(r[3]),
        checkpoint_balance: Number(r[4]) || 0
      });
    });
  }

  // 13. Bank Reconciliations
  const reconciliations = [];
  const recSheet = ss.getSheetByName("BankReconciliations");
  if (recSheet && recSheet.getLastRow() >= 2) {
    const data = recSheet.getRange(2, 1, recSheet.getLastRow() - 1, Math.max(recSheet.getLastColumn(), 13)).getValues();
    data.forEach(r => {
      const bId = String(r[0] || '').trim();
      if (!bId) return;
      reconciliations.push({
        batch_id: bId,
        wallet_name: String(r[1] || '').trim(),
        reconciled_at: toDateStr(r[2]),
        reconciled_by: String(r[3] || 'User').trim(),
        bank_signature: String(r[4] || '').trim(),
        app_tx_id: String(r[5] || '').trim(),
        match_type: String(r[6] || 'EXACT').trim(),
        status: String(r[7] || 'MATCHED').trim(),
        bank_date: toDateStr(r[8]),
        bank_amount: Number(r[9]) || 0,
        app_date: toDateStr(r[10]),
        app_amount: Number(r[11]) || 0,
        notes: String(r[12] || '').trim()
      });
    });
  }

  // 14. Stock Transfers
  const stock_transfers = [];
  const ckSheet = ss.getSheetByName("STOCK_TRANSFER") || ss.getSheetByName("ChuyenKho");
  if (ckSheet && ckSheet.getLastRow() >= 2) {
    const data = ckSheet.getRange(2, 1, ckSheet.getLastRow() - 1, Math.max(ckSheet.getLastColumn(), 9)).getValues();
    data.forEach(r => {
      const id = String(r[0] || '').trim();
      if (!id) return;
      stock_transfers.push({
        id: id,
        transfer_date: toDateStr(r[1]),
        order_id: String(r[2] || '').trim(),
        product_name: String(r[3] || '').trim(),
        from_warehouse: String(r[4] || '').trim(),
        to_warehouse: String(r[5] || '').trim(),
        quantity: Number(r[6]) || 1,
        created_by: String(r[7] || 'Admin').trim(),
        note: String(r[8] || '').trim()
      });
    });
  }

  // 15. Jars
  const jars = [];
  const jarSheet = ss.getSheetByName("JAR") || ss.getSheetByName("Jar") || ss.getSheetByName("jar");
  if (jarSheet && jarSheet.getLastRow() >= 2) {
    const lastCol = jarSheet.getLastColumn();
    const lastRow = jarSheet.getLastRow();
    const allData = jarSheet.getRange(1, 1, lastRow, lastCol).getValues();
    const headers = allData[1] || allData[0] || [];
    for (let c = 1; c < headers.length; c++) {
      const mVal = parseInt(headers[c], 10);
      if (mVal >= 1 && mVal <= 12) {
        let investAmt = 60000;
        let pctThietyeu = 55, pctTietkiem = 10, pctGiaoduc = 10, pctGiaitri = 10, pctChodi = 5;
        for (let r = 0; r < allData.length; r++) {
          const label = String(allData[r][0] || '').toLowerCase();
          const cell = allData[r][c];
          let val = Number(cell);
          if (!isNaN(val) && val > 0) {
            if (val <= 1) val = Math.round(val * 100);
            if (label.includes('thiết yếu')) pctThietyeu = val;
            else if (label.includes('tiết kiệm')) pctTietkiem = val;
            else if (label.includes('giáo dục')) pctGiaoduc = val;
            else if (label.includes('giải trí')) pctGiaitri = val;
            else if (label.includes('cho đi')) pctChodi = val;
            else if (label.includes('đầu tư')) investAmt = Number(cell) || 60000;
          }
        }
        jars.push({
          month: mVal,
          year: new Date().getFullYear(),
          invest_amount: investAmt,
          pct_thietyeu: pctThietyeu,
          pct_tietkiem: pctTietkiem,
          pct_giaoduc: pctGiaoduc,
          pct_giaitri: pctGiaitri,
          pct_chodi: pctChodi
        });
      }
    }
  }

  const payload = {
    secret: "kian_migrate_2026",
    tenant: "kian",
    data: {
      wallets: wallets,
      family: family,
      orders: orders,
      debts: debts,
      categories: categories,
      sales: sales,
      split_families: split_families,
      split_groups: split_groups,
      split_expenses: split_expenses,
      supplies: supplies,
      ledger: ledger,
      checkpoints: checkpoints,
      reconciliations: reconciliations,
      stock_transfers: stock_transfers,
      jars: jars
    }
  };

  const response = UrlFetchApp.fetch("https://qlytaichinh.vercel.app/api/import", {
    method: "post",
    contentType: "application/json",
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });

  const resJson = JSON.parse(response.getContentText());
  Logger.log("Vercel Import Result: " + JSON.stringify(resJson));
  try {
    SpreadsheetApp.getUi().alert("Kết quả đẩy dữ liệu sang Vercel:\n" + JSON.stringify(resJson, null, 2));
  } catch(e) {}
  return resJson;
}

// ============================================================
// BACKUP DỮ LIỆU KHẨN CẤP TỪ VERCEL/NEON VỀ GOOGLE SHEET (3 NGÀY / 1 LẦN)
// Ghi vào các tab tiền tố "BK_" để KHÔNG ghi đè dữ liệu gốc khác trên Sheet.
// ============================================================
var BACKUP_INTERVAL_DAYS = 3;
var BACKUP_HOUR_JST = 8; // 08:00 sáng JST (sau giờ ngủ đêm)
var STIEN_BACKUP_SPREADSHEET_ID = ''; // Tùy chọn: dán ID hoặc link Google Sheet riêng của STien (hoặc dùng menu "Cấu Hình File Sheet Backup STien")

function extractSpreadsheetId(rawInput) {
  var s = String(rawInput || '').trim();
  if (!s) return '';
  var m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (m && m[1]) return m[1];
  return s;
}

function getStienBackupSpreadsheet(createIfMissing) {
  var props = PropertiesService.getScriptProperties();
  var configuredId = extractSpreadsheetId(STIEN_BACKUP_SPREADSHEET_ID || props.getProperty('STIEN_BACKUP_SPREADSHEET_ID') || '');
  if (configuredId) {
    try {
      return SpreadsheetApp.openById(configuredId);
    } catch (err) {
      throw new Error('Không mở được file Google Sheet backup STien (ID: ' + configuredId + '). Kiểm tra quyền truy cập hoặc cấu hình lại ID.');
    }
  }
  if (!createIfMissing) return null;
  var newSs = SpreadsheetApp.create('BACKUP_DB_STIEN');
  props.setProperty('STIEN_BACKUP_SPREADSHEET_ID', newSs.getId());
  console.log('🆕 Đã tự tạo file Google Sheet backup riêng cho STien: ' + newSs.getUrl());
  return newSs;
}

function configureStienBackupSpreadsheet() {
  var ui = SpreadsheetApp.getUi();
  var props = PropertiesService.getScriptProperties();
  var currentId = extractSpreadsheetId(STIEN_BACKUP_SPREADSHEET_ID || props.getProperty('STIEN_BACKUP_SPREADSHEET_ID') || '');
  var promptMsg =
    'Dán link hoặc ID của file Google Sheet RIÊNG để lưu backup database STien.\n' +
    '• Để trống rồi bấm OK để xóa cấu hình (lần backup tới sẽ tự tạo file "BACKUP_DB_STIEN" mới).\n' +
    (currentId ? ('\nID hiện tại: ' + currentId) : '\nHiện chưa cấu hình (sẽ tự tạo file mới khi chạy backup STien).');
  var resp = ui.prompt('Cấu Hình File Sheet Backup STien', promptMsg, ui.ButtonSet.OK_CANCEL);
  if (resp.getSelectedButton() !== ui.Button.OK) return;

  var rawVal = String(resp.getResponseText() || '').trim();
  if (!rawVal) {
    props.deleteProperty('STIEN_BACKUP_SPREADSHEET_ID');
    ui.alert('Đã Xóa Cấu Hình', 'Lần backup STien tiếp theo sẽ tự tạo một file Google Sheet riêng mới tên "BACKUP_DB_STIEN".', ui.ButtonSet.OK);
    return;
  }

  var parsedId = extractSpreadsheetId(rawVal);
  try {
    var targetSs = SpreadsheetApp.openById(parsedId);
    if (targetSs.getId() === SpreadsheetApp.getActiveSpreadsheet().getId()) {
      ui.alert('Không Hợp Lệ', '⚠️ Bạn đang dán ID của chính file Kian hiện tại. Vui lòng chọn một file Google Sheet khác để tách riêng 2 file!', ui.ButtonSet.OK);
      return;
    }
    props.setProperty('STIEN_BACKUP_SPREADSHEET_ID', parsedId);
    ui.alert(
      'Đã Lưu Cấu Hình',
      '✅ Đã kết nối file backup STien:\n' + targetSs.getName() + '\n' + targetSs.getUrl(),
      ui.ButtonSet.OK
    );
  } catch (err) {
    ui.alert('Lỗi Kết Nối', '❌ Không mở được file Sheet này: ' + (err && err.message ? err.message : err), ui.ButtonSet.OK);
  }
}

function enableAutomatic3DayBackup() {
  var ui = SpreadsheetApp.getUi();
  try {
    disableAutomaticBackup(true);
    ScriptApp.newTrigger('runScheduledBackupIfDue')
      .timeBased()
      .everyDays(1)
      .atHour(BACKUP_HOUR_JST)
      .create();
    ui.alert(
      'Đã Bật Tự Động Backup',
      '✅ Hệ thống sẽ tự kiểm tra lúc ' + BACKUP_HOUR_JST + ':00 JST hàng ngày và tự động kéo backup về các tab "BK_*" mỗi ' + BACKUP_INTERVAL_DAYS + ' ngày/1 lần.\n\n' +
      '• Chỉ tốn khoảng 10 lượt gọi/tháng (gần như không ảnh hưởng hạn mức Neon).\n' +
      '• Xem lịch sử & số dòng tại tab "BK_INFO".',
      ui.ButtonSet.OK
    );
  } catch (err) {
    ui.alert('Lỗi Kích Hoạt Backup', err.message, ui.ButtonSet.OK);
  }
}

function disableAutomaticBackup(silent) {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'runScheduledBackupIfDue') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  if (!silent) {
    SpreadsheetApp.getUi().alert('Thông Báo', '⏹ Đã tắt tự động backup 3 ngày/1 lần.', SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

function runScheduledBackupIfDue() {
  var props = PropertiesService.getScriptProperties();
  var lastMs = parseInt(props.getProperty('LAST_VERCEL_BACKUP_MS') || '0', 10);
  var intervalMs = BACKUP_INTERVAL_DAYS * 24 * 3600 * 1000;
  var nowMs = Date.now();
  // Trừ 2 giờ biên độ để không bị lệch do Apps Script chạy sớm/trễ vài phút
  if (lastMs > 0 && (nowMs - lastMs) < (intervalMs - 2 * 3600 * 1000)) {
    console.log('ℹ️ Chưa tới hạn backup 3 ngày (lần gần nhất: ' + new Date(lastMs).toISOString() + ').');
    return { skipped: true };
  }
  var kianRes = backupVercelDatabaseToSheets(true, 'KIAN_DATABASE_URL');
  var stienRes = null;
  try {
    stienRes = backupVercelDatabaseToSheets(true, 'STIEN_DATABASE_URL');
  } catch (err) {
    console.warn('⚠️ Backup tự động STien lỗi:', err && err.message ? err.message : err);
  }
  return { kian: kianRes, stien: stienRes };
}

function manualBackupFromVercelToSheet() {
  var res = backupVercelDatabaseToSheets(false, 'KIAN_DATABASE_URL');
  var ui = SpreadsheetApp.getUi();
  if (res && res.success) {
    ui.alert(
      'Backup Thành Công',
      '✅ Đã backup toàn bộ dữ liệu Kian từ Vercel/Neon về Google Sheet!\n\n' +
      '• Thời điểm: ' + res.timestamp + '\n' +
      '• Số bảng: ' + res.sheetCount + ' tab (tiền tố "BK_")\n' +
      '• Tổng số dòng: ' + res.totalRows + ' dòng\n' +
      '• Chi tiết xem ở tab "BK_INFO".',
      ui.ButtonSet.OK
    );
  } else {
    ui.alert('Backup Chưa Thành Công', '⚠️ ' + ((res && res.message) || 'Không thể kết nối Vercel/Neon.'), ui.ButtonSet.OK);
  }
}

function manualBackupStienFromVercelToSheet() {
  var ui = SpreadsheetApp.getUi();
  var res = backupVercelDatabaseToSheets(false, 'STIEN_DATABASE_URL');
  if (res && res.success) {
    ui.alert(
      'Backup STien Thành Công',
      '✅ Đã backup toàn bộ dữ liệu STien vào file Google Sheet RIÊNG!\n\n' +
      '• File: ' + (res.spreadsheetName || 'BACKUP_DB_STIEN') + '\n' +
      '• Link: ' + (res.spreadsheetUrl || '') + '\n' +
      '• Thời điểm: ' + res.timestamp + '\n' +
      '• Số bảng: ' + res.sheetCount + ' tab (tiền tố "' + (res.tabPrefix || 'BK_') + '")\n' +
      '• Tổng số dòng: ' + res.totalRows + ' dòng\n' +
      '• Chi tiết xem ở tab "' + (res.infoTabName || 'BK_INFO') + '".',
      ui.ButtonSet.OK
    );
  } else {
    ui.alert('Backup STien Chưa Thành Công', '⚠️ ' + ((res && res.message) || 'Không thể kết nối database STien trên Vercel/Neon.'), ui.ButtonSet.OK);
  }
}

function backupVercelDatabaseToSheets(silent, targetDb) {
  var isStien = String(targetDb || '').toLowerCase().indexOf('stien') !== -1;
  var resolvedTargetDb = isStien ? 'STIEN_DATABASE_URL' : 'KIAN_DATABASE_URL';
  var labelTitle = isStien ? 'STIEN' : 'KIAN';
  var activeSs = SpreadsheetApp.getActiveSpreadsheet();
  var ss = activeSs;
  var createdFreshStienSs = false;
  var defaultSheetsBefore = [];

  if (isStien) {
    var existedId = extractSpreadsheetId(STIEN_BACKUP_SPREADSHEET_ID || PropertiesService.getScriptProperties().getProperty('STIEN_BACKUP_SPREADSHEET_ID') || '');
    try {
      ss = getStienBackupSpreadsheet(true);
      if (!existedId) {
        createdFreshStienSs = true;
        defaultSheetsBefore = ss.getSheets();
      }
    } catch (ssErr) {
      var ssMsg = ssErr && ssErr.message ? ssErr.message : String(ssErr);
      if (!silent) console.error('Backup STIEN spreadsheet error:', ssMsg);
      return { success: false, message: ssMsg };
    }
  }

  var sameAsActive = isStien && (ss.getId() === activeSs.getId());
  var tabPrefix = sameAsActive ? 'BK_STIEN_' : 'BK_';
  var infoTabName = sameAsActive ? 'BK_STIEN_INFO' : 'BK_INFO';
  var nowJstStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss') + ' JST';
  var resp = UrlFetchApp.fetch(VERCEL_WEBHOOK_URL, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      action: 'exportFullDatabase',
      apiKey: VERCEL_API_KEY,
      targetDb: resolvedTargetDb,
      args: [{ apiKey: VERCEL_API_KEY, targetDb: resolvedTargetDb }]
    }),
    muteHttpExceptions: true
  });

  var httpCode = resp.getResponseCode();
  var respText = resp.getContentText();
  if (detectAndPauseOnQuotaExceeded(httpCode, respText)) {
    return { success: false, message: 'Neon đang hết hạn mức (HTTP ' + httpCode + '). Đã ghi nhận và tạm dừng tự động.' };
  }

  var resJson = null;
  try { resJson = JSON.parse(respText); } catch (e) {}
  if (!resJson || !resJson.success || !resJson.sheets) {
    var errMsg = (resJson && resJson.message) ? resJson.message : ('HTTP ' + httpCode + ' - dữ liệu trả về không hợp lệ.');
    if (!silent) console.error('Backup ' + labelTitle + ' failed:', errMsg);
    return { success: false, message: errMsg };
  }

  var sheetNames = Object.keys(resJson.sheets);
  var summaryRows = [['Tên bảng (Sheet)', 'Số dòng', 'Cập nhật lúc']];
  var writtenSheets = 0;
  var totalRows = 0;

  for (var i = 0; i < sheetNames.length; i++) {
    var rawName = sheetNames[i];
    var rows = resJson.sheets[rawName];
    if (!Array.isArray(rows) || rows.length === 0) continue;

    var tabName = (tabPrefix + rawName).slice(0, 99);
    var sh = ss.getSheetByName(tabName) || ss.insertSheet(tabName);
    sh.clearContents();

    var headers = Object.keys(rows[0]);
    var matrix = [headers];
    for (var r = 0; r < rows.length; r++) {
      var obj = rows[r];
      var line = new Array(headers.length);
      for (var c = 0; c < headers.length; c++) {
        var val = obj[headers[c]];
        if (val === null || val === undefined) line[c] = '';
        else if (typeof val === 'object') line[c] = JSON.stringify(val);
        else line[c] = val;
      }
      matrix.push(line);
    }

    sh.getRange(1, 1, matrix.length, headers.length).setValues(matrix);
    sh.setFrozenRows(1);
    summaryRows.push([tabName, rows.length, nowJstStr]);
    writtenSheets++;
    totalRows += rows.length;
  }

  var infoSh = ss.getSheetByName(infoTabName) || ss.insertSheet(infoTabName);
  infoSh.clearContents();
  var infoHeader = [
    ['BACKUP KHẨN CẤP TỪ VERCEL / NEON (' + labelTitle + ')', ''],
    ['Database', resolvedTargetDb],
    ['File Sheet', ss.getName()],
    ['Lần backup gần nhất', nowJstStr],
    ['Số bảng đã lưu', writtenSheets],
    ['Tổng số dòng dữ liệu', totalRows],
    ['Chu kỳ tự động', 'Mỗi ' + BACKUP_INTERVAL_DAYS + ' ngày / 1 lần (' + BACKUP_HOUR_JST + ':00 JST)'],
    ['', '']
  ];
  infoSh.getRange(1, 1, infoHeader.length, 2).setValues(infoHeader);
  infoSh.getRange(infoHeader.length + 1, 1, summaryRows.length, 3).setValues(summaryRows);

  if (createdFreshStienSs && defaultSheetsBefore.length > 0) {
    for (var d = 0; d < defaultSheetsBefore.length; d++) {
      try {
        if (ss.getSheets().length > 1) ss.deleteSheet(defaultSheetsBefore[d]);
      } catch (delErr) {}
    }
  }

  PropertiesService.getScriptProperties().setProperty(isStien ? 'LAST_VERCEL_BACKUP_STIEN_MS' : 'LAST_VERCEL_BACKUP_MS', String(Date.now()));
  console.log('✅ Backup ' + labelTitle + ' hoàn tất (' + ss.getUrl() + '): ' + writtenSheets + ' bảng, ' + totalRows + ' dòng (' + nowJstStr + ')');
  return {
    success: true,
    tenant: labelTitle.toLowerCase(),
    spreadsheetId: ss.getId(),
    spreadsheetName: ss.getName(),
    spreadsheetUrl: ss.getUrl(),
    tabPrefix: tabPrefix,
    infoTabName: infoTabName,
    timestamp: nowJstStr,
    sheetCount: writtenSheets,
    totalRows: totalRows
  };
}

