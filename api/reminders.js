import { neon } from '@neondatabase/serverless';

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

async function sendFbPush(psid, text) {
  const token = String(process.env.FB_PAGE_ACCESS_TOKEN || '').trim();
  if (!token || !psid || !text) return { ok: false, reason: 'missing_token_or_psid' };
  const url = `https://graph.facebook.com/v21.0/me/messages?access_token=${encodeURIComponent(token)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { id: psid },
      messaging_type: 'RESPONSE',
      message: { text: String(text).slice(0, 1950) }
    })
  });
  const body = await resp.text().catch(() => '');
  return { ok: resp.ok, status: resp.status, body: body.slice(0, 200) };
}

export async function buildReminderText(sql) {
  const jst = getJstNow();
  const ymDash = `${jst.ym}%`;
  const ymSlash = `${jst.year}/${String(jst.month).padStart(2, '0')}%`;
  const dmySlash = `%/${String(jst.month).padStart(2, '0')}/${jst.year}%`;

  const [pendingMails, creditCards, catRows, debtRows] = await Promise.all([
    sql`
      SELECT id, merchant, COALESCE(amount, 0) AS amount, direction, wallet_name, sender,
             COALESCE(email_type, 'BANK') AS email_type, COALESCE(folder, 'NGANHANG') AS folder
      FROM kian_email_sync_logs
      WHERE status = 'PENDING'
        AND (COALESCE(amount, 0) > 0 OR UPPER(COALESCE(email_type, 'BANK')) = 'ORDER' OR UPPER(COALESCE(folder, '')) = 'MUAHANG')
      ORDER BY id DESC
      LIMIT 10
    `.catch(() => []),
    sql`
      SELECT name, COALESCE(debt, 0) AS debt
      FROM wallets
      WHERE is_deleted = false AND UPPER(type) = 'CREDIT' AND COALESCE(debt, 0) > 0
      ORDER BY debt DESC
    `.catch(() => []),
    sql`SELECT id, name FROM categories`.catch(() => []),
    sql`
      SELECT CAST(date AS TEXT) AS date, name, partner_id, content, type, note
      FROM debts
      WHERE CAST(date AS TEXT) LIKE ${ymDash}
         OR CAST(date AS TEXT) LIKE ${ymSlash}
         OR CAST(date AS TEXT) LIKE ${dmySlash}
    `.catch(() => [])
  ]);

  const catById = new Map();
  (catRows || []).forEach(c => { if (c && c.id != null) catById.set(String(c.id), String(c.name || '')); });

  const q21Done = { fam: false, f1: false, loan: false, net: false };
  (debtRows || []).forEach(d => {
    const loai = String(d.type || '').toUpperCase();
    const isPay = loai === 'TRA' || loai === 'DI_VAY';
    const resolvedP = catById.get(String(d.partner_id || '')) || catById.get(String(d.name || '')) || String(d.name || '').trim();
    const pNorm = normText(resolvedP);
    const cNorm = normText(`${d.content || ''} ${d.note || ''}`);
    if (!isDateInMonth(d.date, jst.year, jst.month) && !cNorm.includes(`t${jst.month}/${jst.year}`)) return;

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
  });

  const q21Missing = [];
  if (!q21Done.fam) q21Missing.push('Nhà mình');
  if (!q21Done.f1) q21Missing.push('1F');
  if (!q21Done.loan) q21Missing.push('Loan');
  if (!q21Done.net) q21Missing.push('Internet');

  const sections = [];

  if (pendingMails && pendingMails.length > 0) {
    const topLines = pendingMails.slice(0, 4).map(m => {
      const sign = String(m.direction || 'OUT').toUpperCase() === 'IN' ? '+' : '-';
      const icon = String(m.sender || '').toUpperCase() === 'FACEBOOK_MESSENGER' ? '💬' : '📧';
      return `  ${icon} ${m.merchant || m.wallet_name || 'Giao dịch'}: ${sign}${Math.round(Number(m.amount || 0)).toLocaleString('en-US')} ¥`;
    });
    sections.push(`📩 Tab 1 có ${pendingMails.length} mục chờ duyệt:\n${topLines.join('\n')}${pendingMails.length > 4 ? `\n  ...và ${pendingMails.length - 4} mục khác` : ''}`);
  }

  if (creditCards && creditCards.length > 0) {
    const totalCredit = creditCards.reduce((s, c) => s + Number(c.debt || 0), 0);
    const cardLines = creditCards.slice(0, 5).map(c => `  • ${c.name}: ${Math.round(Number(c.debt || 0)).toLocaleString('en-US')} ¥`);
    sections.push(`💳 Thẻ Credit cần theo dõi tất toán (${Math.round(totalCredit).toLocaleString('en-US')} ¥):\n${cardLines.join('\n')}`);
  }

  if (q21Missing.length > 0) {
    sections.push(`🏠 Quỹ 21 (${jst.label}) chưa ghi ${q21Missing.length}/4 khoản:\n  ⏳ ${q21Missing.join(', ')}`);
  }

  if (sections.length === 0) {
    return { hasItems: false, text: `✅ Không có việc tài chính nào cần xử lý lúc này (${jst.timeStr})!` };
  }

  const fullText = [
    `🔔 NHẮC NHỞ TÀI CHÍNH (${jst.timeStr})`,
    ...sections,
    `👉 Mở app: https://qlytaichinh.vercel.app`
  ].join('\n\n');

  return { hasItems: true, text: fullText };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const isVercelCron = Boolean(req.headers['x-vercel-cron']);
  const expectedKey = String(process.env.WIDGET_API_KEY || 'kian2026widget').trim();
  const providedKey = String(req.query?.key || req.headers['x-widget-key'] || '').trim();
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const authHeader = String(req.headers['authorization'] || '').trim();
  const hasCronAuth = cronSecret && authHeader === `Bearer ${cronSecret}`;

  if (!isVercelCron && !hasCronAuth && (!providedKey || providedKey !== expectedKey)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const dbUrl = process.env.KIAN_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) return res.status(500).json({ success: false, message: 'Missing DB URL' });

  const sql = neon(dbUrl);
  try {
    const result = await buildReminderText(sql);

    if (String(req.query?.preview || '') === '1') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.status(200).send(result.text);
    }

    if (!result.hasItems && String(req.query?.force || '') !== '1') {
      return res.status(200).json({ success: true, sent: 0, message: 'No pending reminders' });
    }

    await sql`
      CREATE TABLE IF NOT EXISTS fb_bot_subscribers (
        psid TEXT PRIMARY KEY,
        last_seen TIMESTAMPTZ DEFAULT NOW()
      )
    `.catch(() => {});

    const subRows = await sql`
      SELECT psid FROM fb_bot_subscribers
      WHERE last_seen >= NOW() - INTERVAL '24 hours'
    `.catch(() => []);

    const targetPsids = new Set((subRows || []).map(r => String(r.psid || '').trim()).filter(Boolean));
    const allowedRaw = String(process.env.FB_ALLOWED_PSIDS || '').trim();
    if (allowedRaw && targetPsids.size === 0) {
      allowedRaw.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean).forEach(id => targetPsids.add(id));
    }

    const pushResults = [];
    for (const psid of targetPsids) {
      const r = await sendFbPush(psid, result.text);
      pushResults.push({ psid, ...r });
    }

    return res.status(200).json({
      success: true,
      hasItems: result.hasItems,
      sent: pushResults.filter(x => x.ok).length,
      results: pushResults
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Internal error' });
  }
}
