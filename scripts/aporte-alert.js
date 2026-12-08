const fs = require('fs');
const path = require('path');

const DRY_RUN = process.argv.includes('--dry-run');
const CONFIG_PATH = path.join(__dirname, 'alert-portfolio.json');
const DATA_DIR = path.join(__dirname, '..', 'data');
const readLocalJson = name => {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')); }
  catch { return {}; }
};
const localTg = readLocalJson('telegram-config.json');
const localAi = readLocalJson('ai-config.json');
const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

async function fetchYahooQuote(ticker) {
  const clean = String(ticker || '').trim().toUpperCase().replace(/[^A-Z0-9.]/g, '');
  const symbol = clean.includes('.') ? clean : `${clean}.SA`;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1y&interval=1mo&events=div`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) });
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
    divs12m: Number(divs.toFixed(4)),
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
  const today = new Date().toLocaleDateString('pt-BR');
  lines.push(`📊 *Alerta Semanal de Aporte B3* (${today})`);
  lines.push(`💰 Aporte base: *${brl(aporte)}*\n`);

  lines.push('*Sua Carteira Hoje:*');
  for (const r of invRows) {
    if (!r.price) { lines.push(`• ${r.ticker}: sem cotação`); continue; }
    const tag = r.belowCeiling ? `🟢 Teto ${brl(r.ceiling)} (+${r.marginPct}%)` : (r.belowAvg ? '🟡 abaixo do PM' : '⚪ acima do teto');
    const cheap52 = r.pos52 != null && r.pos52 <= 25 ? ' 🔥mín52s' : '';
    lines.push(`• *${r.ticker}* — ${brl(r.price)} | PM ${brl(r.avgPrice)} | DY ${r.dyPct}% | ${tag}${cheap52}`);
  }

  const radarOpps = watchRows
    .filter(r => r.price && r.belowCeiling && r.dyPct >= 5)
    .sort((a, b) => (b.marginPct || 0) - (a.marginPct || 0))
    .slice(0, 5);
  if (radarOpps.length) {
    lines.push('\n*Radar de Dividendos (Abaixo do Teto Bazin 6%):*');
    for (const r of radarOpps) {
      const label = r.note ? ` (${r.note})` : '';
      const range = r.low52 && r.high52 ? ` | 52s: ${brl(r.low52)}–${brl(r.high52)}` : '';
      lines.push(`• *${r.ticker}*${label} — ${brl(r.price)} vs Teto ${brl(r.ceiling)} (+${r.marginPct}%) | DY ${r.dyPct}%${range}`);
    }
  }

  lines.push('\n🎯 *Sugestão Prática para Hoje:*');
  if (picks.length) {
    for (const p of picks) {
      lines.push(`• Comprar *${p.qty}x ${p.buyCode}* (~${brl(p.cost)}) — DY ${p.dyPct}%${p.belowAvg ? ' (abaixo do seu PM)' : ''}`);
    }
    lines.push(`• Sobra estimada: ${brl(remaining)}`);
  } else {
    lines.push('• Nenhum ativo da carteira está abaixo do teto/PM com valor compatível hoje. Considere reforçar a Caixinha/Reserva ou olhar o Radar.');
  }
  return lines.join('\n');
}

async function askGeminiSummary(aporte, invRows, watchRows) {
  const apiKey = process.env.GEMINI_API_KEY || localAi.apiKey;
  if (!apiKey) return '';
  const prompt = [
    'Você é um assistente de investimentos focado em dividendos na B3.',
    `O usuário tem ${brl(aporte)} disponíveis hoje para aportar. Em no máximo 5 linhas curtas e diretas em português (sem enrolação), diga quais 1 ou 2 ativos da carteira abaixo fazem mais sentido comprar hoje (indicando quantidade de cotas e o sufixo F para ações fracionárias < 100) e o porquê.`,
    'CARTEIRA:', JSON.stringify(invRows),
    'RADAR:', JSON.stringify(watchRows.filter(w => w.belowCeiling).slice(0, 4))
  ].join('\n');

  for (const model of ['gemini-3.8-flash', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite']) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 350 } })
      });
      if (!r.ok) continue;
      const j = await r.json();
      const txt = j?.candidates?.[0]?.content?.parts?.map(p => p.text).join('').trim();
      if (txt) return txt;
    } catch {}
  }
  return '';
}

async function sendNtfy(text) {
  const topic = String(process.env.NTFY_TOPIC || '').trim();
  if (!topic) return false;
  const r = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
    method: 'POST',
    headers: { 'Title': 'Alerta de Aporte B3', 'Priority': 'default', 'Tags': 'chart_with_upwards_trend' },
    signal: AbortSignal.timeout(15000),
    body: text.replace(/\*/g, '')
  });
  if (!r.ok) throw new Error(`ntfy HTTP ${r.status}: ${await r.text()}`);
  console.log('Alerta enviado via ntfy com sucesso!');
  return true;
}

async function sendWhatsApp(text) {
  const phone = String(process.env.WHATSAPP_PHONE || '').replace(/\D/g, '');
  const apikey = String(process.env.WHATSAPP_APIKEY || '').trim();
  if (!phone || !apikey) return false;
  const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(phone)}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(apikey)}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`WhatsApp CallMeBot HTTP ${r.status}: ${await r.text()}`);
  console.log('Alerta enviado no WhatsApp com sucesso!');
  return true;
}

async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN || localTg.botToken;
  const chatId = process.env.TELEGRAM_CHAT_ID || localTg.chatId;
  if (!token || !chatId) return false;
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'Markdown' })
  });
  if (!r.ok) throw new Error(`Telegram HTTP ${r.status}: ${await r.text()}`);
  console.log('Alerta enviado no Telegram com sucesso!');
  return true;
}

async function deliver(text) {
  const sentNtfy = await sendNtfy(text);
  const sentWa = await sendWhatsApp(text);
  const sentTg = await sendTelegram(text);
  if (!sentNtfy && !sentWa && !sentTg) {
    console.log('Nenhum canal (ntfy/WhatsApp/Telegram) configurado. Mensagem gerada:\n');
    console.log(text);
  }
}

async function main() {
  const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  const aporte = Number(process.env.APORTE_VALOR || cfg.defaultAporte || 190);
  const allTickers = [...new Set([...cfg.investments.map(i => i.ticker), ...cfg.watchlist.map(w => w.ticker)])];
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
      ...item,
      price,
      low52: q.low52 ?? null,
      high52: q.high52 ?? null,
      pos52,
      dyPct: q.dyPct ?? 0,
      ceiling,
      marginPct,
      belowCeiling: Boolean(price && ceiling && price <= ceiling),
      belowAvg: Boolean(price && item.avgPrice && price <= item.avgPrice)
    };
  };

  const invRows = cfg.investments.map(enrich);
  const watchRows = cfg.watchlist.map(enrich);
  let message = buildPlan(aporte, invRows, watchRows);

  const aiNote = await askGeminiSummary(aporte, invRows, watchRows);
  if (aiNote) message += `\n\n🤖 *Visão da IA:*\n${aiNote}`;

  if (DRY_RUN) {
    console.log(message);
  } else {
    await deliver(message);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
