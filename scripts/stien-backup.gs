/**
 * ============================================================
 * BACKUP DỮ LIỆU DATABASE STIEN TỪ VERCEL / NEON VỀ GOOGLE SHEET RIÊNG
 * Dán file này vào: File Google Sheet của STien → Tiện ích mở rộng → Apps Script
 * Hoạt động độc lập hoàn toàn với file Sheet / Gmail của Kian.
 * ============================================================
 */

var VERCEL_WEBHOOK_URL = 'https://qlytaichinh.vercel.app/api/gas';
var VERCEL_API_KEY = 'KIAN_FIN_2026';
var TARGET_DB = 'STIEN_DATABASE_URL';

var BACKUP_INTERVAL_DAYS = 3;
var BACKUP_HOUR_JST = 8; // 08:00 sáng JST

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('🚀 Backup STien')
      .addItem('💾 Backup Dữ Liệu Ngay', 'manualBackupStienToSheet')
      .addItem('🕒 Bật Tự Động Backup (3 ngày/lần · 08:00 JST)', 'enableStienAutoBackup')
      .addItem('⏹ Tắt Tự Động Backup', 'disableStienAutoBackup')
      .addToUi();
  } catch (err) {}
}

function enableStienAutoBackup() {
  var ui = SpreadsheetApp.getUi();
  try {
    disableStienAutoBackup(true);
    ScriptApp.newTrigger('runScheduledStienBackupIfDue')
      .timeBased()
      .everyDays(1)
      .atHour(BACKUP_HOUR_JST)
      .create();
    ui.alert(
      'Đã Bật Tự Động Backup (STien)',
      '✅ Hệ thống sẽ tự kiểm tra lúc ' + BACKUP_HOUR_JST + ':00 JST hàng ngày và kéo backup database STien về các tab "BK_*" mỗi ' + BACKUP_INTERVAL_DAYS + ' ngày/1 lần.\n\n' +
      '• Xem lịch sử & số dòng tại tab "BK_INFO".\n' +
      '• Hoạt động độc lập trên chính file Google Sheet này.',
      ui.ButtonSet.OK
    );
  } catch (err) {
    ui.alert('Lỗi Kích Hoạt Backup', err && err.message ? err.message : String(err), ui.ButtonSet.OK);
  }
}

function disableStienAutoBackup(silent) {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'runScheduledStienBackupIfDue') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  if (!silent) {
    SpreadsheetApp.getUi().alert('Thông Báo', '⏹ Đã tắt tự động backup 3 ngày/1 lần (STien).', SpreadsheetApp.getUi().ButtonSet.OK);
  }
}

function runScheduledStienBackupIfDue() {
  var props = PropertiesService.getScriptProperties();
  var lastMs = parseInt(props.getProperty('LAST_STIEN_BACKUP_MS') || '0', 10);
  var intervalMs = BACKUP_INTERVAL_DAYS * 24 * 3600 * 1000;
  var nowMs = Date.now();
  // Trừ 2 giờ biên độ tránh lệch giờ chạy trigger của Apps Script
  if (lastMs > 0 && (nowMs - lastMs) < (intervalMs - 2 * 3600 * 1000)) {
    console.log('ℹ️ Chưa tới hạn backup 3 ngày STien (lần gần nhất: ' + new Date(lastMs).toISOString() + ').');
    return { skipped: true };
  }
  return backupStienDatabaseToActiveSheet(true);
}

function manualBackupStienToSheet() {
  var res = backupStienDatabaseToActiveSheet(false);
  var ui = SpreadsheetApp.getUi();
  if (res && res.success) {
    ui.alert(
      'Backup STien Thành Công',
      '✅ Đã backup toàn bộ dữ liệu STien từ Vercel/Neon về file Google Sheet này!\n\n' +
      '• Thời điểm: ' + res.timestamp + '\n' +
      '• Số bảng: ' + res.sheetCount + ' tab (tiền tố "BK_")\n' +
      '• Tổng số dòng: ' + res.totalRows + ' dòng\n' +
      '• Chi tiết xem ở tab "BK_INFO".',
      ui.ButtonSet.OK
    );
  } else {
    ui.alert(
      'Backup STien Chưa Thành Công',
      '⚠️ ' + ((res && res.message) || 'Không thể kết nối database STien trên Vercel/Neon.'),
      ui.ButtonSet.OK
    );
  }
}

