import { neon } from '@neondatabase/serverless';
import { buildReminderText } from './reminders.js';

function normText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function fmtYen(n, withPlus = false) {
  const num = Math.round(Number(n || 0));
  const sign = num > 0 && withPlus ? '+' : (num < 0 ? '-' : '');
  return `${sign}${Math.abs(num).toLocaleString('en-US')} ¥`;
}

function getJstNow() {
  const now = new Date();
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const y = jst.getUTCFullYear();
  const m = jst.getUTCMonth() + 1;
  const d = jst.getUTCDate();
  const hh = String(jst.getUTCHours()).padStart(2, '0');
  const mm = String(jst.getUTCMinutes()).padStart(2, '0');
  return {
    year: y,
    month: m,
    ym: `${y}-${String(m).padStart(2, '0')}`,
    isoDate: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    label: `T${m}/${y}`,
    timeStr: `${hh}:${mm} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`
  };
}

function isDateInMonth(dateVal, targetYear, targetMonth) {
  const s = String(dateVal || '').trim();
  if (!s) return false;
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return parseInt(iso[1], 10) === targetYear && parseInt(iso[2], 10) === targetMonth;
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (dmy) {
    let y = parseInt(dmy[3], 10);
    if (y < 100) y += 2000;
    return y === targetYear && parseInt(dmy[2], 10) === targetMonth;
  }
  return false;
}

function parseAmountFromText(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  let m = text.match(/(?:^|\s)(\d+)\s*man\s*(\d+)(?:\s|¥|y|yen|$)/i);
  if (m) {
    const whole = parseInt(m[1], 10);
    const fracStr = m[2];
    const frac = parseInt(fracStr, 10) * Math.pow(10, Math.max(0, 4 - fracStr.length));
    return { amount: whole * 10000 + frac, matched: m[0].trim() };
  }

  m = text.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*man(?:\s|¥|y|yen|$)/i);
  if (m) {
    const val = parseFloat(m[1].replace(',', '.'));
    if (val > 0) return { amount: Math.round(val * 10000), matched: m[0].trim() };
  }

  m = text.match(/(?:^|\s)(\d+)\s*(?:sen|k)\s*(\d+)(?:\s|¥|y|yen|$)/i);
  if (m) {
    const whole = parseInt(m[1], 10);
    const fracStr = m[2];
    const frac = parseInt(fracStr, 10) * Math.pow(10, Math.max(0, 3 - fracStr.length));
    return { amount: whole * 1000 + frac, matched: m[0].trim() };
  }

  m = text.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*(?:sen|k)(?:\s|¥|y|yen|$)/i);
  if (m) {
    const val = parseFloat(m[1].replace(',', '.'));
    if (val > 0) return { amount: Math.round(val * 1000), matched: m[0].trim() };
  }

  const numRegex = /(?:^|\s)(\d{1,3}(?:,\d{3})+|\d{2,})(?:\s*(?:¥|y|yen|đ|d))?(?=\s|$)/gi;
  let best = null;
  let match;
  while ((match = numRegex.exec(text)) !== null) {
    const cleaned = match[1].replace(/,/g, '');
    const val = parseInt(cleaned, 10);
    if (val >= 10) best = { amount: val, matched: match[0].trim() };
  }
  return best;
}

async function sendTypingOn(psid) {
  const token = String(process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
  if (!token || !psid) return;
  const url = `https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`;
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ recipient: { id: psid }, sender_action: 'typing_on' })
  }).catch(() => {});
}

async function sendFbMessage(psid, text) {
  const token = String(process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
  if (!token || !psid || !text) {
    console.log('[fb-webhook] sendFbMessage skipped:', { hasToken: Boolean(token), hasPsid: Boolean(psid) });
    return;
  }
  const msg = String(text).slice(0, 1950);
  const url = `https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { id: psid },
      messaging_type: 'RESPONSE',
      message: { text: msg }
    })
  });
  const respText = await resp.text().catch(() => '');
  console.log('[fb-webhook] sendFbMessage status:', resp.status, respText.slice(0, 160));
}

async function sendFbImage(psid, imageUrl) {
  const token = String(process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
  if (!token || !psid || !imageUrl) return false;
  const url = `https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { id: psid },
      messaging_type: 'RESPONSE',
      message: {
        attachment: {
          type: 'image',
          payload: { url: imageUrl, is_reusable: false }
        }
      }
    })
  });
  const respText = await resp.text().catch(() => '');
  console.log('[fb-webhook] sendFbImage status:', resp.status, respText.slice(0, 160));
  return resp.ok;
}

