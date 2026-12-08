const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const PORT = process.env.PORT || 3010;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'finances.json');
const PLUGGY_FILE = path.join(DATA_DIR, 'pluggy-config.json');
const AI_FILE = path.join(DATA_DIR, 'ai-config.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8'
};

function defaultData() {
  const today = new Date().toISOString().slice(0, 10);
  return {
    isDemo: true,
    boxes: [
      { id: 'b1', name: 'Caixinha Nubank (Reserva)', balance: 5000, cdiPct: 100, note: 'Liquidez diária' }
    ],
    investments: [
      { id: 'i1', ticker: 'BBDC4', kind: 'Ação', qty: 100, avgPrice: 14.20, targetPrice: 15.00, lastPrice: null, prevClose: null, divs12m: null },
      { id: 'i2', ticker: 'AURE3', kind: 'Ação', qty: 50, avgPrice: 10.50, targetPrice: 11.50, lastPrice: null, prevClose: null, divs12m: null },
      { id: 'i3', ticker: 'ITSA4', kind: 'Ação', qty: 80, avgPrice: 9.85, targetPrice: 10.50, lastPrice: null, prevClose: null, divs12m: null },
      { id: 'i4', ticker: 'IVVB11', kind: 'ETF', qty: 5, avgPrice: 310.00, targetPrice: null, lastPrice: null, prevClose: null, divs12m: null },
      { id: 'i5', ticker: 'MXRF11', kind: 'FII', qty: 60, avgPrice: 10.10, targetPrice: 10.20, lastPrice: null, prevClose: null, divs12m: null }
    ],
    watchlist: [
      { id: 'w1', ticker: 'BBAS3', kind: 'Ação', targetPrice: 27.00, note: 'Banco do Brasil — dividendos' },
      { id: 'w2', ticker: 'TAEE11', kind: 'Ação', targetPrice: 34.50, note: 'Transmissora — energia' },
      { id: 'w3', ticker: 'CMIG4', kind: 'Ação', targetPrice: 11.00, note: 'Cemig — dividendos' }
    ],
    transactions: [
      { id: 't1', date: today, desc: 'Aporte mensal', type: 'receita', method: 'conta', category: 'Renda', amount: 1500, installment: '' }
    ],
    dividendsReceived: [],
    settings: {
      cdiRateYear: 11.25,
      passiveGoalMonthly: 500,
      allocTargets: { rf: 25, acao: 50, fii: 15, etf: 10 }
    }
  };
}

function readJsonFile(file, fallback) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(file)) {
    const val = fallback();
    fs.writeFileSync(file, JSON.stringify(val, null, 2), 'utf8');
    return val;
  }
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJsonFile(file, payload) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
}

function readData() {
  const d = readJsonFile(DATA_FILE, defaultData);
  if (!Array.isArray(d.boxes)) d.boxes = defaultData().boxes;
  if (!Array.isArray(d.investments)) d.investments = [];
  if (!Array.isArray(d.watchlist)) d.watchlist = [];
  if (!Array.isArray(d.transactions)) d.transactions = [];
  if (!Array.isArray(d.dividendsReceived)) d.dividendsReceived = [];
  if (!d.settings || typeof d.settings !== 'object') d.settings = {};
  if (!d.accountsSummary || typeof d.accountsSummary !== 'object') d.accountsSummary = null;
  return d;
}

const writeData = payload => writeJsonFile(DATA_FILE, payload);
const readPluggy = () => readJsonFile(PLUGGY_FILE, () => ({ clientId: '', clientSecret: '', apiKey: '', itemIds: [] }));
const writePluggy = payload => writeJsonFile(PLUGGY_FILE, payload);
const readAi = () => readJsonFile(AI_FILE, () => ({ provider: 'gemini', apiKey: '', model: 'gemini-3.8-flash' }));
const writeAi = payload => writeJsonFile(AI_FILE, payload);

async function pluggyAuth(clientId, clientSecret) {
  const res = await fetch('https://api.pluggy.ai/auth', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret })
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.apiKey) {
    throw new Error(json.message || `Falha na autenticação Pluggy (HTTP ${res.status})`);
  }
  return json.apiKey;
}

