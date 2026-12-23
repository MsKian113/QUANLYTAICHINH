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

function fmtYen(n, withPlus = false) {
  const num = Math.round(Number(n || 0));
  const sign = num > 0 && withPlus ? '+' : (num < 0 ? '-' : '');
  return `${sign}${Math.abs(num).toLocaleString('en-US')} ¥`;
}

function isDateInMonth(dateVal, targetYear, targetMonth) {
  const s = String(dateVal || '').trim();
  if (!s) return false;
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    return parseInt(iso[1], 10) === targetYear && parseInt(iso[2], 10) === targetMonth;
  }
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (dmy) {
    let y = parseInt(dmy[3], 10);
    if (y < 100) y += 2000;
    return y === targetYear && parseInt(dmy[2], 10) === targetMonth;
  }
  return false;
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

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=180');

  const expectedKey = String(process.env.WIDGET_API_KEY || 'kian2026widget').trim();
  const providedKey = String(req.query?.key || req.headers['x-widget-key'] || '').trim();
  if (!providedKey || providedKey !== expectedKey) {
    return res.status(401).json({ success: false, message: 'Unauthorized: invalid widget key' });
  }

  const dbUrl = process.env.KIAN_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) {
    return res.status(500).json({ success: false, message: 'Missing KIAN_DATABASE_URL' });
  }

  try {
    const sql = neon(dbUrl);
    const jst = getJstNow();
    const ymDash = `${jst.ym}%`;
    const ymSlash = `${jst.year}/${String(jst.month).padStart(2, '0')}%`;
    const dmySlash = `%/${String(jst.month).padStart(2, '0')}/${jst.year}%`;

    const [wallets, famRows, catRows, debtRows, pendingEmailRes] = await Promise.all([
      sql`
        SELECT type, COALESCE(current_balance, 0) AS current_balance, COALESCE(debt, 0) AS debt
        FROM wallets
        WHERE is_deleted = false
      `.catch(() => []),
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
      `.catch(() => [{ cnt: 0 }])
    ]);

    // 1. Wallets summary
    let cashBankTotal = 0;
    let creditDebtTotal = 0;
    (wallets || []).forEach(w => {
      const t = String(w.type || '').toUpperCase();
      if (t === 'CASH' || t === 'DEBIT' || t === 'BANK') {
        cashBankTotal += Number(w.current_balance || 0);
      } else if (t === 'CREDIT') {
        creditDebtTotal += Number(w.debt || 0);
      }
    });

    // 2. Family income / expense for current JST month
    const catById = new Map();
    (catRows || []).forEach(c => {
      if (c && c.id != null) catById.set(String(c.id), String(c.name || ''));
    });

    let monthIncome = 0;
    let monthExpense = 0;
    (famRows || []).forEach(row => {
      if (!isDateInMonth(row.date, jst.year, jst.month)) return;
      const idStr = String(row.id || '').toUpperCase();
      const content = String(row.content || '');
      const note = String(row.note || '');
      const huName = catById.get(String(row.hu_id || row.hu || '')) || String(row.hu || '');
      const huNorm = normText(huName);
      const cNorm = normText(content);
      const nNorm = normText(note);

      if (
        idStr.startsWith('SETL_') ||
        idStr.startsWith('TRF_') ||
        cNorm.includes('tat toan the:') ||
        cNorm.includes('[tat toan') ||
        cNorm.includes('chuyen tien:') ||
        cNorm.includes('chot so du') ||
        cNorm.includes('[ung ho nhom]') ||
        cNorm.startsWith('dieu chinh hu tu ') ||
        nNorm.includes('chuyen hu (cong)') ||
        nNorm.includes('[ung ho nhom]') ||
        huNorm.includes('ck noi bo') ||
        huNorm.includes('tat toan the') ||
        huNorm.includes('cong no') ||
        huNorm.includes('ung cho nhom')
      ) {
        return;
      }

      const amt = Number(row.amount || 0);
      const loai = normText(row.type);
      if (loai === 'thu' || loai === 'khoan thu' || loai === 'thu nhap' || loai.startsWith('thu')) {
        monthIncome += amt;
      } else {
        monthExpense += amt;
      }
    });
    const monthNet = monthIncome - monthExpense;

    // 3. Debts & Quỹ 21 summary
    const q21Norm = 'quy 21';
    const f1Norm = '1f';
    let totalReceivable = 0;
    let totalPayable = 0;
    let q21In = 0;
    let q21Out = 0;
    const q21Done = { fam: false, f1: false, loan: false, net: false };

    (debtRows || []).forEach(d => {
      const st = String(d.status || '').toUpperCase();
      const rem = Math.max(0, Number(d.remaining_debt ?? d.amount ?? 0));
      const loai = String(d.type || '').toUpperCase();
      const isPay = loai === 'TRA' || loai === 'DI_VAY';
      const resolvedP = catById.get(String(d.partner_id || '')) || catById.get(String(d.name || '')) || String(d.name || '').trim();
      const pNorm = normText(resolvedP);
      const cNorm = normText(`${d.content || ''} ${d.note || ''}`);
      const isThisMonth = isDateInMonth(d.date, jst.year, jst.month) || cNorm.includes(`t${jst.month}/${jst.year}`);

      if (rem > 0 && !st.includes('DA_TRA') && !st.includes('THANH_TOAN')) {
        if (isPay) totalPayable += rem;
        else totalReceivable += rem;
      }

      if (pNorm === q21Norm) {
        if (isPay) q21In += rem;
        else q21Out += rem;
      }

      if (isThisMonth) {
        if (pNorm === q21Norm) {
          if (isPay) {
            if (cNorm.includes(f1Norm) || cNorm.includes('nha 1f')) q21Done.f1 = true;
            else q21Done.fam = true;
          } else {
            if (/(loan|住宅|ローン|nha )/.test(cNorm)) q21Done.loan = true;
            if (/(internet|mang|wifi|wi-fi|光|nuro|softbank|docomo|jcom)/.test(cNorm)) q21Done.net = true;
          }
        } else if (pNorm === f1Norm) {
          if (!isPay && (cNorm.includes(q21Norm) || cNorm.includes('loan'))) q21Done.f1 = true;
        }
      }
    });

    const q21Balance = q21In - q21Out;
    const q21Missing = [];
    if (!q21Done.fam) q21Missing.push('Nhà mình');
    if (!q21Done.f1) q21Missing.push('1F');
    if (!q21Done.loan) q21Missing.push('Loan');
    if (!q21Done.net) q21Missing.push('Internet');

    const pendingEmails = Number((pendingEmailRes && pendingEmailRes[0] && pendingEmailRes[0].cnt) || 0);

    const payload = {
      success: true,
      updatedAt: jst.timeStr,
      monthLabel: jst.label,
      wallets: {
        cashBank: Math.round(cashBankTotal),
        creditDebt: Math.round(creditDebtTotal)
      },
      family: {
        income: Math.round(monthIncome),
        expense: Math.round(monthExpense),
        net: Math.round(monthNet)
      },
      debts: {
        receivable: Math.round(totalReceivable),
        payable: Math.round(totalPayable),
        net: Math.round(totalReceivable - totalPayable)
      },
      quy21: {
        balance: Math.round(q21Balance),
        totalIn: Math.round(q21In),
        totalOut: Math.round(q21Out),
        missingCount: q21Missing.length,
        missingItems: q21Missing
      },
      pendingEmails
    };

    const fmt = String(req.query?.format || 'text').toLowerCase();
    if (fmt === 'json') {
      return res.status(200).json(payload);
    }

    const q21StatusText = q21Missing.length === 0
      ? '✅ Đủ 4/4 khoản'
      : `⏳ Thiếu ${q21Missing.length}: ${q21Missing.join(', ')}`;

    const lines = [
      `📊 TỔNG QUAN KIAN (${jst.label})`,
      `💰 Tiền mặt & NH: ${fmtYen(cashBankTotal)}`,
      creditDebtTotal > 0 ? `💳 Dư nợ thẻ: ${fmtYen(creditDebtTotal)}` : null,
      `🟢 Thu tháng: ${fmtYen(monthIncome, true)}`,
      `🔴 Chi tháng: -${Math.round(monthExpense).toLocaleString('en-US')} ¥`,
      `📈 Dư ròng: ${fmtYen(monthNet, true)}`,
      `🏠 Quỹ 21: ${fmtYen(q21Balance, true)} (${q21StatusText})`,
      `🤝 Công nợ ròng: ${fmtYen(totalReceivable - totalPayable, true)}`,
      `📩 Mail chờ duyệt: ${pendingEmails} mail`,
      `🕒 Cập nhật: ${jst.timeStr}`
    ].filter(Boolean);

    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.status(200).send(lines.join('\n'));
  } catch (err) {
    return res.status(500).json({ success: false, message: err?.message || 'Internal error' });
  }
}