async function ensureMemoryTable(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS fb_bot_memory (
      id SERIAL PRIMARY KEY,
      rule TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `.catch(() => {});
}

async function loadKianSnapshot(sql) {
  const jst = getJstNow();
  const ymDash = `${jst.ym}%`;
  const ymSlash = `${jst.year}/${String(jst.month).padStart(2, '0')}%`;
  const dmySlash = `%/${String(jst.month).padStart(2, '0')}/${jst.year}%`;

  await ensureMemoryTable(sql);

  const [wallets, famRows, catRows, debtRows, pendingEmailRes, clRows, supplies, recipes, memRows] = await Promise.all([
    sql`SELECT id, name, type, COALESCE(current_balance, 0) AS current_balance, COALESCE(debt, 0) AS debt FROM wallets WHERE is_deleted = false ORDER BY LENGTH(name) DESC`.catch(() => []),
    sql`
      SELECT id, CAST(date AS TEXT) AS date, type, hu_id, hu, content, COALESCE(amount, 0) AS amount, note
      FROM family_transactions
      WHERE (CAST(date AS TEXT) LIKE ${ymDash} OR CAST(date AS TEXT) LIKE ${ymSlash} OR CAST(date AS TEXT) LIKE ${dmySlash})
        AND COALESCE(UPPER(status), '') NOT IN ('CANCELLED', 'VOID', 'REVERSED', 'DELETED', 'DA_HUY', 'PRE-ORDER')
    `.catch(() => []),
    sql`SELECT id, name, type FROM categories`.catch(() => []),
    sql`
      SELECT CAST(date AS TEXT) AS date, name, partner_id, content, COALESCE(amount, 0) AS amount,
             COALESCE(remaining_debt, amount, 0) AS remaining_debt, type, status, note
      FROM debts
      WHERE COALESCE(remaining_debt, amount, 0) > 0
         OR CAST(date AS TEXT) LIKE ${ymDash}
         OR CAST(date AS TEXT) LIKE ${ymSlash}
         OR CAST(date AS TEXT) LIKE ${dmySlash}
    `.catch(() => []),
    sql`
      SELECT COUNT(*)::int AS cnt
      FROM kian_email_sync_logs
      WHERE status = 'PENDING'
        AND (COALESCE(amount, 0) > 0 OR UPPER(COALESCE(email_type, 'BANK')) = 'ORDER' OR UPPER(COALESCE(folder, '')) = 'MUAHANG')
    `.catch(() => [{ cnt: 0 }]),
    sql`SELECT items FROM quick_checklist_state WHERE id = 'default' LIMIT 1`.catch(() => []),
    sql`SELECT id, name, category, COALESCE(current_qty, 0) AS current_qty, COALESCE(min_qty, 0) AS min_qty FROM supplies ORDER BY name ASC`.catch(() => []),
    sql`SELECT name, category, yield_text, ingredients FROM meal_recipes ORDER BY id DESC LIMIT 30`.catch(() => []),
    sql`SELECT id, rule FROM fb_bot_memory ORDER BY id ASC LIMIT 30`.catch(() => [])
  ]);

  let cashBankTotal = 0;
  let creditDebtTotal = 0;
  (wallets || []).forEach(w => {
    const t = String(w.type || '').toUpperCase();
    if (t === 'CASH' || t === 'DEBIT' || t === 'BANK') cashBankTotal += Number(w.current_balance || 0);
    else if (t === 'CREDIT') creditDebtTotal += Number(w.debt || 0);
  });

  const catById = new Map();
  (catRows || []).forEach(c => { if (c && c.id != null) catById.set(String(c.id), String(c.name || '')); });

  let monthIncome = 0;
  let monthExpense = 0;
  const jarSpend = {};
  (famRows || []).forEach(row => {
    if (!isDateInMonth(row.date, jst.year, jst.month)) return;
    const idStr = String(row.id || '').toUpperCase();
    const huName = catById.get(String(row.hu_id || row.hu || '')) || String(row.hu || '');
    const huNorm = normText(huName);
    const cNorm = normText(row.content);
    const nNorm = normText(row.note);
    if (
      idStr.startsWith('SETL_') || idStr.startsWith('TRF_') ||
      cNorm.includes('tat toan the:') || cNorm.includes('[tat toan') ||
      cNorm.includes('chuyen tien:') || cNorm.includes('chot so du') ||
      cNorm.includes('[ung ho nhom]') || cNorm.startsWith('dieu chinh hu tu ') ||
      nNorm.includes('chuyen hu (cong)') || nNorm.includes('[ung ho nhom]') ||
      huNorm.includes('ck noi bo') || huNorm.includes('tat toan the') ||
      huNorm.includes('cong no') || huNorm.includes('ung cho nhom')
    ) return;
    const amt = Number(row.amount || 0);
    const loai = normText(row.type);
    if (loai === 'thu' || loai === 'khoan thu' || loai === 'thu nhap' || loai.startsWith('thu')) {
      monthIncome += amt;
    } else {
      monthExpense += amt;
      const jKey = huName || 'Khác';
      jarSpend[jKey] = (jarSpend[jKey] || 0) + amt;
    }
  });

  let totalReceivable = 0, totalPayable = 0, q21In = 0, q21Out = 0;
  const partnerMap = new Map();
  const q21Done = { fam: false, f1: false, loan: false, net: false };
  (debtRows || []).forEach(d => {
    const st = String(d.status || '').toUpperCase();
    const rem = Math.max(0, Number(d.remaining_debt ?? d.amount ?? 0));
    const loai = String(d.type || '').toUpperCase();
    const isPay = loai === 'TRA' || loai === 'DI_VAY';
    const resolvedPartner = catById.get(String(d.partner_id || ''))
      || catById.get(String(d.name || ''))
      || String(d.name || '').trim();
    const pName = String(resolvedPartner || '').trim();
    const pNorm = normText(pName);
    const cNorm = normText(`${d.content || ''} ${d.note || ''}`);
    const isThisMonth = isDateInMonth(d.date, jst.year, jst.month) || cNorm.includes(`t${jst.month}/${jst.year}`);

    if (rem > 0 && !st.includes('DA_TRA') && !st.includes('THANH_TOAN')) {
      if (isPay) totalPayable += rem;
      else totalReceivable += rem;
      if (pNorm) {
        if (!partnerMap.has(pNorm)) {
          partnerMap.set(pNorm, { name: pName, receivable: 0, payable: 0, net: 0 });
        }
        const entry = partnerMap.get(pNorm);
        if (isPay) { entry.payable += rem; entry.net -= rem; }
        else { entry.receivable += rem; entry.net += rem; }
      }
    }
    if (pNorm === 'quy 21') {
      if (isPay) q21In += rem;
      else q21Out += rem;
    }
    if (isThisMonth) {
      if (pNorm === 'quy 21') {
        if (isPay) {
          if (cNorm.includes('1f') || cNorm.includes('nha 1f')) q21Done.f1 = true;
          else q21Done.fam = true;
        } else {
          if (/(loan|住宅|ローン|nha )/.test(cNorm)) q21Done.loan = true;
          if (/(internet|mang|wifi|wi-fi|光|nuro|softbank|docomo|jcom)/.test(cNorm)) q21Done.net = true;
        }
      } else if (pNorm === '1f') {
        if (!isPay && (cNorm.includes('quy 21') || cNorm.includes('loan'))) q21Done.f1 = true;
      }
    }
  });

  const q21Missing = [];
  if (!q21Done.fam) q21Missing.push('Nhà mình');
  if (!q21Done.f1) q21Missing.push('1F');
  if (!q21Done.loan) q21Missing.push('Loan');
  if (!q21Done.net) q21Missing.push('Internet');

  const rawCl = (clRows && clRows[0] && Array.isArray(clRows[0].items)) ? clRows[0].items : [];
  const uncheckedCl = rawCl.filter(it => it && !it.checked && String(it.text || '').trim()).map(it => String(it.text).trim());

  return {
    jst,
    wallets: wallets || [],
    cashBankTotal,
    creditDebtTotal,
    monthIncome,
    monthExpense,
    jarSpend,
    totalReceivable,
    totalPayable,
    partnerList: Array.from(partnerMap.values()),
    q21Balance: q21In - q21Out,
    q21Missing,
    pendingEmails: Number((pendingEmailRes && pendingEmailRes[0] && pendingEmailRes[0].cnt) || 0),
    uncheckedCl,
    supplies: supplies || [],
    recipes: recipes || [],
    memories: memRows || []
  };
}

function formatSummaryFromSnap(snap) {
  const q21Status = snap.q21Missing.length === 0
    ? '✅ Đủ 4/4'
    : `⏳ Thiếu ${snap.q21Missing.length}: ${snap.q21Missing.join(', ')}`;
  return [
    `📊 TỔNG QUAN KIAN (${snap.jst.label})`,
    `💰 Tiền mặt & NH: ${fmtYen(snap.cashBankTotal)}`,
    snap.creditDebtTotal > 0 ? `💳 Dư nợ thẻ: ${fmtYen(snap.creditDebtTotal)}` : null,
    `🟢 Thu tháng: ${fmtYen(snap.monthIncome, true)}`,
    `🔴 Chi tháng: -${Math.round(snap.monthExpense).toLocaleString('en-US')} ¥`,
    `📈 Dư ròng: ${fmtYen(snap.monthIncome - snap.monthExpense, true)}`,
    `🏠 Quỹ 21: ${fmtYen(snap.q21Balance, true)} (${q21Status})`,
    `🤝 Công nợ ròng: ${fmtYen(snap.totalReceivable - snap.totalPayable, true)}`,
    `📩 Tab 1 chờ duyệt: ${snap.pendingEmails} mục`,
    `🕒 ${snap.jst.timeStr}`
  ].filter(Boolean).join('\n');
}

function formatShoppingListFromSnap(snap) {
  const lines = ['🛒 DANH SÁCH ĐI CHỢ'];
  if (snap.uncheckedCl.length > 0) {
    lines.push(`\n📋 Checklist (${snap.uncheckedCl.length} món):`);
    snap.uncheckedCl.forEach((txt, idx) => lines.push(`${idx + 1}. ${txt}`));
  } else {
    lines.push('\n📋 Checklist: (trống)');
  }
  const clNormSet = new Set(snap.uncheckedCl.map(normText));
  const lowSupplies = (snap.supplies || []).filter(s => Number(s.current_qty || 0) <= Number(s.min_qty || 0) && !clNormSet.has(normText(s.name)));
  if (lowSupplies.length > 0) {
    lines.push(`\n🧴 Kho nhà đang hết / sắp hết (${lowSupplies.length} món):`);
    lowSupplies.slice(0, 20).forEach(s => {
      const qtyTag = Number(s.current_qty || 0) <= 0 ? 'hết' : `còn ${s.current_qty}`;
      lines.push(`• ${s.name} (${qtyTag})`);
    });
  }
  lines.push('\n💡 Nhắn "thêm hành, thịt bò 500g" để thêm món vào Checklist.');
  return lines.join('\n');
}

async function addItemsToChecklist(sql, itemsArray) {
  await sql`
    CREATE TABLE IF NOT EXISTS quick_checklist_state (
      id TEXT PRIMARY KEY,
      items JSONB DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
  const parts = (Array.isArray(itemsArray) ? itemsArray : String(itemsArray || '').split(/[\n,;]+/))
    .map(s => String(s || '').trim())
    .filter(Boolean);
  if (parts.length === 0) return { added: [], totalUnchecked: 0 };

  const rows = await sql`SELECT items FROM quick_checklist_state WHERE id = 'default' LIMIT 1`.catch(() => []);
  const list = (rows && rows[0] && Array.isArray(rows[0].items)) ? [...rows[0].items] : [];
  const existingNorm = new Set(list.filter(x => !x.checked).map(x => normText(x.text)));

  const added = [];
  parts.forEach((name, idx) => {
    const k = normText(name);
    if (!k || existingNorm.has(k)) return;
    existingNorm.add(k);
    list.unshift({
      id: `fb_qc_${Date.now()}_${idx}`,
      text: name,
      checked: false,
      createdAt: new Date().toISOString()
    });
    added.push(name);
  });

  if (added.length > 0) {
    const jsonStr = JSON.stringify(list.slice(0, 300));
    await sql`
      INSERT INTO quick_checklist_state (id, items, updated_at)
      VALUES ('default', ${jsonStr}::jsonb, NOW())
      ON CONFLICT (id) DO UPDATE SET items = ${jsonStr}::jsonb, updated_at = NOW()
    `;
  }
  return { added, totalUnchecked: list.filter(x => !x.checked).length };
}

async function markChecklistItemsDone(sql, boughtNames) {
  const targets = (Array.isArray(boughtNames) ? boughtNames : [])
    .map(s => normText(s))
    .filter(s => s && s.length >= 2);
  if (targets.length === 0) return [];
  const rows = await sql`SELECT items FROM quick_checklist_state WHERE id = 'default' LIMIT 1`.catch(() => []);
  const list = (rows && rows[0] && Array.isArray(rows[0].items)) ? [...rows[0].items] : [];
  if (list.length === 0) return [];

  const checkedOff = [];
  let changed = false;
  for (const item of list) {
    if (!item || item.checked) continue;
    const itemNorm = normText(item.text);
    if (!itemNorm) continue;
    const hit = targets.some(t => itemNorm === t || itemNorm.includes(t) || t.includes(itemNorm));
    if (hit) {
      item.checked = true;
      item.checkedAt = new Date().toISOString();
      checkedOff.push(String(item.text).trim());
      changed = true;
    }
  }
  if (changed) {
    const jsonStr = JSON.stringify(list.slice(0, 300));
    await sql`
      INSERT INTO quick_checklist_state (id, items, updated_at)
      VALUES ('default', ${jsonStr}::jsonb, NOW())
      ON CONFLICT (id) DO UPDATE SET items = ${jsonStr}::jsonb, updated_at = NOW()
    `.catch(() => {});
  }
  return checkedOff;
}

async function applySupplyUpdates(sql, supplyUpdates, snapSupplies) {
  if (!Array.isArray(supplyUpdates) || supplyUpdates.length === 0) return [];
  const byId = new Map();
  (snapSupplies || []).forEach(s => { if (s && s.id != null) byId.set(Number(s.id), s); });

  const applied = [];
  for (const u of supplyUpdates) {
    if (!u) continue;
    const id = parseInt(u.id, 10);
    if (!id || !byId.has(id)) continue; // Khóa tuyệt đối: chỉ cập nhật ID đã tồn tại trong Tab 8
    const curItem = byId.get(id);
    const oldQty = Number(curItem.current_qty || 0);

    let newQty = oldQty;
    let deltaUsed = 0;
    if (u.setQty !== null && u.setQty !== undefined && u.setQty !== '' && !isNaN(Number(u.setQty))) {
      const targetQty = Math.max(0, Math.round(Number(u.setQty)));
      const rows = await sql`
        UPDATE supplies
        SET current_qty = ${targetQty}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ${id}
        RETURNING current_qty
      `.catch(() => []);
      newQty = rows && rows[0] ? Number(rows[0].current_qty) : targetQty;
      deltaUsed = newQty - oldQty;
    } else {
      const delta = Math.round(Number(u.delta || 0));
      if (!delta) continue;
      const rows = await sql`
        UPDATE supplies
        SET current_qty = GREATEST(0, COALESCE(current_qty, 0) + ${delta}), updated_at = CURRENT_TIMESTAMP
        WHERE id = ${id}
        RETURNING current_qty
      `.catch(() => []);
      newQty = rows && rows[0] ? Number(rows[0].current_qty) : Math.max(0, oldQty + delta);
      deltaUsed = newQty - oldQty;
    }
    curItem.current_qty = newQty;
    applied.push({ id, name: curItem.name, oldQty, newQty, delta: deltaUsed });
  }
  return applied;
}

async function createOrIncrementSupply(sql, rawName, qty = 1, category = 'Khác') {
  const cleanName = String(rawName || '').trim();
  if (!cleanName) return null;
  const addQty = Math.max(1, Math.round(Number(qty || 1)));
  const existing = await sql`SELECT id, name, COALESCE(current_qty, 0) AS current_qty FROM supplies`.catch(() => []);
  const targetNorm = normText(cleanName);
  const found = (existing || []).find(r => normText(r.name) === targetNorm);
  if (found) {
    const rows = await sql`
      UPDATE supplies
      SET current_qty = COALESCE(current_qty, 0) + ${addQty}, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${found.id}
      RETURNING current_qty
    `.catch(() => []);
    return { existed: true, name: found.name, oldQty: Number(found.current_qty || 0), newQty: rows && rows[0] ? Number(rows[0].current_qty) : (Number(found.current_qty || 0) + addQty) };
  }
  await sql`
    INSERT INTO supplies (name, category, current_qty, min_qty)
    VALUES (${cleanName}, ${category}, ${addQty}, 1)
  `;
  return { existed: false, name: cleanName, oldQty: 0, newQty: addQty };
}

async function ensurePendingSuppliesTable(sql) {
  await sql`
    CREATE TABLE IF NOT EXISTS pending_supply_items (
      id SERIAL PRIMARY KEY,
      item_name TEXT NOT NULL,
      matched_supply_id INTEGER,
      qty NUMERIC DEFAULT 1,
      category TEXT DEFAULT 'Khác',
      source TEXT DEFAULT 'MESSENGER',
      note TEXT DEFAULT '',
      status TEXT DEFAULT 'PENDING',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `.catch(() => {});
}

async function queuePendingSupplyItems(sql, items, snapSupplies, sourceLabel = 'MESSENGER') {
  if (!Array.isArray(items) || items.length === 0) return [];
  await ensurePendingSuppliesTable(sql);
  const byId = new Map();
  (snapSupplies || []).forEach(s => { if (s && s.id != null) byId.set(Number(s.id), s); });

  const queued = [];
  for (const it of items.slice(0, 20)) {
    if (!it) continue;
    const matchedId = it.matchedSupplyId && byId.has(Number(it.matchedSupplyId)) ? Number(it.matchedSupplyId) : null;
    const matchedObj = matchedId ? byId.get(matchedId) : null;
    const name = String(it.name || (matchedObj ? matchedObj.name : '') || '').trim();
    if (!name) continue;
    const qty = Math.max(1, Math.round(Number(it.qty || 1)));
    const cat = String(it.category || (matchedObj ? matchedObj.category : 'Khác') || 'Khác').trim() || 'Khác';
    const note = String(it.note || '').trim();
    await sql`
      INSERT INTO pending_supply_items (item_name, matched_supply_id, qty, category, source, note, status)
      VALUES (${name}, ${matchedId}, ${qty}, ${cat}, ${sourceLabel}, ${note}, 'PENDING')
    `.catch(() => {});
    queued.push({ name, matchedName: matchedObj ? matchedObj.name : null, qty });
  }
  return queued;
}

function matchWalletFromList(wallets, hintText) {
  const nHint = normText(hintText || '');
  if (nHint) {
    for (const w of (wallets || [])) {
      const wn = normText(w.name);
      if (wn && wn.length >= 2 && (nHint.includes(wn) || wn.includes(nHint))) return w;
    }
  }
  return (wallets || []).find(w => normText(w.name).includes('tien mat'))
    || (wallets || []).find(w => String(w.type || '').toUpperCase() === 'CASH')
    || (wallets || [])[0]
    || { id: '', name: 'Tiền mặt' };
}

async function insertQueuedTx(sql, { desc, amount, direction, wallet, rawText, mid, idx = 0 }) {
  const jst = getJstNow();
  const amt = Math.round(Number(amount || 0));
  if (!amt || amt <= 0) return null;
  const dir = String(direction || 'OUT').toUpperCase() === 'IN' ? 'IN' : 'OUT';
  const msgId = `FB_${mid || Date.now()}_${idx}`;
  const dupCheck = await sql`SELECT id FROM kian_email_sync_logs WHERE message_id = ${msgId} LIMIT 1`.catch(() => []);
  if (!dupCheck || dupCheck.length === 0) {
    await sql`
      INSERT INTO kian_email_sync_logs
        (message_id, tx_date, merchant, amount, direction, wallet_id, wallet_name, status, email_type, folder, sender, subject, raw_body)
      VALUES
        (${msgId}, ${jst.isoDate}, ${desc}, ${amt}, ${dir}, ${String(wallet?.id || '')}, ${String(wallet?.name || 'Tiền mặt')}, 'PENDING', 'BANK', 'NGANHANG', 'FACEBOOK_MESSENGER', ${`Tin nhắn Messenger (${jst.timeStr})`}, ${rawText})
    `;
  }
  return { desc, amount: amt, direction: dir, walletName: wallet?.name || 'Tiền mặt', date: jst.isoDate };
}

async function insertQueuedBusinessOrder(sql, { shop, amount, wallet, items, orderDate, rawText, mid, idx = 0 }) {
  const jst = getJstNow();
  const cleanItems = (Array.isArray(items) ? items : [])
    .map(it => {
      const name = String(it?.product_name || it?.name || it?.tenSP || '').trim();
      const qty = Math.max(1, Number(it?.quantity || it?.qty || 1) || 1);
      const price = Math.max(0, Math.round(Number(it?.unit_price || it?.price || 0) || 0));
      return {
        product_name: name,
        quantity: qty,
        unit_price: price,
        name,
        qty,
        price
      };
    })
    .filter(it => it.product_name);
  const itemsSum = cleanItems.reduce((s, it) => s + Math.round(it.qty * it.price), 0);
  const amt = Math.round(Number(amount || 0)) || itemsSum;
  if (!amt && cleanItems.length === 0) return null;

  const finalDate = (orderDate && /^\d{4}-\d{2}-\d{2}$/.test(String(orderDate).trim()))
    ? String(orderDate).trim()
    : jst.isoDate;
  const shopName = String(shop || 'Mua hàng KD').trim();
  const orderDetails = {
    shop: shopName,
    order_date: finalDate,
    order_number: '',
    total_amount: amt,
    items: cleanItems
  };
  const msgId = `FB_KD_${mid || Date.now()}_${idx}`;
  const dupCheck = await sql`SELECT id FROM kian_email_sync_logs WHERE message_id = ${msgId} LIMIT 1`.catch(() => []);
  if (!dupCheck || dupCheck.length === 0) {
    await sql`
      INSERT INTO kian_email_sync_logs
        (message_id, tx_date, merchant, amount, direction, wallet_id, wallet_name, status, email_type, folder, sender, subject, raw_body, order_details)
      VALUES
        (${msgId}, ${finalDate}, ${shopName}, ${amt}, 'ORDER', ${String(wallet?.id || '')}, ${String(wallet?.name || 'Tiền mặt')}, 'PENDING', 'ORDER', 'MUAHANG', 'FACEBOOK_MESSENGER', ${`Đơn KD Messenger (${jst.timeStr})`}, ${rawText}, ${JSON.stringify(orderDetails)})
    `;
  }
  return { shop: shopName, amount: amt, walletName: wallet?.name || 'Tiền mặt', date: finalDate, items: cleanItems };
}

async function setPendingBotMode(sql, psid, mode) {
  await sql`
    CREATE TABLE IF NOT EXISTS fb_bot_subscribers (
      psid TEXT PRIMARY KEY,
      last_seen TIMESTAMPTZ DEFAULT NOW()
    )
  `.catch(() => {});
  await sql`ALTER TABLE fb_bot_subscribers ADD COLUMN IF NOT EXISTS pending_mode TEXT DEFAULT ''`.catch(() => {});
  await sql`ALTER TABLE fb_bot_subscribers ADD COLUMN IF NOT EXISTS pending_mode_at TIMESTAMPTZ`.catch(() => {});
  await sql`
    INSERT INTO fb_bot_subscribers (psid, last_seen, pending_mode, pending_mode_at)
    VALUES (${psid}, NOW(), ${mode || ''}, ${mode ? new Date().toISOString() : null})
    ON CONFLICT (psid) DO UPDATE SET last_seen = NOW(), pending_mode = ${mode || ''}, pending_mode_at = ${mode ? new Date().toISOString() : null}
  `.catch(() => {});
}

async function consumePendingBotMode(sql, psid) {
  const rows = await sql`
    SELECT pending_mode, pending_mode_at
    FROM fb_bot_subscribers
    WHERE psid = ${psid}
    LIMIT 1
  `.catch(() => []);
  if (!rows || rows.length === 0) return '';
  const mode = String(rows[0].pending_mode || '').trim().toUpperCase();
  const at = rows[0].pending_mode_at ? new Date(rows[0].pending_mode_at).getTime() : 0;
  if (!mode || !at || (Date.now() - at) > 3 * 60 * 1000) return '';
  await sql`UPDATE fb_bot_subscribers SET pending_mode = '', pending_mode_at = NULL WHERE psid = ${psid}`.catch(() => {});
  return mode;
}

async function fetchImageAsBase64(imageUrl) {
  try {
    const resp = await fetch(imageUrl);
    if (!resp.ok) return null;
    const contentType = resp.headers.get('content-type') || 'image/jpeg';
    const arrBuf = await resp.arrayBuffer();
    if (!arrBuf || arrBuf.byteLength > 8 * 1024 * 1024) return null; // skip > 8MB
    return {
      mimeType: contentType.split(';')[0].trim(),
      data: Buffer.from(arrBuf).toString('base64')
    };
  } catch (e) {
    console.error('[fb-webhook] fetchImageAsBase64 error:', e?.message || e);
    return null;
  }
}

async function callGeminiWithFallback(apiKey, systemPrompt, userParts) {
  const models = ['gemini-3.1-flash-lite', 'gemini-flash-lite-latest', 'gemini-3-flash-preview'];
  let lastErr = '';
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: userParts }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json'
          }
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (text) return text;
      } else {
        lastErr = `${model}:${resp.status}`;
        console.error('[fb-webhook] Gemini HTTP error:', model, resp.status);
      }
    } catch (e) {
      lastErr = `${model}:${e?.message || 'err'}`;
    }
  }
  console.error('[fb-webhook] All Gemini models failed:', lastErr);
  return null;
}