async function pluggyGet(endpoint, apiKey) {
  const res = await fetch(`https://api.pluggy.ai${endpoint}`, {
    headers: { 'X-API-KEY': apiKey }
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message || `Erro Pluggy ${endpoint} (HTTP ${res.status})`);
  return json;
}

async function fetchSingleYahoo(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1y&interval=1mo&events=div`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) return null;
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta || typeof meta.regularMarketPrice !== 'number') return null;
  const rawDivs = Object.values(result?.events?.dividends || {});
  const divHistory = rawDivs
    .map(d => ({
      date: d.date ? new Date(Number(d.date) * 1000).toISOString().slice(0, 10) : null,
      amount: Number(Number(d.amount || 0).toFixed(4))
    }))
    .filter(d => d.date && d.amount > 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const divs = divHistory.reduce((s, d) => s + d.amount, 0);
  const price = meta.regularMarketPrice;
  const dyPct = price > 0 ? (divs / price) * 100 : 0;
  const bazinPrice = divs > 0 ? divs / 0.06 : null;
  return {
    price,
    prevClose: meta.chartPreviousClose ?? meta.previousClose ?? null,
    divs12m: Number(divs.toFixed(4)),
    dyPct: Number(dyPct.toFixed(2)),
    bazinPrice: bazinPrice != null ? Number(bazinPrice.toFixed(2)) : null,
    divHistory
  };
}

async function fetchYahooQuote(ticker) {
  const clean = String(ticker || '').trim().toUpperCase().replace(/[^A-Z0-9.]/g, '');
  if (!clean) return null;
  const primary = clean.includes('.') ? clean : `${clean}.SA`;
  let q = await fetchSingleYahoo(primary);
  if (!q && !clean.includes('.')) q = await fetchSingleYahoo(clean);
  if (!q) return null;
  return { ticker: clean, ...q };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 5e6) req.destroy(); });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && url.pathname === '/api/data') {
    try { return sendJson(res, 200, readData()); }
    catch (e) { return sendJson(res, 500, { error: e.message }); }
  }

  if (req.method === 'POST' && url.pathname === '/api/data') {
    try {
      const parsed = JSON.parse(await readBody(req));
      writeData(parsed);
      return sendJson(res, 200, { ok: true });
    } catch (e) { return sendJson(res, 400, { error: e.message }); }
  }

  if (req.method === 'POST' && url.pathname === '/api/b3/import') {
    try {
      const body = JSON.parse(await readBody(req));
      const fn = String(body.filename || '').toLowerCase();
      if (fn.endsWith('.xlsx')) {
        const tmpFile = path.join(os.tmpdir(), `b3_${Date.now()}.xlsx`);
        fs.writeFileSync(tmpFile, Buffer.from(body.base64 || '', 'base64'));
        try {
          const out = execFileSync('python', [path.join(__dirname, 'scripts', 'parse_b3_xlsx.py'), tmpFile], {
            encoding: 'utf8',
            env: { ...process.env, PYTHONUTF8: '1' }
          });
          return sendJson(res, 200, { items: JSON.parse(out || '[]') });
        } finally {
          try { fs.unlinkSync(tmpFile); } catch {}
        }
      }
      return sendJson(res, 400, { error: 'Envie o arquivo .xlsx exportado de investidor.b3.com.br (Posição).' });
    } catch (e) {
      return sendJson(res, 500, { error: 'Falha ao ler planilha da B3: ' + e.message });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/ai/config') {
    const cfg = readAi();
    const model = (!cfg.model || cfg.model === 'gemini-2.5-flash') ? 'gemini-3.8-flash' : cfg.model;
    return sendJson(res, 200, { provider: cfg.provider || 'gemini', model, hasKey: Boolean(cfg.apiKey) });
  }

  if (req.method === 'POST' && url.pathname === '/api/ai/config') {
    try {
      const body = JSON.parse(await readBody(req));
      const cur = readAi();
      const next = {
        provider: 'gemini',
        model: body.model ? String(body.model).trim() : (cur.model && cur.model !== 'gemini-2.5-flash' ? cur.model : 'gemini-3.8-flash'),
        apiKey: body.apiKey !== undefined ? String(body.apiKey).trim() : (cur.apiKey || '')
      };
      writeAi(next);
      return sendJson(res, 200, { ok: true, hasKey: Boolean(next.apiKey), model: next.model });
    } catch (e) { return sendJson(res, 400, { error: e.message }); }
  }

  if (req.method === 'POST' && url.pathname === '/api/ai/chat') {
    try {
      const body = JSON.parse(await readBody(req));
      const cfg = readAi();
      if (!cfg.apiKey) {
        return sendJson(res, 200, { mode: 'local', reply: '' });
      }
      const sysText = [
        'Você é um consultor financeiro pessoal direto, prático e didático no Brasil (foco em controle de gastos, orçamento mensal, cartão de crédito e construção de patrimônio com dividendos na B3).',
        'Responda sempre em português do Brasil, usando os números reais do usuário abaixo (não invente valores). Seja objetivo, use listas curtas e destaque próximos passos claros.',
        'CONTEXTO FINANCEIRO ATUAL DO USUÁRIO (JSON):',
        JSON.stringify(body.context || {})
      ].join('\n');

      const contents = [];
      for (const h of (body.history || []).slice(-8)) {
        contents.push({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(h.text || '') }] });
      }
      contents.push({ role: 'user', parts: [{ text: String(body.message || '') }] });

      const primaryModel = (!cfg.model || cfg.model === 'gemini-2.5-flash') ? 'gemini-3.8-flash' : cfg.model;
      const modelsToTry = [...new Set([primaryModel, 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite'])];
      let lastErr = '';
      for (const model of modelsToTry) {
        try {
          const gRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(10000),
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: sysText }] },
              contents,
              generationConfig: { temperature: 0.4, maxOutputTokens: 1200 }
            })
          });
          const gJson = await gRes.json().catch(() => ({}));
          if (gRes.ok) {
            const reply = gJson?.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || 'Sem resposta do modelo.';
            return sendJson(res, 200, { mode: 'gemini', model, reply });
          }
          lastErr = gJson?.error?.message || `HTTP ${gRes.status}`;
          if (![429, 503, 504].includes(gRes.status)) break;
        } catch (err) {
          lastErr = err.name === 'TimeoutError' ? 'Tempo limite excedido (15s)' : err.message;
        }
      }
      return sendJson(res, 502, { error: `Erro na API Gemini: ${lastErr}` });
    } catch (e) {
      return sendJson(res, 500, { error: e.message });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/pluggy/config') {
    const cfg = readPluggy();
    return sendJson(res, 200, {
      clientId: cfg.clientId || '',
      hasSecret: Boolean(cfg.clientSecret),
      itemIds: Array.isArray(cfg.itemIds) ? cfg.itemIds : []
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/pluggy/config') {
    try {
      const body = JSON.parse(await readBody(req));
      const cur = readPluggy();
      const next = {
        ...cur,
        clientId: body.clientId !== undefined ? String(body.clientId).trim() : (cur.clientId || ''),
        clientSecret: body.clientSecret ? String(body.clientSecret).trim() : (cur.clientSecret || ''),
        itemIds: Array.isArray(body.itemIds)
          ? body.itemIds.map(s => String(s).trim()).filter(Boolean)
          : (cur.itemIds || [])
      };
      writePluggy(next);
      return sendJson(res, 200, { ok: true, hasSecret: Boolean(next.clientSecret) });
    } catch (e) { return sendJson(res, 400, { error: e.message }); }
  }

  if (req.method === 'POST' && url.pathname === '/api/pluggy/sync') {
    try {
      const cfg = readPluggy();
      if (!cfg.clientId || !cfg.clientSecret) {
        return sendJson(res, 400, { error: 'Informe o Client ID e o Client Secret da Pluggy primeiro.' });
      }
      const apiKey = await pluggyAuth(cfg.clientId, cfg.clientSecret);
      let itemIds = Array.isArray(cfg.itemIds) ? cfg.itemIds.filter(Boolean) : [];
      if (!itemIds.length) {
        try {
          const itemsRes = await pluggyGet('/items', apiKey);
          itemIds = (itemsRes.results || []).map(it => it.id).filter(Boolean);
        } catch {}
      }
      if (!itemIds.length) {
        return sendJson(res, 400, {
          error: 'Nenhum Item ID encontrado. Cole o Item ID da sua conexão do Nubank (no Meu Pluggy / Dashboard) e salve.'
        });
      }

      const accounts = [];
      const investments = [];
      const transactions = [];

      for (const itemId of itemIds) {
        const accRes = await pluggyGet(`/accounts?itemId=${encodeURIComponent(itemId)}`, apiKey).catch(() => ({ results: [] }));
        for (const acc of accRes.results || []) {
          accounts.push({
            id: acc.id,
            itemId,
            name: acc.name || acc.marketingName || 'Conta',
            type: acc.type,
            subtype: acc.subtype,
            balance: Number(acc.balance || 0),
            creditData: acc.creditData ? {
              creditLimit: Number(acc.creditData.creditLimit || 0),
              availableCreditLimit: Number(acc.creditData.availableCreditLimit || 0),
              customizedLimitAmount: acc.creditData.disaggregatedCreditLimits?.[0]?.customizedLimitAmount ?? null,
              balanceDueDate: acc.creditData.balanceDueDate || null,
              brand: acc.creditData.brand || '',
              level: acc.creditData.level || ''
            } : null
          });

          let nextUrl = `/v2/transactions?accountId=${encodeURIComponent(acc.id)}`;
          for (let page = 0; page < 5 && nextUrl; page++) {
            const txRes = await pluggyGet(nextUrl, apiKey).catch(() => ({ results: [] }));
            for (const t of txRes.results || []) {
              const isCreditTx = String(t.type || '').toUpperCase() === 'CREDIT';
              transactions.push({
                id: `pluggy_${t.id}`,
                date: String(t.date || '').slice(0, 10),
                desc: t.description || t.descriptionRaw || 'Transação Pluggy',
                type: isCreditTx ? 'receita' : 'despesa',
                method: acc.type === 'CREDIT' ? 'credito' : 'debito',
                category: t.category || 'Outros',
                amount: Math.abs(Number(t.amount || 0)),
                installment: ''
              });
            }
            nextUrl = txRes.next ? `/v2/transactions?accountId=${encodeURIComponent(acc.id)}&cursor=${encodeURIComponent(txRes.next)}` : '';
          }
        }
        const invRes = await pluggyGet(`/investments?itemId=${encodeURIComponent(itemId)}&pageSize=100`, apiKey).catch(() => ({ results: [] }));
        for (const iv of invRes.results || []) {
          investments.push({
            id: iv.id,
            name: iv.name || iv.code || 'Investimento',
            code: iv.code || '',
            type: iv.type || '',
            subtype: iv.subtype || '',
            quantity: iv.quantity ?? null,
            value: iv.value ?? null,
            balance: Number(iv.balance ?? iv.amount ?? 0)
          });
        }
      }

      return sendJson(res, 200, { accounts, investments, transactions, syncedAt: new Date().toISOString() });
    } catch (e) {
      return sendJson(res, 500, { error: e.message });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/quote') {
    const raw = url.searchParams.get('tickers') || '';
    const tickers = [...new Set(raw.split(',').map(s => s.trim().toUpperCase()).filter(Boolean))].slice(0, 40);
    const quotes = {};
    await Promise.all(tickers.map(async t => {
      try {
        const q = await fetchYahooQuote(t);
        if (q) quotes[q.ticker] = q;
      } catch {}
    }));
    return sendJson(res, 200, { quotes, updatedAt: new Date().toISOString() });
  }

  const reqPath = url.pathname === '/' ? '/index.html' : url.pathname;
  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);
  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    return res.end('Not found');
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Finance Hub rodando em http://127.0.0.1:${PORT}/`);
});