function isNeonQuotaError(httpCode, respText) {
  var txt = String(respText || '').toLowerCase();
  if (httpCode === 402 || httpCode === 429) return true;
  return (
    txt.indexOf('exceeded the compute time quota') !== -1 ||
    txt.indexOf('compute time quota') !== -1 ||
    txt.indexOf('data transfer quota') !== -1 ||
    txt.indexOf('quota exceeded') !== -1 ||
    txt.indexOf('limit exceeded') !== -1
  );
}

function backupStienDatabaseToActiveSheet(silent) {
  var nowJstStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm:ss') + ' JST';
  var apiKey = PropertiesService.getScriptProperties().getProperty('VERCEL_API_KEY') || VERCEL_API_KEY;

  var resp = UrlFetchApp.fetch(VERCEL_WEBHOOK_URL, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      action: 'exportFullDatabase',
      apiKey: apiKey,
      targetDb: TARGET_DB,
      args: [{ apiKey: apiKey, targetDb: TARGET_DB }]
    }),
    muteHttpExceptions: true
  });

  var httpCode = resp.getResponseCode();
  var respText = resp.getContentText();
  if (isNeonQuotaError(httpCode, respText)) {
    var qMsg = 'Neon đang hết hạn mức (HTTP ' + httpCode + '). Vui lòng thử lại sau.';
    if (!silent) console.warn(qMsg);
    return { success: false, message: qMsg };
  }

  var resJson = null;
  try { resJson = JSON.parse(respText); } catch (e) {}
  if (!resJson || !resJson.success || !resJson.sheets) {
    var errMsg = (resJson && resJson.message) ? resJson.message : ('HTTP ' + httpCode + ' - dữ liệu trả về không hợp lệ.');
    if (!silent) console.error('Backup STIEN failed:', errMsg);
    return { success: false, message: errMsg };
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheetNames = Object.keys(resJson.sheets);
  var summaryRows = [['Tên bảng (Sheet)', 'Số dòng', 'Cập nhật lúc']];
  var writtenSheets = 0;
  var totalRows = 0;

  for (var i = 0; i < sheetNames.length; i++) {
    var rawName = sheetNames[i];
    var rows = resJson.sheets[rawName];
    if (!Array.isArray(rows) || rows.length === 0) continue;

    var tabName = ('BK_' + rawName).slice(0, 99);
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

  var infoSh = ss.getSheetByName('BK_INFO') || ss.insertSheet('BK_INFO');
  infoSh.clearContents();
  var infoHeader = [
    ['BACKUP KHẨN CẤP TỪ VERCEL / NEON (STIEN)', ''],
    ['Database', TARGET_DB],
    ['Lần backup gần nhất', nowJstStr],
    ['Số bảng đã lưu', writtenSheets],
    ['Tổng số dòng dữ liệu', totalRows],
    ['Chu kỳ tự động', 'Mỗi ' + BACKUP_INTERVAL_DAYS + ' ngày / 1 lần (' + BACKUP_HOUR_JST + ':00 JST)'],
    ['', '']
  ];
  infoSh.getRange(1, 1, infoHeader.length, 2).setValues(infoHeader);
  infoSh.getRange(infoHeader.length + 1, 1, summaryRows.length, 3).setValues(summaryRows);

  PropertiesService.getScriptProperties().setProperty('LAST_STIEN_BACKUP_MS', String(Date.now()));
  console.log('✅ Backup STIEN hoàn tất: ' + writtenSheets + ' bảng, ' + totalRows + ' dòng (' + nowJstStr + ')');
  return {
    success: true,
    tenant: 'stien',
    timestamp: nowJstStr,
    sheetCount: writtenSheets,
    totalRows: totalRows
  };
}
