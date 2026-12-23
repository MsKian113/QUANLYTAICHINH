import { neon } from '@neondatabase/serverless';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

let cachedFonts = null;

async function getVietnameseFonts() {
  if (cachedFonts) return cachedFonts;
  const loadFont = async (url) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error('Font fetch failed: ' + r.status);
    return await r.arrayBuffer();
  };
  const [regular, bold] = await Promise.all([
    loadFont('https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/bevietnampro/BeVietnamPro-Regular.ttf'),
    loadFont('https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/bevietnampro/BeVietnamPro-Bold.ttf')
  ]);
  cachedFonts = [
    { name: 'Be Vietnam Pro', data: regular, weight: 400, style: 'normal' },
    { name: 'Be Vietnam Pro', data: bold, weight: 700, style: 'normal' }
  ];
  return cachedFonts;
}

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

function getInitials(str) {
  return normText(str)
    .split(' ')
    .filter(Boolean)
    .map(w => w[0])
    .join('');
}

function formatDateIso(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (dmy) {
    let y = parseInt(dmy[3], 10);
    if (y < 100) y += 2000;
    return `${y}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return s.slice(0, 10);
}

function formatShortDDMM(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}` : String(isoDate || '').slice(0, 5);
}

function fmtSigned(n) {
  const num = Math.round(Number(n || 0));
  if (num > 0) return `+${num.toLocaleString('en-US')}`;
  if (num < 0) return `-${Math.abs(num).toLocaleString('en-US')}`;
  return '0';
}

function getJstTodayIso() {
  const now = new Date();
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const y = jst.getUTCFullYear();
  const m = String(jst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(jst.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isDebtLocked(d) {
  const st = String(d.status || '').toUpperCase();
  return st === 'DA_CHOT' || st === 'CHOT_SO' || st === 'LOCKED' || st.includes('ĐÃ CHỐT') || st.includes('DA CHOT');
}

function isDebtCheckpoint(d) {
  return String(d.id || '').startsWith('CN_CP_') || String(d.content || '').includes('Mốc nợ chốt');
}

function isDebtDone(d) {
  const st = String(d.status || '').toUpperCase();
  const rem = Math.max(0, Number(d.remaining_debt ?? d.amount ?? 0));
  return rem <= 0 || st.includes('DA_TRA') || st.includes('THANH_TOAN');
}

function matchPartnerName(query, allNames) {
  const qNorm = normText(query);
  if (!qNorm) return null;
  let found = allNames.find(n => normText(n) === qNorm);
  if (found) return found;
  found = allNames.find(n => getInitials(n) === qNorm);
  if (found) return found;
  found = allNames.find(n => normText(n).includes(qNorm) || qNorm.includes(normText(n)));
  return found || null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');

  const expectedKey = String(process.env.WIDGET_API_KEY || 'kian2026widget').trim();
  const providedKey = String(req.query?.key || '').trim();
  if (!providedKey || providedKey !== expectedKey) {
    return res.status(401).send('Unauthorized');
  }

  const partnerQuery = String(req.query?.partner || '').trim();
  const mode = String(req.query?.mode || 'since_checkpoint').toLowerCase();
  if (!partnerQuery) return res.status(400).send('Missing partner parameter');

  const dbUrl = process.env.KIAN_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) return res.status(500).send('Missing DB URL');

  try {
    const sql = neon(dbUrl);
    const [catRows, debtRows, fonts] = await Promise.all([
      sql`SELECT id, name FROM categories`.catch(() => []),
      sql`
        SELECT id, CAST(date AS TEXT) AS date, name, partner_id, content,
               COALESCE(amount, 0) AS amount,
               COALESCE(remaining_debt, amount, 0) AS remaining_debt,
               type, status, note
        FROM debts
        ORDER BY id ASC
      `.catch(() => []),
      getVietnameseFonts()
    ]);

    const catById = new Map();
    (catRows || []).forEach(c => { if (c && c.id != null) catById.set(String(c.id), String(c.name || '')); });

    const enriched = (debtRows || []).map(d => {
      const resolvedP = catById.get(String(d.partner_id || ''))
        || catById.get(String(d.name || ''))
        || String(d.name || '').trim();
      return {
        ...d,
        partnerName: String(resolvedP || '').trim(),
        isoDate: formatDateIso(d.date),
        rem: Math.max(0, Number(d.remaining_debt ?? d.amount ?? 0)),
        isPay: String(d.type || '').toUpperCase() === 'TRA' || String(d.type || '').toUpperCase() === 'DI_VAY',
        isCp: isDebtCheckpoint(d),
        isLocked: isDebtLocked(d),
        isDone: isDebtDone(d)
      };
    });

    const uniquePartners = Array.from(new Set(enriched.map(d => d.partnerName).filter(Boolean)));
    const matchedPartner = matchPartnerName(partnerQuery, uniquePartners);
    if (!matchedPartner) return res.status(404).send(`Not found partner: ${partnerQuery}`);

    const pNorm = normText(matchedPartner);
    const partnerRows = enriched
      .filter(d => normText(d.partnerName) === pNorm)
      .sort((a, b) => (a.isoDate || '').localeCompare(b.isoDate || '') || String(a.id).localeCompare(String(b.id)));

    let selectedRows = [];
    if (mode === 'since_checkpoint') {
      const cpRows = partnerRows.filter(d => d.isCp);
      const latestCp = cpRows.length > 0 ? cpRows[cpRows.length - 1] : null;
      if (latestCp) {
        selectedRows = partnerRows.filter(d => {
          if (String(d.id) === String(latestCp.id)) return true;
          if (d.isDone || d.isLocked) return false;
          return !d.isCp;
        });
      } else {
        selectedRows = partnerRows.filter(d => !d.isDone);
      }
    } else if (mode === 'all') {
      selectedRows = partnerRows.slice(-30);
    } else {
      selectedRows = partnerRows.filter(d => !d.isDone);
    }

    // Compute running balance & totals (matching Tab 4 exact logic)
    let totalRec = 0;
    let totalPay = 0;
    let runningNet = 0;
    const rowsWithBalance = selectedRows.map(r => {
      const val = r.isDone ? Number(r.amount || 0) : r.rem;
      if (r.isPay) {
        totalPay += val;
        runningNet -= val;
      } else {
        totalRec += val;
        runningNet += val;
      }
      return { ...r, displayVal: val, runningNet };
    });

    const netVal = totalRec - totalPay;
    const displayRows = rowsWithBalance.slice(-30);
    const hiddenCount = Math.max(0, rowsWithBalance.length - displayRows.length);

    // Exact Tab 4 portrait mobile card width: 390px logical (rendered at 2x = 780px Retina PNG!)
    const width = 390;

    // Estimate dynamic height cleanly so multi-line descriptions never clip
    let estimatedRowsHeight = 0;
    displayRows.forEach(r => {
      const descLen = String(r.content || r.note || '').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').trim().length;
      const lines = Math.max(1, Math.ceil(descLen / 20));
      estimatedRowsHeight += 15 + lines * 14.5;
    });
    if (displayRows.length === 0) estimatedRowsHeight = 46;
    const height = Math.max(220, 168 + estimatedRowsHeight + (hiddenCount > 0 ? 24 : 0));

    const tableRows = displayRows.length > 0
      ? displayRows.map((r, idx) => {
          const signedAmt = r.isPay ? -r.displayVal : r.displayVal;
          const amtColor = r.isPay ? '#e11d48' : '#059669';
          const balColor = r.runningNet > 0 ? '#047857' : (r.runningNet < 0 ? '#be123c' : '#334155');
          const rowBg = r.isCp ? '#fef9c3' : (idx % 2 === 0 ? '#ffffff' : '#f0fdf4');
          const rawDesc = String(r.content || r.note || 'Khoản công nợ')
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
            .replace(/\s+/g, ' ')
            .trim();

          return {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                alignItems: 'center',
                padding: '7px 8px',
                backgroundColor: rowBg,
                borderTop: idx === 0 ? 'none' : '1px solid #e2e8f0',
                fontSize: 10.5,
                lineHeight: 1.35
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: { width: 42, color: '#475569', fontWeight: 700, fontSize: 10, flexShrink: 0 },
                    children: formatShortDDMM(r.isoDate)
                  }
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      flex: 1,
                      color: r.isCp ? '#854d0e' : '#1e293b',
                      fontWeight: r.isCp ? 700 : 400,
                      paddingRight: 6
                    },
                    children: rawDesc
                  }
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      width: 68,
                      textAlign: 'right',
                      fontWeight: 700,
                      color: amtColor,
                      fontSize: 10.5,
                      flexShrink: 0
                    },
                    children: fmtSigned(signedAmt)
                  }
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      width: 74,
                      textAlign: 'right',
                      fontWeight: 700,
                      color: balColor,
                      fontSize: 10.5,
                      flexShrink: 0
                    },
                    children: fmtSigned(r.runningNet)
                  }
                }
              ]
            }
          };
        })
      : [{
          type: 'div',
          props: {
            style: {
              display: 'flex',
              justifyContent: 'center',
              padding: '18px 10px',
              color: '#64748b',
              fontSize: 11
            },
            children: 'Không có khoản công nợ nào.'
          }
        }];

    const element = {
      type: 'div',
      props: {
        style: {
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#ffffff',
          fontFamily: 'Be Vietnam Pro',
          padding: 12
        },
        children: [
          // HEADER (giống hệt Tab 4: Tên đối tác bên trái màu xanh navy - Ngày bên phải)
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderBottom: '1.5px solid rgba(30, 58, 138, 0.2)',
                paddingBottom: 6,
                marginBottom: 8
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: 16,
                      fontWeight: 700,
                      color: '#1e3a8a',
                      textTransform: 'uppercase'
                    },
                    children: matchedPartner
                  }
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      fontSize: 11,
                      fontWeight: 700,
                      color: '#475569'
                    },
                    children: getJstTodayIso()
                  }
                }
              ]
            }
          },
          // TABLE (4 CỘT Y HỆT TAB 4: Ngày | Nội Dung | Số Tiền | Dư Nợ)
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                border: '1px solid rgba(30, 58, 138, 0.35)',
                borderRadius: 8,
                overflow: 'hidden',
                marginBottom: 8
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      alignItems: 'center',
                      backgroundColor: '#1e3a8a',
                      color: '#ffffff',
                      fontWeight: 700,
                      fontSize: 10,
                      padding: '6px 8px'
                    },
                    children: [
                      { type: 'div', props: { style: { width: 42 }, children: 'Ngày' } },
                      { type: 'div', props: { style: { flex: 1 }, children: 'Nội Dung' } },
                      { type: 'div', props: { style: { width: 68, textAlign: 'right' }, children: 'Số Tiền' } },
                      { type: 'div', props: { style: { width: 74, textAlign: 'right' }, children: 'Dư Nợ' } }
                    ]
                  }
                },
                ...(hiddenCount > 0 ? [{
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      justifyContent: 'center',
                      padding: '4px 8px',
                      backgroundColor: '#fffbeb',
                      color: '#92400e',
                      fontSize: 9.5,
                      borderBottom: '1px solid #fde68a'
                    },
                    children: `(Đã ẩn ${hiddenCount} dòng cũ hơn — tổng đã tính đủ)`
                  }
                }] : []),
                {
                  type: 'div',
                  props: {
                    style: { display: 'flex', flexDirection: 'column' },
                    children: tableRows
                  }
                }
              ]
            }
          },
          // SUMMARY BOX (Y HỆT TAB 4: Viền xanh navy 2px, Tổng Cần Thu / Tổng Cần Trả / Bù Trừ Tất Toán)
          {
            type: 'div',
            props: {
              style: {
                display: 'flex',
                flexDirection: 'column',
                border: '2px solid #1e3a8a',
                borderRadius: 12,
                padding: '8px 10px',
                backgroundColor: '#ffffff'
              },
              children: [
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 11,
                      fontWeight: 700,
                      color: '#1e293b',
                      marginBottom: 4
                    },
                    children: [
                      { type: 'div', props: { children: 'Tổng Cần Thu:' } },
                      { type: 'div', props: { style: { color: '#059669' }, children: `+${Math.round(totalRec).toLocaleString('en-US')} ¥` } }
                    ]
                  }
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 11,
                      fontWeight: 700,
                      color: '#1e293b',
                      marginBottom: 6
                    },
                    children: [
                      { type: 'div', props: { children: 'Tổng Cần Trả:' } },
                      { type: 'div', props: { style: { color: '#e11d48' }, children: `-${Math.round(totalPay).toLocaleString('en-US')} ¥` } }
                    ]
                  }
                },
                {
                  type: 'div',
                  props: {
                    style: {
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      borderTop: '1px solid #e2e8f0',
                      paddingTop: 6,
                      fontSize: 13,
                      fontWeight: 700,
                      color: '#1e3a8a'
                    },
                    children: [
                      { type: 'div', props: { children: 'Bù Trừ Tất Toán:' } },
                      {
                        type: 'div',
                        props: {
                          style: {
                            fontSize: 15,
                            color: netVal > 0 ? '#059669' : (netVal < 0 ? '#e11d48' : '#1e3a8a')
                          },
                          children: `${fmtSigned(netVal)} ¥`
                        }
                      }
                    ]
                  }
                }
              ]
            }
          }
        ]
      }
    };

    const svg = await satori(element, { width, height, fonts });
    // Render at 2x Retina (780px wide) for ultra-sharp mobile viewing
    const pngBuffer = new Resvg(svg, { fitTo: { mode: 'width', value: width * 2 } }).render().asPng();

    res.setHeader('Content-Type', 'image/png');
    return res.status(200).send(Buffer.from(pngBuffer));
  } catch (err) {
    console.error('[debt-card]', err);
    return res.status(500).send('Error generating debt card: ' + (err?.message || 'unknown'));
  }
}
