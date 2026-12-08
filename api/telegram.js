const portfolio = require('../scripts/alert-portfolio.json');

const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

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

function buildPlan(aporte, invRows, watchRows) {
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
  lines.push(`📊 *Aporte B3* (${today})`);
  lines.push(`💰 Saldo informado: *${brl(aporte)}*\n`);

  lines.push('*Sua Carteira Hoje:*');
  for (const r of invRows) {
    if (!r.price) { lines.push(`• ${r.ticker}: sem cotação`); continue; }
    const tag = r.belowCeiling ? `🟢 Teto ${brl(r.ceiling)} (+${r.marginPct}%)` : (r.belowAvg ? '🟡 abaixo do PM' : '⚪ acima');
    const cheap52 = r.pos52 != null && r.pos52 <= 25 ? ' 🔥mín52s' : '';
    lines.push(`• *${r.ticker}* — ${brl(r.price)} | PM ${brl(r.avgPrice)} | DY ${r.dyPct}% | ${tag}${cheap52}`);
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
    const allTickers = [...new Set([...portfolio.investments.map(i => i.ticker), ...portfolio.watchlist.map(w => w.ticker)])];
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

    const reply = buildPlan(aporte, portfolio.investments.map(enrich), portfolio.watchlist.map(enrich));
    await sendTelegram(token, chatId, reply);
  } catch (e) {
    await sendTelegram(token, chatId, 'Erro ao consultar cotações agora: ' + e.message);
  }

  return res.status(200).json({ ok: true });
};
