const portfolio = require('../scripts/alert-portfolio.json');

const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function fetchPluggyInvestments() {
  const clientId = String(process.env.PLUGGY_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.PLUGGY_CLIENT_SECRET || '').trim();
  const itemIds = String(process.env.PLUGGY_ITEM_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!clientId || !clientSecret || !itemIds.length) return null;

  try {
    const authRes = await fetch('https://api.pluggy.ai/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({ clientId, clientSecret })
    });
    const authJson = await authRes.json().catch(() => ({}));
    if (!authRes.ok || !authJson.apiKey) return null;

    const prevMap = new Map(portfolio.investments.map(i => [i.ticker, i]));
    const merged = new Map();
    await Promise.all(itemIds.map(async itemId => {
      const r = await fetch(`https://api.pluggy.ai/investments?itemId=${encodeURIComponent(itemId)}&pageSize=100`, {
        headers: { 'X-API-KEY': authJson.apiKey },
        signal: AbortSignal.timeout(6000)
      }).catch(() => null);
      if (!r || !r.ok) return;
      const j = await r.json().catch(() => ({}));
      for (const iv of j.results || []) {
        if ((iv.type !== 'EQUITY' && iv.type !== 'ETF') || !iv.code || Number(iv.quantity || 0) <= 0) continue;
        const ticker = String(iv.code).trim().toUpperCase();
        const qty = Math.round(Number(iv.quantity));
        if (merged.has(ticker)) {
          merged.get(ticker).qty += qty;
        } else {
          const old = prevMap.get(ticker);
          const kind = iv.type === 'ETF' ? 'ETF' : (iv.subtype === 'REAL_ESTATE_FUND' ? 'FII' : 'Ação');
          merged.set(ticker, {
            ticker,
            kind: old?.kind || kind,
            qty,
            avgPrice: old?.avgPrice || Number(iv.value || 0),
            targetPrice: old?.targetPrice ?? null,
            note: old?.note || ''
          });
        }
      }
    }));
    const list = [...merged.values()];
    return list.length ? list : null;
  } catch {
    return null;
  }
}