async function handleWithGeminiAI(sql, snap, rawText, mid, imageUrls = [], psid = '', explicitMode = '') {
  const apiKey = String(process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  const modeUpper = String(explicitMode || '').trim().toUpperCase(); // 'KD' | 'SUPPLY' | 'EXPENSE' | ''

  const walletNames = snap.wallets.map(w => w.name);
  const rulesText = snap.memories.length > 0
    ? snap.memories.map(m => `#${m.id}: ${m.rule}`).join('\n')
    : '(chưa có quy tắc riêng)';

  const allPartnersText = (snap.partnerList || [])
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
    .map(p => {
      const dir = p.net > 0 ? 'nợ mình +' : (p.net < 0 ? 'mình nợ ' : 'cân bằng ');
      return `${p.name}: ròng ${dir}${Math.round(p.net).toLocaleString('en-US')}¥ (Phải thu ${Math.round(p.receivable).toLocaleString('en-US')}¥, Phải trả ${Math.round(p.payable).toLocaleString('en-US')}¥)`;
    })
    .join('\n');

  const recipeSummary = snap.recipes.slice(0, 15).map(r => {
    const ings = Array.isArray(r.ingredients) ? r.ingredients.map(i => typeof i === 'string' ? i : `${i.name}${i.qty ? ' ' + i.qty : ''}`).join(', ') : '';
    return `${r.name} (${r.yield_text || '1 mẻ'}): ${ings}`;
  }).join('\n');

  const suppliesCatalog = (snap.supplies || [])
    .slice(0, 120)
    .map(s => `#${s.id} | ${s.name} | ${s.category || 'Khác'} | ${Number(s.current_qty || 0)}/${Number(s.min_qty || 0)}`)
    .join('\n');

  const systemPrompt = `Bạn là Trợ lý Tài Chính & Đi Chợ thông minh của gia đình Kian tại Nhật Bản (tiền tệ Yên ¥).
Hôm nay (JST): ${snap.jst.isoDate} (${snap.jst.label}).
Danh sách Ví có sẵn: ${walletNames.join(', ')}.
Quy tắc riêng chủ nhân đã dạy (PHẢI TUÂN THỦ):
${rulesText}

Dữ liệu trực tiếp hiện tại:
- Tiền mặt & NH: ${fmtYen(snap.cashBankTotal)}, Dư nợ thẻ: ${fmtYen(snap.creditDebtTotal)}
- Tháng ${snap.jst.label}: Thu ${fmtYen(snap.monthIncome, true)}, Chi -${Math.round(snap.monthExpense).toLocaleString('en-US')} ¥, Dư ròng ${fmtYen(snap.monthIncome - snap.monthExpense, true)}
- Chi theo Hũ tháng này: ${JSON.stringify(snap.jarSpend)}
- Quỹ 21 hiện tại: ${fmtYen(snap.q21Balance, true)} (Chưa ghi ${snap.jst.label}: ${snap.q21Missing.length ? snap.q21Missing.join(', ') : 'Đủ 4/4'})
- Công nợ chi tiết TẤT CẢ đối tác (ròng + là người ta nợ mình, - là mình nợ người ta):
${allPartnersText || 'không có'}
- Tab 1 chờ duyệt: ${snap.pendingEmails} mục
- Checklist đang cần mua: ${snap.uncheckedCl.join(', ') || 'trống'}
- Kho Đồ dùng Tab 8 (ID | Tên | Nhóm | Đang có/Tối thiểu):
${suppliesCatalog || '(trống)'}
- Công thức món ăn:
${recipeSummary || '(chưa có)'}

NHIỆM VỤ: Phân tích tin nhắn của người dùng và trả về JSON theo đúng schema sau (KHÔNG giải thích ngoài JSON):
{
  "businessOrders": [
    {
      "shop": "Tên cửa hàng / nơi mua (VD: Yodobashi, Biccamera, Donki, Amazon...)",
      "order_date": "YYYY-MM-DD (để trống nếu không thấy ngày trên bill)",
      "total_amount": 0,
      "walletName": "Tên ví khớp trong Danh sách Ví (mặc định Tiền mặt)",
      "items": [
        { "name": "Tên sản phẩm ngắn gọn rõ ràng", "qty": 1, "price": 0 }
      ]
    }
  ],
  "transactions": [
    { "desc": "Tên nội dung chi/thu gọn đẹp (áp dụng quy tắc đã dạy nếu có)", "amount": 3500, "direction": "OUT", "walletName": "Tiền mặt" }
  ],
  "checklistItems": ["món 1", "món 2"],
  "checkOffChecklist": ["tên món đã mua cần gạch khỏi Checklist đang cần mua"],
  "supplyUpdates": [
    { "id": 12, "delta": 2, "setQty": null }
  ],
  "unmatchedSupplies": ["tên đồ dùng người dùng muốn nhập kho nhưng chưa có ID nào khớp trong Kho Đồ dùng Tab 8"],
  "newMemoryRule": "",
  "deleteMemoryId": 0,
  "exportDebtCard": { "partner": "", "mode": "since_checkpoint" },
  "reply": "Câu trả lời tiếng Việt ngắn gọn, thân thiện, có emoji (dùng dữ liệu thật ở trên để trả lời nếu người dùng hỏi)"
}

Quy tắc phân tích tiền Nhật & Kho Đồ dùng:
- 1man = 10000, 1man4 = 14000, 2.5man = 25000, 1sen = 1000, 6sen4 = 6400, 5k = 5000, 2k5 = 2500.
- Nếu người dùng báo chi/mua/thu có số tiền -> đưa vào "transactions" (hệ thống sẽ đẩy vào Hàng chờ Tab 1 để người dùng rảnh vào duyệt, KHÔNG nói là đã trừ ví ngay). "direction" là "IN" nếu là thu/nhận/hoàn tiền HOẶC NGƯỜI KHÁC TRẢ TIỀN/TRẢ NỢ/CHUYỂN KHOẢN CHO MÌNH (VD: "Tuấn Anh trả tiền 12000", "A Hiếu trả nợ 2man", "1F đóng quỹ 7man"), còn lại là "OUT". "walletName" chọn đúng tên trong Danh sách Ví có sẵn (mặc định "Tiền mặt").
- ĐẨY HÀNG VÀO KHO ĐỒ DÙNG TAB 8 ("supplyUpdates"):
  * CHỈ ĐƯỢC phép dùng đúng số "id" CÓ SẴN trong danh sách "Kho Đồ dùng Tab 8" ở trên! TUYỆT ĐỐI KHÔNG tự bịa ID và KHÔNG tự tạo món mới.
  * Tự ánh xạ thông minh theo nghĩa, viết tắt, tiếng Nhật, thương hiệu (VD: "giấy vs" / "トイレットペーパー" -> khớp ID của "Giấy vệ sinh"; "nc rửa bát" / "キュキュット" / "食器用洗剤" -> khớp ID của "Nước rửa chén"; "牛乳" -> "Sữa tươi"...).
  * Khi người dùng báo mới mua / nhập kho (kể cả khi gửi ẢNH HÓA ĐƠN siêu thị/drugstore) -> mỗi món khớp ID trong Kho Đồ dùng đưa vào "supplyUpdates" với "delta": +<số lượng mua> (mặc định +1 nếu không rõ số lượng) và "setQty": null.
  * Khi người dùng báo dùng bớt (VD "dùng 1 giấy vệ sinh") -> "delta": -1. Khi báo ĐÃ HẾT (VD "hết dầu gội", "hết nước rửa chén") -> "setQty": 0.
  * Nếu có món đồ dùng / thực phẩm chính (từ tin nhắn HOẶC từ ảnh hóa đơn) hoàn toàn KHÔNG khớp ID nào trong Kho Đồ dùng -> ghi tên ngắn gọn (kèm số lượng nếu >1, VD "Giò bò 2", "Bò viên") vào "unmatchedSupplies" để bot báo lại cho chủ nhân biết (chỉ bỏ qua phí túi nilon, giảm giá, thuế).
- Nếu món người dùng vừa mua đang nằm trong "Checklist đang cần mua" -> đưa đúng tên món vào "checkOffChecklist" để tự tích đã mua.
- Nếu người dùng muốn thêm đồ cần mua vào checklist -> đưa vào "checklistItems".
- Nếu người dùng dạy quy tắc (VD "nhớ nhé...", "từ nay...", "quy tắc...") -> tóm gọn quy tắc vào "newMemoryRule".
- Nếu người dùng muốn xóa quy tắc #N -> đặt "deleteMemoryId": N.
- Nếu người dùng muốn XUẤT HÌNH ẢNH / GỬI ẢNH / BÁO CÁO ẢNH công nợ của 1 đối tác (kể cả viết tắt như "TA" -> "Tuyết Anh", "AH" -> "A Huân", "1F"...) -> đặt "exportDebtCard": { "partner": "<tên chính xác trong danh sách Công nợ ở trên>", "mode": "since_checkpoint" | "active" | "all" } (chọn "since_checkpoint" nếu nhắc "từ mốc chốt", "mốc chốt trước", "chốt trước"; chọn "all" nếu nhắc "toàn bộ lịch sử"; mặc định "since_checkpoint").
- Nếu người dùng gửi ẢNH HÓA ĐƠN / BILL SIÊU THỊ (tiếng Nhật hoặc tiếng Việt): hãy đọc tên siêu thị/cửa hàng (VD Aeon, Life, Gyomu, 7-Eleven, Lawson, Donki, Matsumoto Kiyoshi...), đọc chính xác TỔNG TIỀN THANH TOÁN (合計 / 税込合計 / お買上げ合計), kiểm tra phương thức thanh toán trên bill (現金 -> "Tiền mặt", クレジット/thẻ -> khớp tên ví thẻ phù hợp), liệt kê ngắn 3-5 món chính vào "note", đưa vào "transactions" (direction: "OUT"), ĐỒNG THỜI đối chiếu các dòng hàng trên hóa đơn với "Kho Đồ dùng Tab 8" để đưa món khớp ID vào "supplyUpdates"!
- CHẾ ĐỘ XỬ LÝ HIỆN TẠI: ${modeUpper === 'KD'
    ? '=== CHẾ ĐỘ KINH DOANH (KD) === Đây là hóa đơn/tin nhắn NHẬP HÀNG KINH DOANH! BẮT BUỘC trích xuất vào "businessOrders" (gồm shop, order_date, total_amount, walletName, và từng dòng hàng items: [{name, qty, price}] với price là đơn giá 1 cái sau thuế). ĐỂ TRỐNG "transactions": [], "supplyUpdates": [], "unmatchedSupplies": [] (TUYỆT ĐỐI KHÔNG đẩy vào Đồ dùng gia đình!).'
    : (modeUpper === 'SUPPLY'
      ? '=== CHẾ ĐỘ ĐỒ DÙNG GIA ĐÌNH (ĐỒ) === Trích xuất khoản tiền vào "transactions" VÀ trích xuất tất cả món hàng mua vào "supplyUpdates" (nếu khớp ID Tab 8) hoặc "unmatchedSupplies" (nếu chưa có trong Tab 8). Để trống "businessOrders": [].'
      : (modeUpper === 'EXPENSE'
        ? '=== CHẾ ĐỘ THU CHI THUẦN (CHI/THU) === Chỉ trích xuất khoản tiền vào "transactions". ĐỂ TRỐNG "businessOrders": [], "supplyUpdates": [], "unmatchedSupplies": [].'
        : '=== CHẾ ĐỘ TỰ ĐỘNG === Nếu người dùng ghi rõ mua hàng kinh doanh / nhập hàng -> đưa vào "businessOrders" và để trống "supplyUpdates"/"unmatchedSupplies". Nếu là hóa đơn thường -> đưa tiền vào "transactions"; CHỈ đưa vào "supplyUpdates" những món KHỚP RÕ RÀNG với ID có sẵn trong Kho Đồ dùng Tab 8, và ĐỂ TRỐNG "unmatchedSupplies": [] nếu người dùng không gắn từ khóa "đồ/kho/siêu thị/chợ".'))}
- Nếu người dùng hỏi thông tin tài chính, công nợ, quỹ 21, hoặc nấu món ăn cần mua gì (tự nhân tỷ lệ phần ăn & đối chiếu kho ở nhà!) -> trả lời chi tiết trong "reply", để "transactions": [] và "checklistItems": [].`;

  const userParts = [];
  let savedReceiptDataUrl = '';
  if (Array.isArray(imageUrls) && imageUrls.length > 0) {
    for (const imgUrl of imageUrls.slice(0, 3)) {
      const imgObj = await fetchImageAsBase64(imgUrl);
      if (imgObj) {
        userParts.push({ inlineData: imgObj });
        if (!savedReceiptDataUrl && imgObj.data && imgObj.data.length <= 900000) {
          savedReceiptDataUrl = `data:${imgObj.mimeType};base64,${imgObj.data}`;
        }
      }
    }
  }
  const promptText = rawText
    ? rawText
    : (userParts.length > 0 ? 'Hãy đọc hóa đơn / ảnh này: (1) trích xuất khoản chi tiêu vào transactions để đưa vào Hàng chờ Tab 1, (2) đối chiếu từng dòng sản phẩm trên hóa đơn với Kho Đồ dùng Tab 8 để cộng số lượng vào supplyUpdates (CHỈ dùng đúng ID có sẵn), (3) liệt kê các món chính trên hóa đơn chưa có trong Kho Đồ dùng vào unmatchedSupplies.' : '');
  if (!promptText && userParts.length === 0) return null;
  if (promptText) userParts.push({ text: promptText });

  const rawJson = await callGeminiWithFallback(apiKey, systemPrompt, userParts);
  if (!rawJson) return null;

  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (e) {
    const m = rawJson.match(/\{[\s\S]*\}/);
    if (!m) return null;
    parsed = JSON.parse(m[0]);
  }

  const actionNotes = [];

  // 0) Queue Business Orders (KD) to Tab 1 -> 📦 Mua hàng
  if (Array.isArray(parsed.businessOrders) && parsed.businessOrders.length > 0) {
    const queuedOrders = [];
    for (let i = 0; i < parsed.businessOrders.length; i++) {
      const bo = parsed.businessOrders[i];
      if (!bo) continue;
      const w = matchWalletFromList(snap.wallets, bo.walletName || rawText);
      const boRawBody = [
        rawText,
        savedReceiptDataUrl ? `[RECEIPT_IMG]${savedReceiptDataUrl}[/RECEIPT_IMG]` : ''
      ].filter(Boolean).join('\n') || 'Ảnh hóa đơn Kinh doanh Messenger';
      const qBo = await insertQueuedBusinessOrder(sql, {
        shop: bo.shop || 'Mua hàng KD',
        amount: bo.total_amount || 0,
        wallet: w,
        items: bo.items || [],
        orderDate: bo.order_date || '',
        rawText: boRawBody,
        mid,
        idx: i
      });
      if (qBo) queuedOrders.push(qBo);
    }
    if (queuedOrders.length > 0) {
      const boLines = queuedOrders.map(o => {
        const itemListStr = (o.items || []).map(it => `  - ${it.name} ×${it.qty}${it.price > 0 ? ` (${it.price.toLocaleString('en-US')} ¥)` : ''}`).join('\n');
        return `• ${o.shop}: ${o.amount.toLocaleString('en-US')} ¥ (${o.walletName})${itemListStr ? '\n' + itemListStr : ''}`;
      });
      actionNotes.push(`📦 Đã đẩy ${queuedOrders.length} đơn Kinh doanh vào Tab 1 → Mua hàng:\n${boLines.join('\n')}`);
    }
  }

  // 1) Queue transactions to Tab 1 (bỏ qua nếu đang ở chế độ KD thuần đã đẩy businessOrders)
  if (modeUpper !== 'KD' && Array.isArray(parsed.transactions) && parsed.transactions.length > 0) {
    const queued = [];
    for (let i = 0; i < parsed.transactions.length; i++) {
      const tx = parsed.transactions[i];
      const w = matchWalletFromList(snap.wallets, tx.walletName || rawText);
      const txRawBody = [
        rawText,
        tx.note ? `Chi tiết bill: ${tx.note}` : '',
        savedReceiptDataUrl ? `[RECEIPT_IMG]${savedReceiptDataUrl}[/RECEIPT_IMG]` : ''
      ].filter(Boolean).join('\n') || 'Ảnh hóa đơn Messenger';
      const q = await insertQueuedTx(sql, {
        desc: String(tx.desc || rawText || 'Hóa đơn siêu thị').trim(),
        amount: Number(tx.amount || 0),
        direction: tx.direction || 'OUT',
        wallet: w,
        rawText: txRawBody,
        mid,
        idx: i
      });
      if (q) queued.push(q);
    }
    if (queued.length > 0) {
      const txLines = queued.map(q => `• ${q.desc}: ${q.direction === 'IN' ? '+' : '-'}${q.amount.toLocaleString('en-US')} ¥ (${q.walletName})`);
      actionNotes.push(`📩 Đã đưa ${queued.length} khoản vào Hàng chờ Tab 1:\n${txLines.join('\n')}`);
    }
  }

  // 2) Add checklist items to Tab 8
  if (Array.isArray(parsed.checklistItems) && parsed.checklistItems.length > 0) {
    const resCl = await addItemsToChecklist(sql, parsed.checklistItems);
    if (resCl.added.length > 0) {
      actionNotes.push(`🛒 Đã thêm vào Checklist Tab 8: ${resCl.added.join(', ')} (Tổng: ${resCl.totalUnchecked} món)`);
    }
  }

  // 2b) Xử lý Đồ dùng Tab 8:
  // - Dùng bớt / Báo hết (delta < 0 hoặc setQty = 0) -> trừ trực tiếp trong Kho Đồ dùng Tab 8
  // - Hàng mới mua (delta > 0 hoặc unmatchedSupplies) -> đẩy vào HÀNG CHỜ "🧴 Đồ dùng" (Tab 1 → Thông báo) để chủ nhân duyệt Vào kho hay Dùng luôn!
  const consumeUpdates = (Array.isArray(parsed.supplyUpdates) ? parsed.supplyUpdates : [])
    .filter(u => u && ((u.setQty !== null && u.setQty !== undefined && u.setQty !== '') || Number(u.delta || 0) < 0));
  const boughtMatched = (Array.isArray(parsed.supplyUpdates) ? parsed.supplyUpdates : [])
    .filter(u => u && (u.setQty === null || u.setQty === undefined || u.setQty === '') && Number(u.delta || 0) > 0);

  if (consumeUpdates.length > 0) {
    const consumed = await applySupplyUpdates(sql, consumeUpdates, snap.supplies);
    if (consumed.length > 0) {
      const supLines = consumed.map(u => `• ${u.name}: ${u.oldQty} → ${u.newQty} (${u.delta})`);
      actionNotes.push(`📦 Đã cập nhật Kho Đồ dùng (Tab 8):\n${supLines.join('\n')}`);
    }
  }

  const toQueueSupplies = [];
  if (modeUpper !== 'KD' && modeUpper !== 'EXPENSE') {
    const supById = new Map();
    (snap.supplies || []).forEach(s => { if (s && s.id != null) supById.set(Number(s.id), s); });
    for (const u of boughtMatched) {
      const obj = supById.get(Number(u.id));
      if (!obj) continue;
      toQueueSupplies.push({
        name: obj.name,
        matchedSupplyId: obj.id,
        qty: Math.max(1, Math.round(Number(u.delta || 1))),
        category: obj.category || 'Khác',
        note: imageUrls.length > 0 ? 'Từ ảnh hóa đơn Messenger' : 'Từ tin nhắn Messenger'
      });
    }
    // Chỉ đẩy các món chưa có trong Tab 8 vào hàng chờ Đồ dùng khi người dùng gắn rõ chế độ ĐỒ (hoặc nhắn chữ không phải bill lạ)
    if (modeUpper === 'SUPPLY' && Array.isArray(parsed.unmatchedSupplies) && parsed.unmatchedSupplies.length > 0) {
      for (const rawU of parsed.unmatchedSupplies.slice(0, 12)) {
        const s = String(rawU || '').trim();
        if (!s) continue;
        const qm = s.match(/(?:^|\s)(\d+)\s*$/);
        const qty = qm ? parseInt(qm[1], 10) : 1;
        const cleanName = qm ? s.slice(0, qm.index).trim() : s;
        if (!cleanName) continue;
        toQueueSupplies.push({
          name: cleanName,
          matchedSupplyId: null,
          qty,
          category: 'Khác',
          note: imageUrls.length > 0 ? 'Từ ảnh hóa đơn Messenger' : 'Từ tin nhắn Messenger'
        });
      }
    }
  }
  if (toQueueSupplies.length > 0) {
    const queuedSup = await queuePendingSupplyItems(sql, toQueueSupplies, snap.supplies, imageUrls.length > 0 ? 'RECEIPT' : 'MESSENGER');
    if (queuedSup.length > 0) {
      const qLines = queuedSup.map(q => `• ${q.name} (x${q.qty})${q.matchedName ? ' ✓ khớp kho' : ' · món mới'}`);
      actionNotes.push(`🧴 Đã đưa ${queuedSup.length} món vào hàng chờ Đồ dùng (Tab 1 → Thông báo):\n${qLines.join('\n')}\n👉 Vào App bấm "Vào kho" hoặc "Dùng luôn" nhé!`);
    }
  }

  // 2d) Auto check-off bought items in Tab 8 Checklist
  if (Array.isArray(parsed.checkOffChecklist) && parsed.checkOffChecklist.length > 0) {
    const checkedOff = await markChecklistItemsDone(sql, parsed.checkOffChecklist);
    if (checkedOff.length > 0) {
      actionNotes.push(`☑️ Đã tích xong trong Checklist: ${checkedOff.join(', ')}`);
    }
  }

  // 3) Save new memory rule
  const newRule = String(parsed.newMemoryRule || '').trim();
  if (newRule) {
    await ensureMemoryTable(sql);
    await sql`INSERT INTO fb_bot_memory (rule) VALUES (${newRule})`.catch(() => {});
    actionNotes.push(`🧠 Đã ghi nhớ quy tắc mới: "${newRule}"`);
  }

  // 4) Delete memory rule if requested
  const delId = parseInt(parsed.deleteMemoryId || 0, 10);
  if (delId > 0) {
    await sql`DELETE FROM fb_bot_memory WHERE id = ${delId}`.catch(() => {});
    actionNotes.push(`🗑️ Đã xóa quy tắc #${delId}`);
  }

  // 5) Export debt report PNG image directly to Messenger
  const expCard = parsed.exportDebtCard;
  if (expCard && String(expCard.partner || '').trim() && psid) {
    const pName = String(expCard.partner).trim();
    const pMode = ['since_checkpoint', 'active', 'all'].includes(String(expCard.mode || '').toLowerCase())
      ? String(expCard.mode).toLowerCase()
      : 'since_checkpoint';
    const wKey = String(process.env.WIDGET_API_KEY || 'kian2026widget').trim();
    const imgUrl = `https://qlytaichinh.vercel.app/api/debt-card?partner=${encodeURIComponent(pName)}&mode=${encodeURIComponent(pMode)}&key=${encodeURIComponent(wKey)}&t=${Date.now()}`;
    const sentOk = await sendFbImage(psid, imgUrl);
    if (sentOk) {
      actionNotes.push(`📸 Đã xuất hình ảnh công nợ **${pName}** (${pMode === 'since_checkpoint' ? 'từ mốc chốt gần nhất' : (pMode === 'all' ? 'toàn bộ lịch sử' : 'đang nợ')})`);
    } else {
      actionNotes.push(`⚠️ Không gửi được ảnh công nợ ${pName} qua Messenger, anh/chị xem trực tiếp tại: ${imgUrl}`);
    }
  }

  const aiReply = String(parsed.reply || '').trim();
  if (actionNotes.length > 0) {
    return aiReply ? `${actionNotes.join('\n\n')}\n\n💬 ${aiReply}` : actionNotes.join('\n\n');
  }
  return aiReply || null;
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    const mode = req.query?.['hub.mode'];
    const token = req.query?.['hub.verify_token'];
    const challenge = req.query?.['hub.challenge'];
    const expected = String(process.env.FB_VERIFY_TOKEN || 'kian2026fb').trim();
    if (mode === 'subscribe' && token === expected) {
      res.setHeader('Content-Type', 'text/plain');
      return res.status(200).send(String(challenge || 'OK'));
    }
    return res.status(403).send('Forbidden');
  }

  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  const body = req.body || {};
  console.log('[fb-webhook] POST received:', body.object, 'entries:', Array.isArray(body.entry) ? body.entry.length : 0);
  if (body.object !== 'page') return res.status(200).send('IGNORED');

  const dbUrl = process.env.KIAN_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) return res.status(200).send('NO_DB');

  const allowedRaw = String(process.env.FB_ALLOWED_PSIDS || '').trim();
  const allowedSet = allowedRaw
    ? new Set(allowedRaw.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean))
    : null;

  const sql = neon(dbUrl);

  try {
    const entries = Array.isArray(body.entry) ? body.entry : [];
    for (const entry of entries) {
      const events = Array.isArray(entry.messaging) ? entry.messaging : [];
      for (const ev of events) {
        const psid = ev?.sender?.id;
        const msg = ev?.message;
        if (!psid || !msg || msg.is_echo) continue;

        const text = String(msg.text || '').trim();
        const imageUrls = Array.isArray(msg.attachments)
          ? msg.attachments.filter(a => a && a.type === 'image' && a.payload && a.payload.url).map(a => a.payload.url)
          : [];
        if (!text && imageUrls.length === 0) continue;
        const norm = normText(text);

        if (norm === 'id' || norm === 'psid' || norm === 'myid') {
          await sendFbMessage(psid, `🔑 Facebook PSID của bạn:\n${psid}`);
          continue;
        }
        if (allowedSet && !allowedSet.has(psid)) continue;

        // Lưu thời gian tương tác gần nhất để Cron tự động gửi nhắc nhở (trong khung 24h của Messenger)
        sql`
          CREATE TABLE IF NOT EXISTS fb_bot_subscribers (
            psid TEXT PRIMARY KEY,
            last_seen TIMESTAMPTZ DEFAULT NOW()
          )
        `.then(() => sql`
          INSERT INTO fb_bot_subscribers (psid, last_seen)
          VALUES (${psid}, NOW())
          ON CONFLICT (psid) DO UPDATE SET last_seen = NOW()
        `).catch(() => {});

        let reply = '';

        if (norm === 'nhac nho' || norm === 'viec can lam' || norm === 'can duyet' || norm === 'tat toan') {
          const rem = await buildReminderText(sql);
          reply = rem.text;
        } else if (/\b(cvv|csv|cvc|so the|ma bao mat|ngay het han|han the|mat khau|pin the|thong tin the)\b/.test(norm)) {
          reply = '🔒 Vì lý do bảo mật, Bot không hiển thị số thẻ, mã CVV/CSV, ngày hết hạn hay mật khẩu qua Messenger.\n👉 Anh/chị vui lòng vào trực tiếp Web App để kiểm tra an toàn:\nhttps://qlytaichinh.vercel.app';
        } else if (norm === 'help' || norm === '?' || norm === 'huong dan' || norm === 'lenh' || norm === 'tu khoa') {
          reply = [
            '🤖 BẢNG 5 TỪ KHÓA CHATBOT KIAN',
            '• kd — Mua hàng Kinh doanh (gửi "kd" + ảnh bill hoặc "kd" trước rồi gửi ảnh sau)',
            '• đồ — Nhập kho Đồ dùng + ghi chi tiền (gửi "đồ" + ảnh bill hoặc nhắn kèm tiền)',
            '• chi — Chỉ ghi tiền chi ("chi ăn trưa 1200 resona" hoặc "chi" + ảnh bill)',
            '• thu — Chỉ ghi tiền thu ("thu Tuấn Anh trả nợ 1man2")',
            '• kho — Quản lý kho & checklist:',
            '   - kho dùng giấy vệ sinh 1',
            '   - kho hết dầu gội',
            '   - kho tạo cá tai 1kg',
            '   - kho thêm hành, thịt bò',
            '   - kho checklist',
            '• Khác: "tq" (tổng quan) | "nhắc nhở" | "lệnh" (xem lại bảng này)'
          ].join('\n');
        } else if (imageUrls.length === 0 && (norm === 'kd' || norm === 'kinh doanh' || norm === 'nhap hang')) {
          await setPendingBotMode(sql, psid, 'KD');
          reply = '📦 Đã bật chế độ KINH DOANH (3 phút).\n👉 Gửi ảnh hóa đơn nhập hàng ngay bây giờ để bot đẩy thẳng vào Tab 1 → 📦 Mua hàng nhé!';
        } else if (imageUrls.length === 0 && (norm === 'do' || norm === 'do dung')) {
          await setPendingBotMode(sql, psid, 'SUPPLY');
          reply = '🧴 Đã bật chế độ ĐỒ DÙNG GIA ĐÌNH (3 phút).\n👉 Gửi ảnh hóa đơn siêu thị ngay bây giờ để bot đẩy vào Tab 1 → 💳 Trừ tiền & 🧴 Đồ dùng nhé!';
        } else if (imageUrls.length === 0 && (norm === 'chi' || norm === 'thu')) {
          await setPendingBotMode(sql, psid, 'EXPENSE');
          reply = `💰 Đã bật chế độ ${norm === 'thu' ? 'THU' : 'CHI'} (3 phút).\n👉 Gửi ảnh hóa đơn ngay bây giờ để bot chỉ ghi tiền vào Tab 1 → 💳 Trừ tiền nhé!`;
        } else if (imageUrls.length > 0) {
          sendTypingOn(psid);
          let imgMode = '';
          if (/^(kd|kinh doanh|nhap hang|mua hang kd)\b/i.test(norm)) imgMode = 'KD';
          else if (/^(do|do dung|sieu thi|cho|di cho)\b/i.test(norm)) imgMode = 'SUPPLY';
          else if (/^(chi|thu)\b/i.test(norm)) imgMode = 'EXPENSE';
          else imgMode = await consumePendingBotMode(sql, psid);

          const snap = await loadKianSnapshot(sql);
          try {
            reply = await handleWithGeminiAI(sql, snap, text, msg.mid, imageUrls, psid, imgMode);
          } catch (aiErr) {
            console.error('[fb-webhook] Gemini vision error:', aiErr?.message || aiErr);
          }
          if (!reply) reply = '⚠️ Chưa đọc được ảnh hóa đơn này, anh/chị thử chụp rõ hơn hoặc nhắn kèm số tiền nhé!';
        } else if (/^(kd|kinh doanh|nhap hang)\s+/i.test(norm)) {
          sendTypingOn(psid);
          const snap = await loadKianSnapshot(sql);
          try {
            reply = await handleWithGeminiAI(sql, snap, text, msg.mid, [], psid, 'KD');
          } catch (aiErr) {
            console.error('[fb-webhook] Gemini KD text error:', aiErr?.message || aiErr);
          }
          if (!reply) reply = '⚠️ Chưa hiểu đơn kinh doanh này, anh/chị thử ghi rõ tên hàng, SL và giá nhé!';
        } else if (/^(do|do dung)\s+/i.test(norm)) {
          sendTypingOn(psid);
          const snap = await loadKianSnapshot(sql);
          try {
            reply = await handleWithGeminiAI(sql, snap, text, msg.mid, [], psid, 'SUPPLY');
          } catch (aiErr) {
            console.error('[fb-webhook] Gemini SUPPLY text error:', aiErr?.message || aiErr);
          }
          if (!reply) reply = '⚠️ Chưa đọc được món đồ dùng này, anh/chị thử ghi rõ tên món và số tiền nhé!';
        } else if (norm === 'kho' || norm === 'kho checklist' || norm === 'kho list' || norm === 'kho xem' || norm === 'di cho' || norm === 'list' || norm === 'checklist' || norm === 'can mua' || norm === 'list mua') {
          // Fast-path xem Checklist & kho sắp hết (~150ms)
          const [clRows, lowSupplies] = await Promise.all([
            sql`SELECT items FROM quick_checklist_state WHERE id = 'default' LIMIT 1`.catch(() => []),
            sql`SELECT name, COALESCE(current_qty, 0) AS current_qty, COALESCE(min_qty, 0) AS min_qty FROM supplies WHERE COALESCE(current_qty, 0) <= COALESCE(min_qty, 0) ORDER BY current_qty ASC, name ASC LIMIT 30`.catch(() => [])
          ]);
          const rawCl = (clRows && clRows[0] && Array.isArray(clRows[0].items)) ? clRows[0].items : [];
          const uncheckedCl = rawCl.filter(it => it && !it.checked && String(it.text || '').trim()).map(it => String(it.text).trim());
          reply = formatShoppingListFromSnap({ uncheckedCl, supplies: lowSupplies || [] });
        } else if (/^(?:kho\s+)?tao\s+/i.test(norm) && !/^(?:kho\s+)?tao\s+(quy tac|nhom|hu|vi)\b/i.test(norm)) {
          // Fast-path tạo mới (hoặc cộng thêm nếu đã có) món Đồ dùng Tab 8: "kho tạo cá tai 1kg", "tạo Giò bò 2, Bò viên 1"
          const bodyPart = text.replace(/^(?:kho\s+)?(?:tạo|tao)(?:\s+(?:đồ\s+dùng|do\s+dung))?\s+/i, '').trim();
          const chunks = bodyPart.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
          const doneLines = [];
          for (const ch of chunks) {
            const qtyMatch = ch.match(/(?:^|\s)(\d+)\s*$/);
            const qty = qtyMatch ? parseInt(qtyMatch[1], 10) : 1;
            const itemName = qtyMatch ? ch.slice(0, qtyMatch.index).trim() : ch;
            if (!itemName) continue;
            const resSup = await createOrIncrementSupply(sql, itemName, qty);
            if (resSup) {
              doneLines.push(resSup.existed
                ? `• ${resSup.name}: đã có sẵn, cộng ${resSup.oldQty} → ${resSup.newQty}`
                : `• ${resSup.name}: tạo mới (SL: ${resSup.newQty})`);
            }
          }
          reply = doneLines.length > 0
            ? `📦 Đã cập nhật Đồ dùng Tab 8:\n${doneLines.join('\n')}`
            : '⚠️ Bạn ghi kèm tên món nhé, VD: "kho tạo cá tai 1kg"';
        } else if (/^(?:kho\s+)?(them|cl|checklist)\s+/i.test(norm) && !parseAmountFromText(text)) {
          // Fast-path thêm checklist (~150ms): "kho thêm hành, thịt bò" hoặc "thêm hành, trứng"
          const itemsPart = text.replace(/^(?:kho\s+)?(?:thêm|them|cl|checklist)\s+/i, '').trim();
          const resCl = await addItemsToChecklist(sql, itemsPart);
          reply = resCl.added.length > 0
            ? `✅ Đã thêm ${resCl.added.length} món vào Checklist Tab 8:\n• ${resCl.added.join('\n• ')}\n📋 Tổng cần mua: ${resCl.totalUnchecked} món.`
            : `ℹ️ Các món đó đã có sẵn trong Checklist rồi (${resCl.totalUnchecked} món).`;
        } else if (/^kho\s+/i.test(norm)) {
          // Các lệnh quản lý kho còn lại: "kho dùng giấy vệ sinh 1", "kho hết dầu gội", "kho xài ..."
          sendTypingOn(psid);
          const snap = await loadKianSnapshot(sql);
          const cleanedKhoText = text.replace(/^kho\s+/i, '').trim();
          try {
            reply = await handleWithGeminiAI(sql, snap, cleanedKhoText, msg.mid, [], psid, '');
          } catch (aiErr) {
            console.error('[fb-webhook] Gemini KHO error:', aiErr?.message || aiErr);
          }
          if (!reply) reply = '⚠️ Chưa hiểu lệnh kho này, thử: "kho dùng giấy vệ sinh 1" hoặc "kho hết dầu gội" nhé!';
        } else if (norm === 'bo nho' || norm === 'memory' || norm === 'quy tac') {
          await ensureMemoryTable(sql);
          const mems = await sql`SELECT id, rule FROM fb_bot_memory ORDER BY id ASC LIMIT 30`.catch(() => []);
          reply = mems.length === 0
            ? '🧠 Bộ nhớ Bot hiện đang trống.\n💡 Thử nhắn: "nhớ nhé: cứ nói chít là Sinh hoạt - Đồ ăn Chít, ví Resona"'
            : '🧠 QUY TẮC BOT ĐANG NHỚ:\n' + mems.map(m => `#${m.id}. ${m.rule}`).join('\n') + '\n\n(Nhắn "xóa quy tắc #1" để gỡ)';
        } else if (norm === 'tq' || norm === 'tong quan' || norm === 'bao cao' || norm === 'so du') {
          sendTypingOn(psid);
          const snap = await loadKianSnapshot(sql);
          reply = formatSummaryFromSnap(snap);
        } else {
          // Kiểm tra Fast-path: 1 khoản chi/thu ngắn gọn không có quy tắc phức tạp -> chạy siêu nhanh (~250ms, không chờ Gemini!)
          const parsedFast = parseAmountFromText(text);
          const isComplex = /[,;?\n]|\b(va|voi|nho|quy tac|xoa|bao nhieu|thieu|nau|con no|may|gi|da mua|nhap kho|do dung|het|dung|giay|dau|sua|trung|nuoc|bot|xa phong|kem|ban chai)\b/.test(norm) || text.length > 55;
          let handledFast = false;
          if (parsedFast && parsedFast.amount > 0 && !isComplex) {
            const [wallets, mems] = await Promise.all([
              sql`SELECT id, name, type FROM wallets WHERE is_deleted = false ORDER BY LENGTH(name) DESC`.catch(() => []),
              sql`SELECT id, rule FROM fb_bot_memory LIMIT 1`.catch(() => [])
            ]);
            // Nếu chưa có bộ nhớ tùy chỉnh cần AI diễn giải -> xử lý tức thì 0.25 giây!
            if (!mems || mems.length === 0) {
              const isSelfPayOut = /^(minh tra|tra cho|chuyen cho|chi tra|tra tien cho|tra no cho)\b/.test(norm);
              const isThu = !isSelfPayOut && (/^(thu|nhan|hoan tien)\b/.test(norm) || /\b(tra tien|tra no|dong quy|ck cho minh|hoan tien|nhan tien)\b/.test(norm));
              const w = matchWalletFromList(wallets, text);
              let desc = text.replace(parsedFast.matched, ' ').replace(/^(chi|thu)\s+/i, '').replace(/\s+/g, ' ').trim();
              if (!desc) desc = isThu ? 'Khoản thu Messenger' : 'Chi tiêu Messenger';
              const q = await insertQueuedTx(sql, { desc, amount: parsedFast.amount, direction: isThu ? 'IN' : 'OUT', wallet: w, rawText: text, mid: msg.mid });
              reply = `📩 Đã đẩy vào Hàng chờ Tab 1:\n• ${q.desc}: ${q.direction === 'IN' ? '+' : '-'}${q.amount.toLocaleString('en-US')} ¥ (${q.walletName})\n👉 Rảnh vào App → Tab 1 bấm duyệt nhé!`;
              handledFast = true;
            }
          }

          if (!handledFast) {
            sendTypingOn(psid);
            const snap = await loadKianSnapshot(sql);
            try {
              reply = await handleWithGeminiAI(sql, snap, text, msg.mid, [], psid);
            } catch (aiErr) {
              console.error('[fb-webhook] Gemini fallback:', aiErr?.message || aiErr);
            }
            if (!reply) {
              if (parsedFast && parsedFast.amount > 0) {
                const isSelfPayOut = /^(minh tra|tra cho|chuyen cho|chi tra|tra tien cho|tra no cho)\b/.test(norm);
              const isThu = !isSelfPayOut && (/^(thu|nhan|hoan tien)\b/.test(norm) || /\b(tra tien|tra no|dong quy|ck cho minh|hoan tien|nhan tien)\b/.test(norm));
                const w = matchWalletFromList(snap.wallets, text);
                let desc = text.replace(parsedFast.matched, ' ').replace(/^(chi|thu)\s+/i, '').replace(/\s+/g, ' ').trim();
                if (!desc) desc = isThu ? 'Khoản thu Messenger' : 'Chi tiêu Messenger';
                const q = await insertQueuedTx(sql, { desc, amount: parsedFast.amount, direction: isThu ? 'IN' : 'OUT', wallet: w, rawText: text, mid: msg.mid });
                reply = `📩 Đã đẩy vào Hàng chờ Tab 1:\n• ${q.desc}: ${q.direction === 'IN' ? '+' : '-'}${q.amount.toLocaleString('en-US')} ¥ (${q.walletName})\n👉 Rảnh vào App → Tab 1 bấm duyệt nhé!`;
              } else {
                reply = '🤔 Nhắn "help" để xem hướng dẫn hoặc nhắn kèm số tiền (VD: "đi chợ 3500").';
              }
            }
          }
        }

        if (reply) await sendFbMessage(psid, reply);
      }
    }
  } catch (err) {
    console.error('[fb-webhook]', err);
  }

  return res.status(200).send('EVENT_RECEIVED');
}