async function fetchYahooQuote(ticker) {
  const clean = String(ticker || '').trim().toUpperCase().replace(/[^A-Z0-9.]/g, '');
  const symbol = clean.includes('.') ? clean : `${clean}.SA`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1y&interval=1mo&events=div`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta || typeof meta.regularMarketPrice !== 'number') return null;
  const divs = Object.values(result?.events?.dividends || {}).reduce((s, d) => s + Number(d.amount || 0), 0);
  const price = meta.regularMarketPrice;
  const dyPct = price > 0 ? (divs / price) * 100 : 0;
  const bazinPrice = divs > 0 ? divs / 0.06 : null;
  return {
    ticker: clean,
    price: Number(price.toFixed(2)),
    low52: typeof meta.fiftyTwoWeekLow === 'number' ? Number(meta.fiftyTwoWeekLow.toFixed(2)) : null,
    high52: typeof meta.fiftyTwoWeekHigh === 'number' ? Number(meta.fiftyTwoWeekHigh.toFixed(2)) : null,
    dyPct: Number(dyPct.toFixed(2)),
    bazinPrice: bazinPrice != null ? Number(bazinPrice.toFixed(2)) : null
  };
}

function buildPlan(aporte, invRows, watchRows, syncedLive = false) {
  const candidates = invRows
    .filter(r => r.price && r.kind !== 'ETF' && (r.belowCeiling || r.belowAvg))
    .sort((a, b) => (b.marginPct || 0) - (a.marginPct || 0) || (b.dyPct || 0) - (a.dyPct || 0));

  let remaining = aporte;
  const picks = [];
  for (const c of candidates) {
    if (remaining < c.price) continue;
    const maxBudget = picks.length === 0 && candidates.length > 1 ? Math.max(c.price, remaining * 0.6) : remaining;
    const qty = Math.floor(Math.min(remaining, maxBudget) / c.price);
    if (qty > 0) {
      const cost = qty * c.price;
      remaining -= cost;
      const buyCode = c.kind === 'Ação' && qty < 100 ? `${c.ticker}F` : c.ticker;
      picks.push({ ticker: c.ticker, buyCode, qty, price: c.price, cost, dyPct: c.dyPct, belowAvg: c.belowAvg });
    }
    if (picks.length >= 2) break;
  }

  const lines = [];
  const today = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  lines.push(`📊 *Aporte B3* (${today})${syncedLive ? ' • 🔄 Pluggy ao vivo' : ''}`);
  lines.push(`💰 Saldo informado: *${brl(aporte)}*\n`);

  lines.push('*Sua Carteira Hoje:*');
  for (const r of invRows) {
    if (!r.price) { lines.push(`• ${r.ticker}: sem cotação`); continue; }
    const tag = r.belowCeiling ? `🟢 Teto ${brl(r.ceiling)} (+${r.marginPct}%)` : (r.belowAvg ? '🟡 abaixo do PM' : '⚪ acima');
    const cheap52 = r.pos52 != null && r.pos52 <= 25 ? ' 🔥mín52s' : '';
    lines.push(`• *${r.ticker}* (${r.qty}x) — ${brl(r.price)} | PM ${brl(r.avgPrice)} | DY ${r.dyPct}% | ${tag}${cheap52}`);
  }

  const radarOpps = watchRows
    .filter(r => r.price && r.belowCeiling && r.dyPct >= 5)
    .sort((a, b) => (b.marginPct || 0) - (a.marginPct || 0))
    .slice(0, 5);
  if (radarOpps.length) {
    lines.push('\n*Radar Abaixo do Teto Bazin 6%:*');
    for (const r of radarOpps) {
      const label = r.note ? ` (${r.note})` : '';
      lines.push(`• *${r.ticker}*${label} — ${brl(r.price)} vs Teto ${brl(r.ceiling)} (+${r.marginPct}%) | DY ${r.dyPct}%`);
    }
  }

  lines.push('\n🎯 *Sugestão Prática:*');
  if (picks.length) {
    for (const p of picks) {
      lines.push(`• Comprar *${p.qty}x ${p.buyCode}* (~${brl(p.cost)}) — DY ${p.dyPct}%${p.belowAvg ? ' (abaixo do PM)' : ''}`);
    }
    lines.push(`• Sobra estimada: ${brl(remaining)}`);
  } else {
    lines.push('• Nenhum ativo da carteira está abaixo do teto/PM com valor compatível. Considere Caixinha/Reserva ou Radar.');
  }
  return lines.join('\n');
}

async function sendTelegram(token, chatId, text) {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'Markdown' })
  });
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(200).send('Bot de Aporte B3 online! Envie um valor no Telegram.');
  }

  const token = process.env.TELEGRAM_BOT_TOKEN;
  const allowedChatId = String(process.env.TELEGRAM_CHAT_ID || '');
  const msg = req.body?.message;
  const chatId = msg?.chat?.id ? String(msg.chat.id) : '';
  const text = String(msg?.text || '').trim();

  if (!token || !chatId || (allowedChatId && chatId !== allowedChatId)) {
    return res.status(200).json({ ok: true });
  }

  const numMatch = text.replace(/\./g, '').replace(',', '.').match(/\d+(?:\.\d+)?/);
  const aporte = numMatch ? parseFloat(numMatch[0]) : Number(portfolio.defaultAporte || 190);

  if (!numMatch && !/^(\/start|\/aporte|aporte|oi|ola|olá|hoje)/i.test(text)) {
    await sendTelegram(token, chatId, 'Envie o valor que você quer aportar hoje (ex.: `200` ou `350`) e eu calculo sua lista de compras na hora!');
    return res.status(200).json({ ok: true });
  }

  try {
    const liveInvs = await fetchPluggyInvestments();
    const invList = liveInvs || portfolio.investments;
    const invSet = new Set(invList.map(i => i.ticker));
    const watchList = portfolio.watchlist.filter(w => !invSet.has(w.ticker));

    const allTickers = [...new Set([...invList.map(i => i.ticker), ...watchList.map(w => w.ticker)])];
    const quoteMap = {};
    await Promise.all(allTickers.map(async t => {
      try { const q = await fetchYahooQuote(t); if (q) quoteMap[q.ticker] = q; } catch {}
    }));

    const enrich = item => {
      const q = quoteMap[item.ticker] || {};
      const ceiling = item.targetPrice || q.bazinPrice || null;
      const price = q.price ?? null;
      const marginPct = price && ceiling ? Number((((ceiling - price) / price) * 100).toFixed(1)) : null;
      const pos52 = (price != null && q.low52 != null && q.high52 != null && q.high52 > q.low52)
        ? Math.round(((price - q.low52) / (q.high52 - q.low52)) * 100)
        : null;
      return {
        ...item, price, low52: q.low52 ?? null, high52: q.high52 ?? null, pos52,
        dyPct: q.dyPct ?? 0, ceiling, marginPct,
        belowCeiling: Boolean(price && ceiling && price <= ceiling),
        belowAvg: Boolean(price && item.avgPrice && price <= item.avgPrice)
      };
    };

    const reply = buildPlan(aporte, invList.map(enrich), watchList.map(enrich), Boolean(liveInvs));
    await sendTelegram(token, chatId, reply);
  } catch (e) {
    await sendTelegram(token, chatId, 'Erro ao consultar cotações agora: ' + e.message);
  }

  return res.status(200).json({ ok: true });
};
