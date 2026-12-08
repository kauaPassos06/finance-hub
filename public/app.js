const state = {
  tab: 'resumo',
  month: new Date().toISOString().slice(0, 7),
  data: { isDemo: false, boxes: [], investments: [], watchlist: [], transactions: [], dividendsReceived: [], settings: {} },
  quotesMsg: '',
  b3Preview: [],
  b3Msg: '',
  importPreview: [],
  aporteInput: 500,
  pluggyCfg: { clientId: '', hasSecret: false, itemIds: [] },
  pluggyMsg: '',
  pluggyPreview: null,
  gastosFilter: 'all',
  gastosType: 'all',
  gastosSearch: '',
  gastosAllMonths: false,
  aiCfg: { provider: 'gemini', model: 'gemini-3.8-flash', hasKey: false },
  aiMessages: [],
  aiLoading: false,
  aiMsg: ''
};

function ensureDefaults() {
  const d = state.data;
  if (!Array.isArray(d.boxes)) d.boxes = [];
  if (!Array.isArray(d.investments)) d.investments = [];
  if (!Array.isArray(d.watchlist)) d.watchlist = [];
  if (!Array.isArray(d.transactions)) d.transactions = [];
  if (!Array.isArray(d.dividendsReceived)) d.dividendsReceived = [];
  if (!d.settings || typeof d.settings !== 'object') d.settings = {};
  if (d.accountsSummary === undefined) d.accountsSummary = null;
  if (typeof d.settings.cdiRateYear !== 'number') d.settings.cdiRateYear = 11.25;
  if (typeof d.settings.passiveGoalMonthly !== 'number') d.settings.passiveGoalMonthly = 500;
  if (!d.settings.allocTargets || typeof d.settings.allocTargets !== 'object') {
    d.settings.allocTargets = { rf: 25, acao: 50, fii: 15, etf: 10 };
  }
  if (!d.settings.sim || typeof d.settings.sim !== 'object') {
    d.settings.sim = { initial: null, monthly: 500, years: 10, growthPct: 4, dyPct: 7, reinvest: true };
  }
  if (!d.settings.budget || typeof d.settings.budget !== 'object') {
    d.settings.budget = { salary: 0, creditCap: 2000, extraFixed: 0, extraNote: '' };
  }
}

const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CATEGORY_RULES = [
  [/uber|99|posto|combust|estacion|pedagio|metro|onibus/i, 'Transporte'],
  [/mercado|supermercado|carrefour|assai|atacad|padaria|hortifruti/i, 'Mercado'],
  [/ifood|rappi|restaurante|lanchonete|pizza|cafe/i, 'Alimentação'],
  [/netflix|spotify|amazon|prime|youtube|disney|icloud|chatgpt/i, 'Assinaturas'],
  [/farmacia|drogaria|medico|consulta|exame/i, 'Saúde'],
  [/aluguel|energia|luz|agua|internet|vivo|claro|tim|condominio/i, 'Moradia & Contas'],
  [/salario|bolsa|estagio|pix recebido|dividendo|rendimento/i, 'Renda']
];

function guessCategory(desc, type) {
  if (type === 'receita') return 'Renda';
  for (const [rx, cat] of CATEGORY_RULES) if (rx.test(desc)) return cat;
  return 'Outros';
}

const PLUGGY_CAT_MAP = [
  [/food|restaurant|delivery|eating|coffee|bakery/i, 'Alimentação'],
  [/supermarket|grocer/i, 'Mercado'],
  [/transport|taxi|ride|fuel|gas|parking|uber|vehicle/i, 'Transporte'],
  [/digital|stream|subscription|software|telecom|internet|phone|music/i, 'Assinaturas'],
  [/health|pharmacy|medical|hospital|drugstore|dentist/i, 'Saúde'],
  [/housing|rent|utilities|energy|water|home/i, 'Moradia & Contas'],
  [/bookstore|university|education|school/i, 'Educação & Livraria'],
  [/electronic/i, 'Eletrônicos'],
  [/accomodation|accommodation|hotel|travel|flight/i, 'Viagem & Hospedagem'],
  [/cinema|theater|concert|entertainment|leisure/i, 'Lazer'],
  [/shop|cloth|retail|department/i, 'Compras'],
  [/transfer|pix/i, 'Transferências / PIX'],
  [/credit card payment|invoice/i, 'Pagamento Fatura'],
  [/investment/i, 'Investimentos'],
  [/cashback/i, 'Cashback'],
  [/income|salary|dividend|interest/i, 'Renda']
];

const CAT_COLORS = ['#ef4444', '#8b5cf6', '#3b82f6', '#ec4899', '#14b8a6', '#f59e0b', '#22c55e', '#06b6d4', '#6366f1'];

function normalizeCategory(rawCat, desc, type) {
  if (rawCat && rawCat !== 'Outros') {
    for (const [rx, pt] of PLUGGY_CAT_MAP) if (rx.test(rawCat)) return pt;
  }
  return guessCategory(desc, type);
}

async function loadData() {
  const [res, pRes, aRes] = await Promise.all([fetch('/api/data'), fetch('/api/pluggy/config'), fetch('/api/ai/config')]);
  state.data = await res.json();
  if (pRes.ok) state.pluggyCfg = await pRes.json();
  if (aRes.ok) state.aiCfg = await aRes.json();
  ensureDefaults();
  render();
}

async function saveData() {
  await fetch('/api/data', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(state.data)
  });
}

async function refreshQuotes() {
  const tickers = [...new Set([
    ...state.data.investments.map(i => i.ticker),
    ...state.data.watchlist.map(w => w.ticker)
  ])].filter(Boolean);
  if (!tickers.length) return;
  const btn = document.getElementById('refreshAllBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Atualizando B3…'; }
  try {
    const res = await fetch(`/api/quote?tickers=${encodeURIComponent(tickers.join(','))}`);
    const json = await res.json();
    const apply = item => {
      const q = json.quotes?.[item.ticker];
      if (!q) return;
      item.lastPrice = q.price;
      item.prevClose = q.prevClose;
      item.divs12m = q.divs12m;
      item.dyPct = q.dyPct;
      item.bazinPrice = q.bazinPrice;
      item.divHistory = Array.isArray(q.divHistory) ? q.divHistory : [];
    };
    state.data.investments.forEach(apply);
    state.data.watchlist.forEach(apply);
    await saveData();
    state.quotesMsg = `Cotações e dividendos atualizados (${Object.keys(json.quotes || {}).length}/${tickers.length} ativos).`;
  } catch (e) {
    state.quotesMsg = 'Não foi possível buscar cotações agora: ' + e.message;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Atualizar B3'; }
    render();
  }
}

function getBuyStatus(item) {
  const cur = item.lastPrice ?? item.avgPrice ?? null;
  const ceiling = item.targetPrice || item.bazinPrice || null;
  if (!cur || !ceiling) return { buy: false, ceiling, diffPct: null };
  const diffPct = ((ceiling - cur) / cur) * 100;
  return { buy: cur <= ceiling, ceiling, diffPct };
}

function getPortfolioMetrics() {
  ensureDefaults();
  const cdiYear = Number(state.data.settings.cdiRateYear || 11.25);
  const cdiMonthFactor = Math.pow(1 + cdiYear / 100, 1 / 12) - 1;

  const boxesTotal = state.data.boxes.reduce((s, b) => s + Number(b.balance || 0), 0);
  const invCost = state.data.investments.reduce((s, i) => s + i.qty * i.avgPrice, 0);
  const invNow = state.data.investments.reduce((s, i) => s + i.qty * (i.lastPrice ?? i.avgPrice), 0);
  const totalPatrimonio = boxesTotal + invNow;
  const invDiff = invNow - invCost;
  const invPct = invCost > 0 ? (invDiff / invCost) * 100 : 0;

  const annualDivs = state.data.investments.reduce((s, i) => s + i.qty * Number(i.divs12m || 0), 0);
  const monthlyDivs = annualDivs / 12;
  const avgDy = invNow > 0 ? (annualDivs / invNow) * 100 : 0;
  const avgYoC = invCost > 0 ? (annualDivs / invCost) * 100 : 0;
  const cdiMonthly = state.data.boxes.reduce((s, b) => s + Number(b.balance || 0) * ((Number(b.cdiPct || 100) / 100) * cdiMonthFactor), 0);
  const totalPassiveMonthly = monthlyDivs + cdiMonthly;

  const classTotals = {
    rf: boxesTotal,
    acao: state.data.investments.filter(i => (i.kind || 'Ação') === 'Ação').reduce((s, i) => s + i.qty * (i.lastPrice ?? i.avgPrice), 0),
    fii: state.data.investments.filter(i => i.kind === 'FII').reduce((s, i) => s + i.qty * (i.lastPrice ?? i.avgPrice), 0),
    etf: state.data.investments.filter(i => i.kind === 'ETF').reduce((s, i) => s + i.qty * (i.lastPrice ?? i.avgPrice), 0)
  };

  return {
    cdiYear, boxesTotal, invCost, invNow, totalPatrimonio, invDiff, invPct,
    annualDivs, monthlyDivs, avgDy, avgYoC, cdiMonthly, totalPassiveMonthly, classTotals
  };
}

function simulateSnowball({ initial, monthly, years, growthPct, dyPct, reinvest }) {
  const mGrowth = Math.pow(1 + growthPct / 100, 1 / 12) - 1;
  const mDiv = (dyPct / 100) / 12;
  let balance = Math.max(0, initial);
  let contributed = balance;
  let totalDivs = 0;
  const rows = [];

  for (let y = 1; y <= years; y++) {
    let yearDivs = 0;
    for (let m = 1; m <= 12; m++) {
      balance = balance * (1 + mGrowth) + monthly;
      contributed += monthly;
      const monthDiv = balance * mDiv;
      yearDivs += monthDiv;
      totalDivs += monthDiv;
      if (reinvest) balance += monthDiv;
    }
    rows.push({
      year: y,
      balance,
      contributed,
      yearDivs,
      monthlyPassive: (balance * (dyPct / 100)) / 12
    });
  }
  return {
    rows,
    finalBalance: balance,
    totalContributed: contributed,
    totalDivs,
    finalMonthlyPassive: (balance * (dyPct / 100)) / 12
  };
}

function parseCsvOrOfx(filename, text) {
  const rows = [];
  if (filename.toLowerCase().endsWith('.ofx') || text.includes('<STMTTRN>')) {
    const blocks = text.split(/<STMTTRN>/i).slice(1);
    for (const b of blocks) {
      const dt = (b.match(/<DTPOSTED>(\d{8})/i) || [])[1];
      const amt = parseFloat(((b.match(/<TRNAMT>([^<\r\n]+)/i) || [])[1] || '0').replace(',', '.'));
      const memo = ((b.match(/<MEMO>([^<\r\n]+)/i) || [])[1] || 'Lançamento OFX').trim();
      if (!dt || !amt) continue;
      const date = `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}`;
      const type = amt >= 0 ? 'receita' : 'despesa';
      rows.push({
        id: `imp_${date}_${Math.abs(amt).toFixed(2)}_${memo.slice(0, 20)}`,
        date, desc: memo, type,
        method: filename.toLowerCase().includes('fatura') ? 'credito' : 'debito',
        category: guessCategory(memo, type), amount: Math.abs(amt), installment: ''
      });
    }
    return rows;
  }
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return rows;
  const sep = lines[0].includes(';') ? ';' : ',';
  const splitLine = l => l.split(sep).map(c => c.replace(/^"|"$/g, '').trim());
  const headers = splitLine(lines[0]).map(h => h.toLowerCase());
  const iDate = headers.findIndex(h => /data|date/.test(h));
  const iDesc = headers.findIndex(h => /desc|title|historico|estabelecimento|lancamento/.test(h));
  const iVal = headers.findIndex(h => /valor|amount|quantia/.test(h));
  if (iDate < 0 || iVal < 0) return rows;
  for (let i = 1; i < lines.length; i++) {
    const cols = splitLine(lines[i]);
    const rawDate = cols[iDate] || '';
    let date = '';
    if (/^\d{4}-\d{2}-\d{2}/.test(rawDate)) date = rawDate.slice(0, 10);
    else if (/^\d{2}\/\d{2}\/\d{4}/.test(rawDate)) {
      const [d, m, y] = rawDate.slice(0, 10).split('/');
      date = `${y}-${m}-${d}`;
    }
    const rawVal = (cols[iVal] || '0').replace(/\s/g, '').replace(/\./g, '').replace(',', '.');
    const numVal = parseFloat(rawVal);
    if (!date || isNaN(numVal) || numVal === 0) continue;
    const desc = (cols[iDesc >= 0 ? iDesc : 1] || 'Importado CSV').trim();
    const isCardCsv = /fatura|credito|nubank.*title/i.test(lines[0] + filename);
    const type = isCardCsv ? (numVal < 0 ? 'receita' : 'despesa') : (numVal >= 0 ? 'receita' : 'despesa');
    rows.push({
      id: `imp_${date}_${Math.abs(numVal).toFixed(2)}_${desc.slice(0, 20)}`,
      date, desc, type, method: isCardCsv ? 'credito' : 'debito',
      category: guessCategory(desc, type), amount: Math.abs(numVal), installment: ''
    });
  }
  return rows;
}

function renderAccountCard() {
  const s = state.data.accountsSummary;
  if (!s) return '';
  const limit = Number(s.creditLimit || 0);
  const used = Number(s.creditUsed || 0);
  const avail = Number(s.creditAvailable || 0);
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const barColor = pct >= 80 ? 'var(--err)' : (pct >= 50 ? 'var(--warn)' : 'var(--ok)');
  const monthTxs = state.data.transactions.filter(t => String(t.date || '').startsWith(state.month) && t.category !== 'Pagamento Fatura');
  const monthCard = monthTxs.filter(t => t.type === 'despesa' && t.method === 'credito').reduce((sum, t) => sum + Number(t.amount || 0), 0);
  const monthOut = monthTxs.filter(t => t.type === 'despesa').reduce((sum, t) => sum + Number(t.amount || 0), 0);
  const monthIn = monthTxs.filter(t => t.type === 'receita').reduce((sum, t) => sum + Number(t.amount || 0), 0);

  return `
    <div class="card" style="margin-bottom:16px">
      <div class="section-head">
        <h3>Conta &amp; Cartão Nubank (Open Finance)</h3>
        <span class="muted">Atualizado em ${new Date(s.updatedAt).toLocaleString('pt-BR')}</span>
      </div>
      <div class="grid kpis" style="margin-bottom:10px">
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Saldo em Conta</div>
          <div class="kpi-val pos">${brl(s.checkingBalance)}</div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Cartão em ${esc(state.month)}</div>
          <div class="kpi-val neg">${brl(monthCard)}</div>
          <div class="kpi-sub">Total parcelado (todos meses): ${brl(used)}</div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Limite Comprometido (${brl(limit)})</div>
          <div class="kpi-val">${pct.toFixed(1)}%</div>
          <div class="goal-track" style="height:10px;margin:6px 0 4px"><div class="goal-fill" style="width:${pct.toFixed(1)}%;background:${barColor}"></div></div>
          <div class="kpi-sub">Disp.: ${brl(avail)}${s.creditDueDate ? ' • Venc. ' + esc(s.creditDueDate) : ''}</div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Gastos Reais em ${esc(state.month)}</div>
          <div class="kpi-val">${brl(monthOut)}</div>
          <div class="kpi-sub">Cartão + Conta • Entradas: ${brl(monthIn)}</div>
        </div>
      </div>
    </div>
  `;
}

function getBudgetMetrics() {
  ensureDefaults();
  const b = state.data.settings.budget;
  const salary = Number(b.salary || 0);
  const creditCap = Number(b.creditCap || 0);
  const extraFixed = Number(b.extraFixed || 0);

  const monthRows = state.data.transactions.filter(t => String(t.date || '').startsWith(state.month));
  const monthDebitOut = monthRows
    .filter(t => t.type === 'despesa' && t.method !== 'credito' && t.category !== 'Pagamento Fatura')
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const monthCardOut = monthRows
    .filter(t => t.type === 'despesa' && t.method === 'credito' && t.category !== 'Pagamento Fatura')
    .reduce((s, t) => s + Number(t.amount || 0), 0);
  const totalTrackedOut = monthDebitOut + monthCardOut;
  const totalCommitted = totalTrackedOut + extraFixed;
  const freeMonthly = salary - totalCommitted;
  const creditCapPct = creditCap > 0 ? Math.min(100, (monthCardOut / creditCap) * 100) : 0;

  return { salary, creditCap, extraFixed, extraNote: b.extraNote || '', monthDebitOut, monthCardOut, totalTrackedOut, totalCommitted, freeMonthly, creditCapPct };
}

function renderBudgetCard(compact = false) {
  const bm = getBudgetMetrics();
  const barColor = bm.creditCapPct >= 100 ? 'var(--err)' : (bm.creditCapPct >= 75 ? 'var(--warn)' : 'var(--ok)');
  return `
    <div class="card" style="margin-bottom:16px">
      <div class="section-head">
        <h3>Meu Orçamento &amp; Capacidade de Aporte (${esc(state.month)})</h3>
        ${bm.salary > 0 ? `<span class="pill ${bm.freeMonthly >= 0 ? 'pos' : 'neg'}">Sobra est.: ${brl(bm.freeMonthly)}/mês</span>` : '<span class="muted">Informe seu salário para calcular quanto sobra por mês</span>'}
      </div>
      ${!compact ? `
        <div class="form-grid" style="margin-bottom:14px">
          <label>Salário / Renda Mensal (R$)<input type="number" step="50" min="0" id="budgetSalary" value="${bm.salary || ''}"></label>
          <label>Seu Teto no Cartão (R$/mês)<input type="number" step="50" min="0" id="budgetCreditCap" value="${bm.creditCap || ''}"></label>
          <label>Gastos Fixos fora do Banco (R$)<input type="number" step="50" min="0" id="budgetExtraFixed" value="${bm.extraFixed || ''}"></label>
          <label>Obs. dos Gastos Extras<input id="budgetExtraNote" value="${esc(bm.extraNote)}" placeholder="Ex.: Aluguel, Academia..."></label>
        </div>
      ` : ''}
      <div class="grid kpis" style="margin-bottom:0">
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Salário Mensal</div>
          <div class="kpi-val">${brl(bm.salary)}</div>
          <div class="kpi-sub">Fixos extras: ${brl(bm.extraFixed)}</div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Gastos Reais (${esc(state.month)})</div>
          <div class="kpi-val neg">${brl(bm.totalTrackedOut)}</div>
          <div class="kpi-sub">Cartão ${brl(bm.monthCardOut)} • Conta ${brl(bm.monthDebitOut)}</div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Uso do Seu Teto do Cartão (${brl(bm.creditCap)})</div>
          <div class="kpi-val ${bm.creditCap > 0 && bm.monthCardOut > bm.creditCap ? 'neg' : ''}">${bm.creditCap > 0 ? ((bm.monthCardOut / bm.creditCap) * 100).toFixed(1) + '%' : '—'}</div>
          <div class="goal-track" style="height:10px;margin:6px 0 0"><div class="goal-fill" style="width:${bm.creditCapPct.toFixed(1)}%;background:${barColor}"></div></div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Quanto Sobra p/ Investir</div>
          <div class="kpi-val ${bm.freeMonthly >= 0 ? 'pos' : 'neg'}">${brl(bm.freeMonthly)}</div>
          <div class="kpi-sub">${bm.freeMonthly > 0 ? 'Disponível para aportar este mês' : 'Ajuste gastos ou informe seu salário'}</div>
        </div>
      </div>
    </div>
  `;
}

function buildAiContext() {
  const m = getPortfolioMetrics();
  const bm = getBudgetMetrics();
  const monthRows = state.data.transactions.filter(t => String(t.date || '').startsWith(state.month) && t.type === 'despesa' && t.category !== 'Pagamento Fatura');
  const catMap = {};
  for (const r of monthRows) catMap[r.category || 'Outros'] = (catMap[r.category || 'Outros'] || 0) + Number(r.amount || 0);
  const topCategories = Object.entries(catMap).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([categoria, valor]) => ({ categoria, valor: Number(valor.toFixed(2)) }));

  return {
    mesReferencia: state.month,
    patrimonioTotal: Number(m.totalPatrimonio.toFixed(2)),
    caixinhaRendaFixa: Number(m.boxesTotal.toFixed(2)),
    carteiraB3: {
      valorAtual: Number(m.invNow.toFixed(2)),
      custoTotal: Number(m.invCost.toFixed(2)),
      roiPct: Number(m.invPct.toFixed(2)),
      dividendos12m: Number(m.annualDivs.toFixed(2)),
      dyMedioPct: Number(m.avgDy.toFixed(2)),
      yocMedioPct: Number(m.avgYoC.toFixed(2))
    },
    rendaPassivaMensalEst: Number(m.totalPassiveMonthly.toFixed(2)),
    contaECartao: state.data.accountsSummary,
    orcamento: bm,
    topCategoriasGastoNoMes: topCategories,
    ativosCarteira: state.data.investments.map(i => ({
      ticker: i.ticker, kind: i.kind, qty: i.qty, pm: i.avgPrice, atual: i.lastPrice,
      dyPct: i.dyPct, bazinPrice: i.bazinPrice, targetPrice: i.targetPrice, abaixoDoTeto: getBuyStatus(i).buy
    })),
    radarCompra: state.data.watchlist.map(w => {
      const st = getBuyStatus(w);
      return { ticker: w.ticker, kind: w.kind, atual: w.lastPrice, dyPct: w.dyPct, teto: st.ceiling, margemPct: st.diffPct != null ? Number(st.diffPct.toFixed(1)) : null, abaixoDoTeto: st.buy };
    })
  };
}

function runLocalAiAnalysis(question) {
  const ctx = buildAiContext();
  const q = String(question || '').toLowerCase();
  const bm = ctx.orcamento;
  const opps = [...ctx.ativosCarteira.map(a => ({ ticker: a.ticker, atual: a.atual, teto: a.targetPrice || a.bazinPrice, dy: a.dyPct, ok: a.abaixoDoTeto, origem: 'Carteira' })),
    ...ctx.radarCompra.map(r => ({ ticker: r.ticker, atual: r.atual, teto: r.teto, dy: r.dyPct, ok: r.abaixoDoTeto, origem: 'Radar' }))]
    .filter(x => x.ok && x.atual)
    .sort((a, b) => (b.dy || 0) - (a.dy || 0));

  const lines = [];
  if (/gasto|economiz|cartao|cartão|teto|salario|salário|sobra|aport/.test(q) || !q) {
    lines.push(`📊 **Diagnóstico do Mês (${ctx.mesReferencia})**`);
    if (bm.salary > 0) {
      lines.push(`• Salário informado: ${brl(bm.salary)} | Fixos extras: ${brl(bm.extraFixed)} | Gastos no banco/cartão: ${brl(bm.totalTrackedOut)}.`);
      lines.push(`• **Capacidade livre estimada para investir:** ${brl(bm.freeMonthly)}.`);
    } else {
      lines.push(`• Você ainda não informou seu **Salário Mensal** em *Gastos & Fluxo* — preencha lá para eu calcular exatamente quanto sobra para investir.`);
    }
    if (bm.creditCap > 0) {
      const over = bm.monthCardOut - bm.creditCap;
      lines.push(over > 0
        ? `• ⚠️ **Cartão acima do seu teto:** você gastou ${brl(bm.monthCardOut)} no mês vs. seu teto de ${brl(bm.creditCap)} (+${brl(over)} acima).`
        : `• ✅ **Cartão dentro do teto:** ${brl(bm.monthCardOut)} de ${brl(bm.creditCap)} (${((bm.monthCardOut / bm.creditCap) * 100).toFixed(1)}%).`);
    }
    if (ctx.topCategoriasGastoNoMes.length) {
      lines.push(`• **Maiores gastos do mês:** ${ctx.topCategoriasGastoNoMes.slice(0, 3).map(c => `${c.categoria} (${brl(c.valor)})`).join(', ')}.`);
    }
  }

  if (/acao|ações|radar|comprar|investir|aport|dividend|onde/.test(q) || !q) {
    lines.push('');
    lines.push(`🎯 **Oportunidades de Dividendos & Aporte**`);
    lines.push(`• Patrimônio atual: ${brl(ctx.patrimonioTotal)} (Renda passiva est.: ${brl(ctx.rendaPassivaMensalEst)}/mês • DY ${ctx.carteiraB3.dyMedioPct}% • YoC ${ctx.carteiraB3.yocMedioPct}%).`);
    if (opps.length) {
      lines.push(`• **Melhores ativos abaixo do Preço-Teto agora:**`);
      for (const o of opps.slice(0, 5)) {
        lines.push(`  - **${o.ticker}** (${o.origem}): ${brl(o.atual)} vs. teto ${brl(o.teto)} • DY ${o.dy != null ? o.dy.toFixed(2) + '%' : '—'}`);
      }
      if (bm.freeMonthly > 0) {
        const extraAnnual = bm.freeMonthly * ((ctx.carteiraB3.dyMedioPct || 7) / 100);
        lines.push(`• Se você aportar ${brl(bm.freeMonthly)} este mês a ~${(ctx.carteiraB3.dyMedioPct || 7).toFixed(1)}% de DY, já soma ~**${brl(extraAnnual)}/ano** extras de dividendos.`);
      }
    } else {
      lines.push(`• Clique em **Atualizar B3** no topo para buscar as cotações e comparar seus ativos com o Preço-Teto Bazin.`);
    }
  }

  if (!lines.length) {
    lines.push(`Resumo atual (${ctx.mesReferencia}): Patrimônio ${brl(ctx.patrimonioTotal)}, Renda Passiva ${brl(ctx.rendaPassivaMensalEst)}/mês, Gastos no mês ${brl(bm.totalTrackedOut)}, Sobra p/ aporte ${brl(bm.freeMonthly)}.`);
  }
  lines.push('\n*(Análise gerada pelo motor local. Se quiser conversar livremente com o Gemini, cole sua chave gratuita do Google AI Studio em Configurar IA.)*');
  return lines.join('\n');
}

function renderResumo() {
  const m = getPortfolioMetrics();
  const targets = state.data.settings.allocTargets;
  const classes = [
    { key: 'rf', label: 'Caixinhas / RF', kind: null, val: m.classTotals.rf },
    { key: 'acao', label: 'Ações', kind: 'Ação', val: m.classTotals.acao },
    { key: 'fii', label: 'FIIs', kind: 'FII', val: m.classTotals.fii },
    { key: 'etf', label: 'ETFs', kind: 'ETF', val: m.classTotals.etf }
  ];

  const targetSum = classes.reduce((s, c) => s + Number(targets[c.key] || 0), 0);
  const aporte = Number(state.aporteInput || 0);
  const rankedClasses = classes
    .map(c => {
      const curPct = m.totalPatrimonio > 0 ? (c.val / m.totalPatrimonio) * 100 : 0;
      const tgtPct = Number(targets[c.key] || 0);
      const idealVal = (m.totalPatrimonio + aporte) * (tgtPct / (targetSum || 100));
      const gap = idealVal - c.val;
      return { ...c, curPct, tgtPct, gap };
    })
    .sort((a, b) => b.gap - a.gap);

  const topNeed = rankedClasses[0];
  const opps = [...state.data.investments, ...state.data.watchlist]
    .map(x => ({ ...x, st: getBuyStatus(x) }))
    .filter(x => x.lastPrice != null && x.st.buy)
    .sort((a, b) => (b.st.diffPct || 0) - (a.st.diffPct || 0));

  const suggestedAssets = topNeed && topNeed.kind
    ? opps.filter(o => (o.kind || 'Ação') === topNeed.kind).slice(0, 3)
    : [];

  return `
    ${state.data.isDemo ? `<div class="banner"><span>Você está vendo <strong>dados de exemplo</strong> (Caixinha + BBDC4, AURE3, ITSA4, IVVB11, MXRF11). Clique em <strong>Atualizar B3</strong> para puxar os preços reais de hoje!</span><button class="btn sm primary" id="bannerClearBtn">Limpar exemplos</button></div>` : ''}
    ${state.quotesMsg ? `<div class="banner"><span>${esc(state.quotesMsg)}</span></div>` : ''}

    <div class="grid kpis">
      <div class="card">
        <div class="kpi-label">Patrimônio Total</div>
        <div class="kpi-val">${brl(m.totalPatrimonio)}</div>
        <div class="kpi-sub">Caixinhas ${brl(m.boxesTotal)} • B3 ${brl(m.invNow)}</div>
      </div>
      <div class="card">
        <div class="kpi-label">Caixinha Nubank / Renda Fixa</div>
        <div class="kpi-val pos">${brl(m.boxesTotal)}</div>
        <div class="kpi-sub">Rendimento est.: ~${brl(m.cdiMonthly)}/mês (CDI ${m.cdiYear.toFixed(2)}% a.a.)</div>
      </div>
      <div class="card">
        <div class="kpi-label">Carteira B3 (${state.data.investments.length} ativos)</div>
        <div class="kpi-val">${brl(m.invNow)}</div>
        <div class="kpi-sub ${m.invDiff >= 0 ? 'pos' : 'neg'}">${m.invDiff >= 0 ? '+' : ''}${brl(m.invDiff)} (${m.invPct.toFixed(1)}%) vs. custo</div>
      </div>
      <div class="card">
        <div class="kpi-label">Renda Passiva Est. (B3 + RF)</div>
        <div class="kpi-val pos">${brl(m.totalPassiveMonthly)}/mês</div>
        <div class="kpi-sub">B3 ${brl(m.annualDivs)}/ano • DY ${m.avgDy.toFixed(2)}% • YoC ${m.avgYoC.toFixed(2)}%</div>
      </div>
    </div>

    ${renderAccountCard()}
    ${renderBudgetCard(true)}

    <div class="grid two-col">
      <div class="card">
        <div class="section-head">
          <h3>Alocação &amp; Metas de Aporte</h3>
          <label style="flex-direction:row;align-items:center;gap:6px">
            Aporte (R$)
            <input class="inline-input" type="number" step="50" min="0" id="aporteInput" value="${aporte}">
          </label>
        </div>
        ${classes.map(c => {
          const pct = m.totalPatrimonio > 0 ? (c.val / m.totalPatrimonio) * 100 : 0;
          const tgt = Number(targets[c.key] || 0);
          return `<div class="bar-row" style="grid-template-columns:110px 1fr 56px 72px">
            <span>${esc(c.label)}</span>
            <div class="bar-track"><div class="bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
            <strong style="text-align:right">${pct.toFixed(1)}%</strong>
            <input class="inline-input" style="width:68px!important" type="number" min="0" max="100" step="1" title="Meta %" value="${tgt}" data-alloc-target="${c.key}">
          </div>`;
        }).join('')}
        ${topNeed && aporte > 0 ? `
          <div class="hint-box">
            <strong>Sugestão para aportar ${brl(aporte)}:</strong> priorize <strong>${esc(topNeed.label)}</strong> (atual ${topNeed.curPct.toFixed(1)}% vs. meta ${topNeed.tgtPct}%).
            ${topNeed.kind
              ? (suggestedAssets.length
                  ? `Abaixo do teto agora: ${suggestedAssets.map(a => `<strong>${esc(a.ticker)}</strong> (+${a.st.diffPct.toFixed(1)}%)`).join(', ')}.`
                  : 'Nenhum ativo dessa classe está abaixo do Preço-Teto no momento.')
              : 'Reforce sua Caixinha / Reserva de oportunidade.'}
          </div>
        ` : ''}
      </div>

      <div class="card">
        <h3>Oportunidades Abaixo do Preço-Teto</h3>
        ${opps.length ? `<div class="table-wrap"><table><thead><tr><th>Ativo</th><th>Atual</th><th>Teto</th><th>Margem</th></tr></thead><tbody>
          ${opps.slice(0, 6).map(o => `<tr>
            <td><strong>${esc(o.ticker)}</strong></td>
            <td>${brl(o.lastPrice)}</td>
            <td>${brl(o.st.ceiling)}</td>
            <td><span class="badge-buy">+${o.st.diffPct.toFixed(1)}%</span></td>
          </tr>`).join('')}
        </tbody></table></div>` : '<p class="muted">Clique em <strong>Atualizar B3</strong> no topo para comparar as cotações atuais com o Preço-Teto.</p>'}
      </div>
    </div>

    <div class="card">
      <div class="section-head">
        <h3>Minhas Caixinhas / Renda Fixa</h3>
        <label style="flex-direction:row;align-items:center;gap:6px">
          CDI anual (%)
          <input class="inline-input" type="number" step="0.25" min="0" id="cdiRateInput" value="${m.cdiYear}">
        </label>
      </div>
      <form id="boxForm" class="form-grid" style="margin-bottom:14px">
        <label style="grid-column:span 2">Nome da Caixinha / Reserva<input id="boxName" placeholder="Ex.: Caixinha Nubank Reserva" required></label>
        <label>Saldo Atual (R$)<input type="number" step="0.01" id="boxBal" required></label>
        <label>% do CDI<input type="number" step="1" id="boxCdi" value="100"></label>
        <button class="btn primary" type="submit">Adicionar Caixinha</button>
      </form>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Caixinha</th><th>% CDI</th><th>Saldo Atual (editar direto)</th><th></th></tr></thead>
          <tbody>
            ${state.data.boxes.map(b => `<tr>
              <td><strong>${esc(b.name)}</strong></td>
              <td>${b.cdiPct || 100}% CDI</td>
              <td><input class="inline-input" type="number" step="0.01" value="${b.balance}" data-box-bal="${esc(b.id)}"></td>
              <td><button class="btn sm" data-del-box="${esc(b.id)}">Excluir</button></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

const MONTH_NAMES_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function analyzeDivSchedule(item) {
  const hist = Array.isArray(item.divHistory) ? item.divHistory.filter(h => h.date && h.amount > 0) : [];
  if (!hist.length) {
    return {
      freq: Number(item.divs12m || 0) > 0 ? 'Anual / Irregular' : 'Sem proventos',
      monthsLabel: '—',
      lastDate: null,
      lastAmt: null,
      nextEst: '—'
    };
  }
  const uniqueMonths = [...new Set(hist.map(h => h.date.slice(0, 7)))].sort();
  const count = uniqueMonths.length;
  let freq = 'Esporádico';
  let stepMonths = 0;
  if (count >= 10) { freq = 'Mensal'; stepMonths = 1; }
  else if (count >= 5) { freq = 'Bimestral'; stepMonths = 2; }
  else if (count >= 3) { freq = 'Trimestral'; stepMonths = 3; }
  else if (count === 2) { freq = 'Semestral'; stepMonths = 6; }
  else if (count === 1) { freq = 'Anual'; stepMonths = 12; }

  const calMonths = [...new Set(uniqueMonths.map(ym => Number(ym.slice(5, 7))))].sort((a, b) => a - b);
  const monthsLabel = freq === 'Mensal' ? 'Todo mês' : calMonths.map(m => MONTH_NAMES_PT[m - 1]).join(', ');

  const last = hist[hist.length - 1];
  let nextEst = '—';
  if (stepMonths > 0 && last?.date) {
    const [ly, lm] = last.date.slice(0, 7).split('-').map(Number);
    const nowYm = new Date().toISOString().slice(0, 7);
    let dt = new Date(ly, lm - 1 + stepMonths, 1);
    let guard = 0;
    while (`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}` < nowYm && guard < 12) {
      dt = new Date(dt.getFullYear(), dt.getMonth() + stepMonths, 1);
      guard++;
    }
    nextEst = `${MONTH_NAMES_PT[dt.getMonth()]}/${String(dt.getFullYear()).slice(2)}`;
  }

  return {
    freq,
    monthsLabel,
    lastDate: last?.date || null,
    lastAmt: last?.amount ?? null,
    nextEst
  };
}

function buildSimSvg(simResult) {
  const rows = simResult.rows;
  if (!rows.length) return '';
  const W = 720, H = 210, padL = 14, padR = 14, padT = 16, padB = 24;
  const maxVal = Math.max(...rows.map(r => r.balance), 1);
  const xAt = idx => padL + (idx / Math.max(rows.length - 1, 1)) * (W - padL - padR);
  const yAt = val => H - padB - (val / maxVal) * (H - padT - padB);

  const balPts = rows.map((r, i) => `${xAt(i).toFixed(1)},${yAt(r.balance).toFixed(1)}`).join(' ');
  const conPts = rows.map((r, i) => `${xAt(i).toFixed(1)},${yAt(r.contributed).toFixed(1)}`).join(' ');
  const areaPts = `${xAt(0).toFixed(1)},${(H - padB).toFixed(1)} ${balPts} ${xAt(rows.length - 1).toFixed(1)},${(H - padB).toFixed(1)}`;

  return `
    <svg viewBox="0 0 ${W} ${H}" class="sim-chart" preserveAspectRatio="none">
      <polygon points="${areaPts}" fill="var(--accent-soft)" />
      <polyline points="${conPts}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5,4" />
      <polyline points="${balPts}" fill="none" stroke="var(--accent)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <div class="legend">
      <span><span class="legend-dot" style="background:var(--accent)"></span>Patrimônio Projetado (${brl(simResult.finalBalance)})</span>
      <span><span class="legend-dot" style="background:var(--muted)"></span>Total Aportado (${brl(simResult.totalContributed)})</span>
    </div>
  `;
}

function renderProventos() {
  const m = getPortfolioMetrics();
  const goal = Math.max(1, Number(state.data.settings.passiveGoalMonthly || 500));
  const goalPct = Math.min(100, (m.totalPassiveMonthly / goal) * 100);
  const refDy = m.avgDy > 0 ? m.avgDy : 7;
  const missingMonthly = Math.max(0, goal - m.totalPassiveMonthly);
  const neededCapital = refDy > 0 ? (missingMonthly * 12) / (refDy / 100) : 0;

  // Calendário dos últimos 12 meses com base nos eventos reais do Yahoo Finance × qtd atual
  const monthKeys = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
    monthKeys.push(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
  }
  const monthTotals = Object.fromEntries(monthKeys.map(k => [k, 0]));
  let missingHistory = false;
  for (const inv of state.data.investments) {
    if (Array.isArray(inv.divHistory) && inv.divHistory.length) {
      for (const ev of inv.divHistory) {
        const ym = ev.date.slice(0, 7);
        if (ym in monthTotals) monthTotals[ym] += inv.qty * Number(ev.amount || 0);
      }
    } else if (Number(inv.divs12m || 0) > 0) {
      missingHistory = true;
      const perMonth = (inv.qty * Number(inv.divs12m || 0)) / 12;
      monthKeys.forEach(k => { monthTotals[k] += perMonth; });
    }
  }
  const maxMonthVal = Math.max(...Object.values(monthTotals), 1);

  const simCfg = state.data.settings.sim;
  const simInitial = simCfg.initial != null ? Number(simCfg.initial) : Math.round(m.totalPatrimonio);
  const simRes = simulateSnowball({
    initial: simInitial,
    monthly: Number(simCfg.monthly ?? 500),
    years: Math.max(1, Math.min(40, Number(simCfg.years ?? 10))),
    growthPct: Number(simCfg.growthPct ?? 4),
    dyPct: Number(simCfg.dyPct ?? 7),
    reinvest: simCfg.reinvest !== false
  });

  const sortedInvs = [...state.data.investments]
    .map(i => {
      const divAno = i.qty * Number(i.divs12m || 0);
      const yoc = i.avgPrice > 0 && i.divs12m != null ? (Number(i.divs12m) / i.avgPrice) * 100 : null;
      const sched = analyzeDivSchedule(i);
      return { ...i, divAno, yoc, sched };
    })
    .sort((a, b) => b.divAno - a.divAno);

  const received = [...state.data.dividendsReceived].sort((a, b) => b.date.localeCompare(a.date));
  const receivedTotal = received.reduce((s, r) => s + Number(r.amount || 0), 0);

  return `
    <div class="grid kpis">
      <div class="card">
        <div class="kpi-label">Renda Passiva Estimada</div>
        <div class="kpi-val pos">${brl(m.totalPassiveMonthly)}/mês</div>
        <div class="kpi-sub">B3 ${brl(m.monthlyDivs)} + Caixinha ${brl(m.cdiMonthly)} (${brl((m.totalPassiveMonthly * 12))}/ano)</div>
      </div>
      <div class="card">
        <div class="kpi-label">Dividendos B3 (Base 12m)</div>
        <div class="kpi-val pos">${brl(m.annualDivs)}/ano</div>
        <div class="kpi-sub">Média de ${brl(m.monthlyDivs)}/mês na carteira atual</div>
      </div>
      <div class="card">
        <div class="kpi-label">Yield on Cost (YoC) vs. DY</div>
        <div class="kpi-val">${m.avgYoC.toFixed(2)}%</div>
        <div class="kpi-sub">Sobre seu preço médio • DY atual: ${m.avgDy.toFixed(2)}%</div>
      </div>
      <div class="card">
        <div class="kpi-label">Proventos Registrados</div>
        <div class="kpi-val">${brl(receivedTotal)}</div>
        <div class="kpi-sub">${received.length} lançamento(s) recebidos na conta</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px">
      <div class="section-head">
        <h3>Meta de Renda Passiva Mensal</h3>
        <label style="flex-direction:row;align-items:center;gap:6px">
          Meta (R$/mês)
          <input class="inline-input" type="number" step="50" min="10" id="passiveGoalInput" value="${goal}">
        </label>
      </div>
      <div class="goal-track"><div class="goal-fill" style="width:${goalPct.toFixed(1)}%"></div></div>
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:13px">
        <span><strong>${goalPct.toFixed(1)}%</strong> concluído (${brl(m.totalPassiveMonthly)} de ${brl(goal)}/mês)</span>
        <span class="muted">${missingMonthly > 0
          ? `Faltam ${brl(missingMonthly)}/mês (~${brl(neededCapital)} investidos a ${refDy.toFixed(1)}% a.a.)`
          : 'Meta mensal atingida!'}</span>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px">
      <div class="section-head">
        <h3>Projeção Mensal de Dividendos B3 (Últimos 12 meses pela sua posição atual)</h3>
        ${missingHistory ? '<span class="muted">Clique em <strong>Atualizar B3</strong> para carregar as datas exatas de pagamento.</span>' : ''}
      </div>
      <div class="month-bars">
        ${monthKeys.map(k => {
          const val = monthTotals[k] || 0;
          const hPct = Math.max(2, (val / maxMonthVal) * 100);
          const lbl = `${k.slice(5, 7)}/${k.slice(2, 4)}`;
          return `<div class="month-col" title="${lbl}: ${brl(val)}">
            <span class="month-val">${val > 0 ? brl(val).replace('R$', '').trim() : '0'}</span>
            <div class="month-bar-wrap"><div class="month-bar" style="height:${hPct.toFixed(1)}%"></div></div>
            <span class="month-lbl">${lbl}</span>
          </div>`;
        }).join('')}
      </div>
    </div>

    <div class="card" style="margin-bottom:16px">
      <div class="section-head">
        <h3>Simulador Bola de Neve (Construção de Patrimônio &amp; Dividendos)</h3>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn sm" id="simUsePatrimonyBtn">Usar meu patrimônio (${brl(m.totalPatrimonio)})</button>
          ${m.avgDy > 0 ? `<button class="btn sm" id="simUseDyBtn">Usar DY da carteira (${m.avgDy.toFixed(2)}%)</button>` : ''}
        </div>
      </div>
      <div class="form-grid" style="margin-bottom:14px">
        <label>Patrimônio Inicial (R$)<input type="number" step="100" min="0" id="simInitial" value="${simInitial}"></label>
        <label>Aporte Mensal (R$)<input type="number" step="50" min="0" id="simMonthly" value="${simCfg.monthly ?? 500}"></label>
        <label>Prazo (Anos)<input type="number" step="1" min="1" max="40" id="simYears" value="${simCfg.years ?? 10}"></label>
        <label>Valorização (% a.a.)<input type="number" step="0.5" id="simGrowth" value="${simCfg.growthPct ?? 4}"></label>
        <label>Dividend Yield (% a.a.)<input type="number" step="0.5" min="0" id="simDy" value="${simCfg.dyPct ?? 7}"></label>
        <label class="check-label"><input type="checkbox" id="simReinvest" ${simCfg.reinvest !== false ? 'checked' : ''}> Reinvestir dividendos</label>
      </div>
      <div class="grid kpis" style="margin-bottom:14px">
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Patrimônio Final (${simCfg.years ?? 10} anos)</div>
          <div class="kpi-val pos">${brl(simRes.finalBalance)}</div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Total Aportado do Bolso</div>
          <div class="kpi-val">${brl(simRes.totalContributed)}</div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Dividendos Acumulados</div>
          <div class="kpi-val pos">${brl(simRes.totalDivs)}</div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Renda Passiva no Final</div>
          <div class="kpi-val pos">${brl(simRes.finalMonthlyPassive)}/mês</div>
        </div>
      </div>
      ${buildSimSvg(simRes)}
      <div class="table-wrap" style="margin-top:12px;max-height:240px;overflow-y:auto">
        <table>
          <thead><tr><th>Ano</th><th>Patrimônio</th><th>Aportado</th><th>Dividendos/Ano</th><th>Renda Mensal Est.</th></tr></thead>
          <tbody>
            ${simRes.rows.map(r => `<tr>
              <td><strong>Ano ${r.year}</strong></td>
              <td><strong>${brl(r.balance)}</strong></td>
              <td>${brl(r.contributed)}</td>
              <td class="pos">${brl(r.yearDivs)}</td>
              <td class="pos">${brl(r.monthlyPassive)}/mês</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid two-col">
      <div class="card">
        <h3>Agenda &amp; Renda por Ativo (Base 12m)</h3>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Ativo</th><th>Frequência</th><th>Meses</th><th>Último (Data-Com)</th><th>Próx. Est.</th><th>YoC</th><th>Div/Ano</th></tr></thead>
            <tbody>
              ${sortedInvs.map(i => `<tr>
                <td><strong>${esc(i.ticker)}</strong><br><span class="muted">${i.qty} cotas</span></td>
                <td><span class="pill">${esc(i.sched.freq)}</span></td>
                <td class="muted">${esc(i.sched.monthsLabel)}</td>
                <td>${i.sched.lastDate ? `${esc(i.sched.lastDate)}<br><small class="pos">${brl(i.sched.lastAmt)}/cota</small>` : '—'}</td>
                <td><strong>${esc(i.sched.nextEst)}</strong></td>
                <td>${i.yoc != null ? i.yoc.toFixed(2) + '%' : '—'}</td>
                <td class="pos">${i.divAno > 0 ? brl(i.divAno) : '—'}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <h3>Registrar Provento Recebido</h3>
        <form id="divForm" class="form-grid" style="margin-bottom:12px">
          <label>Data<input type="date" id="divDate" value="${new Date().toISOString().slice(0, 10)}" required></label>
          <label>Ticker<input id="divTicker" placeholder="BBAS3" required></label>
          <label>Tipo<select id="divKind"><option>Dividendo</option><option>JCP</option><option>Rendimento FII</option></select></label>
          <label>Valor Líquido (R$)<input type="number" step="0.01" min="0.01" id="divAmt" required></label>
          <button class="btn primary" type="submit">Registrar</button>
        </form>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Data</th><th>Ativo</th><th>Tipo</th><th>Valor</th><th></th></tr></thead>
            <tbody>
              ${received.length ? received.slice(0, 20).map(r => `<tr>
                <td>${esc(r.date)}</td>
                <td><strong>${esc(r.ticker)}</strong></td>
                <td><span class="pill">${esc(r.kind)}</span></td>
                <td class="pos">${brl(r.amount)}</td>
                <td><button class="btn sm" data-del-div="${esc(r.id)}">Excluir</button></td>
              </tr>`).join('') : '<tr><td colspan="5" class="muted">Nenhum provento registrado manualmente ainda.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
}

function renderCarteira() {
  const m = getPortfolioMetrics();
  const invs = state.data.investments;
  const totalCur = invs.reduce((s, i) => s + i.qty * (i.lastPrice ?? i.avgPrice), 0);
  const list = state.data.watchlist;
  return `
    <div class="grid kpis">
      <div class="card">
        <div class="kpi-label">Valor Atual da Carteira</div>
        <div class="kpi-val">${brl(m.invNow)}</div>
        <div class="kpi-sub">Custo investido: ${brl(m.invCost)}</div>
      </div>
      <div class="card">
        <div class="kpi-label">ROI / Rentabilidade</div>
        <div class="kpi-val ${m.invDiff >= 0 ? 'pos' : 'neg'}">${m.invPct >= 0 ? '+' : ''}${m.invPct.toFixed(2)}%</div>
        <div class="kpi-sub">${m.invDiff >= 0 ? '+' : ''}${brl(m.invDiff)} sobre o custo</div>
      </div>
      <div class="card">
        <div class="kpi-label">Dividendos 12m Est.</div>
        <div class="kpi-val pos">${brl(m.annualDivs)}/ano</div>
        <div class="kpi-sub">~${brl(m.monthlyDivs)}/mês • DY ${m.avgDy.toFixed(2)}% • YoC ${m.avgYoC.toFixed(2)}%</div>
      </div>
      <div class="card">
        <div class="kpi-label">Ativos na Carteira / Radar</div>
        <div class="kpi-val">${invs.length} / ${list.length}</div>
        <div class="kpi-sub">Na carteira e monitorados</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px">
      <div class="section-head">
        <h3>Minha Carteira (${invs.length} ativos)</h3>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ativo</th><th>Qtd</th><th>PM</th><th>Atual</th><th>Total</th><th>Peso</th><th>ROI (Lucro/Prej.)</th><th>DY 12m</th><th>YoC</th><th>Div/Ano</th><th>Teto</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${invs.map(i => {
              const cur = i.lastPrice ?? i.avgPrice;
              const totCost = i.qty * i.avgPrice;
              const totCur = i.qty * cur;
              const diff = totCur - totCost;
              const pct = totCost > 0 ? (diff / totCost) * 100 : 0;
              const peso = totalCur > 0 ? (totCur / totalCur) * 100 : 0;
              const divAno = i.qty * Number(i.divs12m || 0);
              const yoc = i.avgPrice > 0 && i.divs12m != null ? (Number(i.divs12m) / i.avgPrice) * 100 : null;
              const st = getBuyStatus(i);
              return `<tr>
                <td><strong>${esc(i.ticker)}</strong><br><span class="muted">${esc(i.kind || 'Ação')}</span></td>
                <td><input class="inline-input" type="number" min="1" value="${i.qty}" data-inv-qty="${esc(i.id)}"></td>
                <td>${brl(i.avgPrice)}</td>
                <td>${i.lastPrice != null ? brl(i.lastPrice) : '<span class="muted">Atualize B3</span>'}</td>
                <td><strong>${brl(totCur)}</strong></td>
                <td>${peso.toFixed(1)}%</td>
                <td class="${diff >= 0 ? 'pos' : 'neg'}"><strong>${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%</strong><br><small>${diff >= 0 ? '+' : ''}${brl(diff)}</small></td>
                <td>${i.dyPct != null ? i.dyPct.toFixed(2) + '%' : '—'}</td>
                <td>${yoc != null ? yoc.toFixed(2) + '%' : '—'}</td>
                <td class="pos">${divAno > 0 ? brl(divAno) : '—'}</td>
                <td><input class="inline-input" type="number" step="0.01" placeholder="${i.bazinPrice ? 'Bazin ' + i.bazinPrice : 'Definir'}" value="${i.targetPrice ?? ''}" data-inv-target="${esc(i.id)}"></td>
                <td>${i.lastPrice != null && st.ceiling ? (st.buy ? `<span class="badge-buy">COMPRAR (+${st.diffPct.toFixed(1)}%)</span>` : `<span class="badge-wait">ACIMA (${st.diffPct.toFixed(1)}%)</span>`) : '—'}</td>
                <td><button class="btn sm" data-del-inv="${esc(i.id)}">Excluir</button></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px">
      <h3>Adicionar Ativo Manualmente (Ação, ETF ou FII)</h3>
      <form id="invForm" class="form-grid">
        <label>Ticker (ex.: BBDC4, AURE3, IVVB11)<input id="invTicker" placeholder="BBDC4" required></label>
        <label>Tipo<select id="invKind"><option>Ação</option><option>FII</option><option>ETF</option></select></label>
        <label>Quantidade<input type="number" step="1" min="1" id="invQty" required></label>
        <label>Preço Médio (R$)<input type="number" step="0.01" id="invAvg" required></label>
        <label>Preço-Teto (opcional)<input type="number" step="0.01" id="invTarget" placeholder="Auto Bazin 6%"></label>
        <button class="btn primary" type="submit">Salvar ativo</button>
      </form>
    </div>

    <div class="card" style="margin-bottom:16px">
      <h3>Radar de Compra (${list.length} monitorados)</h3>
      <p class="muted" style="margin-top:0">Se você não definir um Preço-Teto manual, o sistema calcula o <strong>Preço-Teto Bazin (DY 6% a.a.)</strong> com base nos dividendos dos últimos 12 meses.</p>
      <form id="watchForm" class="form-grid" style="margin-bottom:14px">
        <label>Ticker (ex.: BBAS3, TAEE11, CMIG4)<input id="wTicker" placeholder="BBAS3" required></label>
        <label>Tipo<select id="wKind"><option>Ação</option><option>FII</option><option>ETF</option></select></label>
        <label>Seu Preço-Teto (R$)<input type="number" step="0.01" id="wTarget" placeholder="Ex.: 27,00"></label>
        <label style="grid-column:span 2">Motivo / Tese<input id="wNote" placeholder="Ex.: Paga bons dividendos"></label>
        <button class="btn primary" type="submit">Monitorar</button>
      </form>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ativo</th><th>Cotação</th><th>DY 12m</th><th>Teto Bazin (6%)</th><th>Seu Teto</th><th>Status</th><th>Nota</th><th></th></tr></thead>
          <tbody>
            ${list.map(w => {
              const st = getBuyStatus(w);
              return `<tr>
                <td><strong>${esc(w.ticker)}</strong><br><span class="muted">${esc(w.kind || 'Ação')}</span></td>
                <td>${w.lastPrice != null ? brl(w.lastPrice) : '<span class="muted">Atualize B3</span>'}</td>
                <td>${w.dyPct != null ? w.dyPct.toFixed(2) + '%' : '—'}</td>
                <td>${w.bazinPrice != null ? brl(w.bazinPrice) : '—'}</td>
                <td><input class="inline-input" type="number" step="0.01" value="${w.targetPrice ?? ''}" data-w-target="${esc(w.id)}"></td>
                <td>${w.lastPrice != null && st.ceiling ? (st.buy ? `<span class="badge-buy">ABAIXO (+${st.diffPct.toFixed(1)}%)</span>` : `<span class="badge-wait">AGUARDAR (${st.diffPct.toFixed(1)}%)</span>`) : '—'}</td>
                <td class="muted">${esc(w.note || '')}</td>
                <td><button class="btn sm" data-del-watch="${esc(w.id)}">Remover</button></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <details class="fold">
        <summary>Importar Posição via Planilha da B3 (.xlsx) <span class="muted">clique para abrir</span></summary>
        <div class="dropzone" style="margin-bottom:8px">
          <p style="margin:0 0 8px">Na <strong>Área do Investidor da B3</strong> → <strong>Posição</strong> → <strong>Exportar Excel (<code>.xlsx</code>)</strong>:</p>
          <input type="file" id="b3File" accept=".xlsx" style="max-width:360px">
        </div>
        ${state.b3Msg ? `<p class="muted" style="margin:6px 0">${esc(state.b3Msg)}</p>` : ''}
        ${state.b3Preview.length ? `
          <div style="display:flex;justify-content:space-between;align-items:center;margin:10px 0 8px">
            <strong>${state.b3Preview.length} ativos lidos da planilha B3</strong>
            <div style="display:flex;gap:8px">
              <button class="btn sm" id="cancelB3Btn">Cancelar</button>
              <button class="btn sm primary" id="confirmB3Btn">Aplicar na Carteira &amp; Atualizar Cotações</button>
            </div>
          </div>
          <div class="table-wrap"><table><thead><tr><th>Ticker</th><th>Tipo</th><th>Qtd</th><th>Preço ref.</th></tr></thead><tbody>
            ${state.b3Preview.map(x => `<tr><td><strong>${esc(x.ticker)}</strong></td><td>${esc(x.kind)}</td><td>${x.qty}</td><td>${x.avgPrice ? brl(x.avgPrice) : '—'}</td></tr>`).join('')}
          </tbody></table></div>
        ` : ''}
      </details>
    </div>
  `;
}

function renderGastos() {
  const allRows = [...state.data.transactions].sort((a, b) => b.date.localeCompare(a.date));
  const p = state.pluggyCfg || { clientId: '', hasSecret: false, itemIds: [] };
  const pv = state.pluggyPreview;

  const baseRows = state.gastosAllMonths ? allRows : allRows.filter(r => String(r.date || '').startsWith(state.month));
  const q = (state.gastosSearch || '').trim().toLowerCase();
  const filteredRows = baseRows.filter(r =>
    (state.gastosFilter === 'all' || r.method === state.gastosFilter) &&
    (state.gastosType === 'all' || r.type === state.gastosType) &&
    (!q || String(r.desc || '').toLowerCase().includes(q) || String(r.category || '').toLowerCase().includes(q))
  );

  const despesas = filteredRows.filter(r => r.type === 'despesa');
  const receitas = filteredRows.filter(r => r.type === 'receita');
  const totDesp = despesas.reduce((s, r) => s + Number(r.amount || 0), 0);
  const totRec = receitas.reduce((s, r) => s + Number(r.amount || 0), 0);
  const totCard = baseRows.filter(r => r.type === 'despesa' && r.method === 'credito').reduce((s, r) => s + Number(r.amount || 0), 0);
  const totDebit = baseRows.filter(r => r.type === 'despesa' && r.method !== 'credito').reduce((s, r) => s + Number(r.amount || 0), 0);

  const catMap = {};
  for (const r of despesas) {
    const c = r.category || 'Outros';
    catMap[c] = (catMap[c] || 0) + Number(r.amount || 0);
  }
  const catList = Object.entries(catMap).sort((a, b) => b[1] - a[1]);

  const monthSet = [...new Set(allRows.map(r => String(r.date || '').slice(0, 7)).filter(Boolean))].sort();
  const last6Keys = monthSet.filter(m => m <= state.month).slice(-6);
  const fallbackKeys = [];
  if (!last6Keys.length) {
    const baseDate = new Date(Number(state.month.slice(0, 4)), Number(state.month.slice(5, 7)) - 1, 1);
    for (let i = 5; i >= 0; i--) {
      const dt = new Date(baseDate.getFullYear(), baseDate.getMonth() - i, 1);
      fallbackKeys.push(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
    }
  }
  const chartKeys = last6Keys.length ? last6Keys : fallbackKeys;
  const chartTotals = chartKeys.map(k => ({
    key: k,
    out: allRows.filter(r => r.type === 'despesa' && String(r.date || '').startsWith(k)).reduce((s, r) => s + Number(r.amount || 0), 0),
    in: allRows.filter(r => r.type === 'receita' && String(r.date || '').startsWith(k)).reduce((s, r) => s + Number(r.amount || 0), 0)
  }));
  const max6 = Math.max(...chartTotals.map(x => Math.max(x.out, x.in)), 1);

  const futureCardMap = {};
  for (const r of allRows) {
    if (r.type === 'despesa' && r.method === 'credito' && r.category !== 'Pagamento Fatura') {
      const ym = String(r.date || '').slice(0, 7);
      if (ym >= state.month) futureCardMap[ym] = (futureCardMap[ym] || 0) + Number(r.amount || 0);
    }
  }
  const futureCardList = Object.entries(futureCardMap).sort((a, b) => a[0].localeCompare(b[0])).slice(0, 12);
  const maxFutureCard = Math.max(...futureCardList.map(x => x[1]), 1);

  const byDay = [];
  const dayMap = new Map();
  for (const r of filteredRows.slice(0, 150)) {
    if (!dayMap.has(r.date)) {
      const grp = { date: r.date, items: [] };
      dayMap.set(r.date, grp);
      byDay.push(grp);
    }
    dayMap.get(r.date).items.push(r);
  }

  return `
    <div class="card" style="margin-bottom:16px">
      <div class="section-head">
        <h3>Conexão Automática — Meu Pluggy (Open Finance)</h3>
        ${p.clientId && p.hasSecret ? `<button class="btn primary sm" id="pluggySyncBtn">Sincronizar Pluggy agora</button>` : ''}
      </div>
      <details class="fold" ${!(p.clientId && p.hasSecret) ? 'open' : ''}>
        <summary class="muted">Configurar credenciais Pluggy (${p.clientId && p.hasSecret ? 'conectado' : 'pendente'})</summary>
        <form id="pluggyForm" class="form-grid" style="margin-bottom:10px">
          <label>Client ID<input id="pluggyClientId" value="${esc(p.clientId || '')}" placeholder="uuid do Client ID" required></label>
          <label>Client Secret<input type="password" id="pluggyClientSecret" placeholder="${p.hasSecret ? '•••••••• (salvo — deixe vazio para manter)' : 'Cole seu Client Secret'}"></label>
          <label>Item ID(s) (opcional)<input id="pluggyItemIds" value="${esc((p.itemIds || []).join(', '))}" placeholder="uuid1, uuid2"></label>
          <button class="btn" type="submit">Salvar credenciais</button>
        </form>
      </details>
      ${state.pluggyMsg ? `<p class="muted" style="margin:6px 0">${esc(state.pluggyMsg)}</p>` : ''}
      ${pv ? `
        <div class="hint-box">
          <strong>Retorno do Pluggy (${pv.accounts.length} contas • ${pv.activeInvCount} investimentos ativos • ${pv.transactions.length} transações):</strong>
          ${pv.accounts.length ? `<div style="margin-top:6px"><strong>Contas:</strong> ${pv.accounts.map(a => `${esc(a.name)} (${brl(a.balance)})`).join(' • ')}</div>` : ''}
          ${pv.activeInvCount ? `<div style="margin-top:6px"><strong>Renda Fixa/CDBs:</strong> ${brl(pv.fixedIncomeTotal)} • <strong>Renda Variável (${pv.equityList.length}):</strong> ${pv.equityList.map(iv => `${esc(iv.code)} (${iv.quantity})`).join(', ')}</div>` : '<div class="muted" style="margin-top:6px">Nenhum investimento ativo retornado via Open Finance.</div>'}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
            <button class="btn sm primary" id="pluggyApplyAllBtn">Aplicar Tudo (Caixinha + B3 + ${pv.newTxCount} Gastos)</button>
            ${pv.activeInvCount ? `<button class="btn sm" id="pluggyApplyPortfolioBtn">Só Caixinha &amp; Carteira B3</button>` : ''}
            ${pv.newTxCount > 0 ? `<button class="btn sm" id="pluggyImportTxBtn">Só ${pv.newTxCount} transações novas</button>` : ''}
          </div>
        </div>
      ` : ''}
    </div>

    ${renderAccountCard()}
    ${renderBudgetCard(false)}

    ${futureCardList.length ? `
      <div class="card" style="margin-bottom:16px">
        <div class="section-head">
          <h3>Parcelas &amp; Faturas do Cartão por Mês (a partir de ${esc(state.month)})</h3>
          <span class="muted">Clique em um mês para filtrar • Total nestes meses: ${brl(futureCardList.reduce((s, x) => s + x[1], 0))}</span>
        </div>
        <div class="month-bars" style="grid-template-columns:repeat(${futureCardList.length},minmax(48px,1fr));height:160px">
          ${futureCardList.map(([ym, val]) => {
            const hPct = Math.max(4, (val / maxFutureCard) * 100);
            const lbl = `${ym.slice(5, 7)}/${ym.slice(2, 4)}`;
            return `<div class="month-col" style="cursor:pointer" data-jump-month="${esc(ym)}" title="Ver ${lbl}: ${brl(val)}">
              <span class="month-val">${brl(val).replace('R$', '').trim()}</span>
              <div class="month-bar-wrap"><div class="month-bar" style="height:${hPct.toFixed(1)}%;background:var(--warn)"></div></div>
              <span class="month-lbl">${lbl}</span>
            </div>`;
          }).join('')}
        </div>
      </div>
    ` : ''}

    <div class="card" style="margin-bottom:16px">
      <div class="section-head">
        <h3>Fluxo de Caixa &amp; Gastos ${state.gastosAllMonths ? '(Todos os meses)' : `(${esc(state.month)})`}</h3>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <button class="btn sm" id="prevMonthBtn" title="Mês anterior">‹</button>
          <input type="month" id="gastosMonthInput" value="${esc(state.month)}" style="width:auto">
          <button class="btn sm" id="nextMonthBtn" title="Próximo mês">›</button>
          <button class="btn sm ${state.gastosAllMonths ? 'primary' : ''}" id="allMonthsBtn">Todos os meses</button>
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px">
        <input id="gastosSearchInput" value="${esc(state.gastosSearch || '')}" placeholder="Buscar transação ou categoria (ex.: Spotify, Mercado)..." style="flex:1;min-width:220px">
        <button class="btn sm ${state.gastosFilter === 'all' ? 'primary' : ''}" data-gfilter="all">Todas contas</button>
        <button class="btn sm ${state.gastosFilter === 'credito' ? 'primary' : ''}" data-gfilter="credito">Cartão Crédito</button>
        <button class="btn sm ${state.gastosFilter === 'debito' ? 'primary' : ''}" data-gfilter="debito">Conta &amp; Débito</button>
        <button class="btn sm ${state.gastosType === 'all' ? 'primary' : ''}" data-gtype="all">Tudo</button>
        <button class="btn sm ${state.gastosType === 'receita' ? 'primary' : ''}" data-gtype="receita">Entradas</button>
        <button class="btn sm ${state.gastosType === 'despesa' ? 'primary' : ''}" data-gtype="despesa">Saídas</button>
      </div>

      <div class="grid kpis" style="margin-bottom:14px">
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Saídas / Despesas</div>
          <div class="kpi-val neg">${brl(totDesp)}</div>
          <div class="kpi-sub">Cartão ${brl(totCard)} • Conta ${brl(totDebit)}</div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Entradas / Receitas</div>
          <div class="kpi-val pos">${brl(totRec)}</div>
          <div class="kpi-sub">${receitas.length} lançamento(s)</div>
        </div>
        <div class="card" style="background:var(--surface2)">
          <div class="kpi-label">Balanço</div>
          <div class="kpi-val ${totRec - totDesp >= 0 ? 'pos' : 'neg'}">${brl(totRec - totDesp)}</div>
          <div class="kpi-sub">${filteredRows.length} lançamentos exibidos</div>
        </div>
      </div>

      <div class="grid two-col" style="margin-bottom:0">
        <div>
          <h3>Despesas por Categoria</h3>
          ${catList.length ? catList.map(([cat, val], idx) => {
            const pct = totDesp > 0 ? (val / totDesp) * 100 : 0;
            const color = CAT_COLORS[idx % CAT_COLORS.length];
            return `<div class="bar-row" style="grid-template-columns:135px 1fr 115px">
              <span>${esc(cat)}</span>
              <div class="bar-track"><div class="bar-fill" style="width:${pct.toFixed(1)}%;background:${color}"></div></div>
              <strong style="text-align:right">${brl(val)} (${pct.toFixed(0)}%)</strong>
            </div>`;
          }).join('') : '<p class="muted">Sem despesas registradas neste período.</p>'}
        </div>
        <div>
          <h3>Evolução Mensal (Saídas vs Entradas)</h3>
          <div class="month-bars" style="grid-template-columns:repeat(${chartTotals.length},minmax(44px,1fr));height:165px">
            ${chartTotals.map(x => {
              const hOut = Math.max(2, (x.out / max6) * 100);
              const lbl = `${x.key.slice(5, 7)}/${x.key.slice(2, 4)}`;
              return `<div class="month-col" title="${lbl} — Saídas: ${brl(x.out)} | Entradas: ${brl(x.in)}">
                <span class="month-val">${x.out > 0 ? brl(x.out).replace('R$', '').trim() : '0'}</span>
                <div class="month-bar-wrap"><div class="month-bar" style="height:${hOut.toFixed(1)}%;background:var(--err)"></div></div>
                <span class="month-lbl">${lbl}</span>
              </div>`;
            }).join('')}
          </div>
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px">
      <details class="fold">
        <summary>Importar Extrato / Fatura Nubank manualmente (CSV ou OFX) <span class="muted">clique para abrir</span></summary>
        <div class="dropzone">
          <p style="margin:0 0 8px">Selecione <strong>1 ou vários</strong> arquivos <code>.csv</code> / <code>.ofx</code> de uma vez — duplicados são ignorados automaticamente:</p>
          <input type="file" id="importFile" accept=".csv,.ofx,.txt" multiple style="max-width:360px">
        </div>
        ${state.importPreview.length ? `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <strong>${state.importPreview.length} lançamentos novos encontrados</strong>
            <div style="display:flex;gap:8px">
              <button class="btn sm" id="cancelImportBtn">Cancelar</button>
              <button class="btn sm primary" id="confirmImportBtn">Confirmar importação</button>
            </div>
          </div>
        ` : ''}
      </details>
    </div>

    <div class="card">
      <h3>Transações (${filteredRows.length} de ${allRows.length} totais)</h3>
      ${byDay.length ? byDay.map(grp => `
        <div class="tx-day">${esc(grp.date)}</div>
        ${grp.items.map(r => `
          <div class="tx-row">
            <div class="tx-left">
              <div class="tx-icon ${r.type === 'receita' ? 'in' : 'out'}">${r.type === 'receita' ? '↘' : '↗'}</div>
              <div style="min-width:0">
                <div class="tx-title">${esc(r.desc)}</div>
                <div class="tx-meta">
                  <span class="pill">${esc(r.category)}</span>
                  <span>${r.method === 'credito' ? 'Cartão Gold' : 'Conta / PIX'}</span>
                </div>
              </div>
            </div>
            <div class="tx-right">
              <span class="${r.type === 'receita' ? 'pos' : 'neg'}">${r.type === 'receita' ? '+' : '-'} ${brl(r.amount)}</span>
              <button class="btn sm" data-del-tx="${esc(r.id)}" title="Excluir">×</button>
            </div>
          </div>
        `).join('')}
      `).join('') : '<p class="muted">Nenhum lançamento encontrado para este período/filtro.</p>'}
    </div>
  `;
}

function renderIA() {
  const ctx = buildAiContext();
  const bm = ctx.orcamento;
  const msgs = state.aiMessages;
  const hasKey = state.aiCfg?.hasKey;

  return `
    <div class="grid kpis" style="margin-bottom:16px">
      <div class="card">
        <div class="kpi-label">Modo da IA</div>
        <div class="kpi-val" style="font-size:18px">${hasKey ? 'Gemini (' + esc(state.aiCfg.model || 'gemini-3.8-flash') + ')' : 'Analisador Local'}</div>
        <div class="kpi-sub">${hasKey ? 'Conectado à API do Google Gemini' : 'Funciona offline; cole chave Gemini abaixo se quiser'}</div>
      </div>
      <div class="card">
        <div class="kpi-label">Capacidade de Aporte (${esc(state.month)})</div>
        <div class="kpi-val ${bm.freeMonthly >= 0 ? 'pos' : 'neg'}">${brl(bm.freeMonthly)}</div>
        <div class="kpi-sub">Salário ${brl(bm.salary)} • Gastos ${brl(bm.totalCommitted)}</div>
      </div>
      <div class="card">
        <div class="kpi-label">Teto do Cartão</div>
        <div class="kpi-val">${bm.creditCap > 0 ? brl(bm.monthCardOut) + ' / ' + brl(bm.creditCap) : 'Não definido'}</div>
        <div class="kpi-sub">${bm.creditCap > 0 ? ((bm.monthCardOut / bm.creditCap) * 100).toFixed(1) + '% usado no mês' : 'Defina em Gastos & Fluxo'}</div>
      </div>
      <div class="card">
        <div class="kpi-label">Carteira &amp; Renda Passiva</div>
        <div class="kpi-val pos">${brl(ctx.rendaPassivaMensalEst)}/mês</div>
        <div class="kpi-sub">Patrimônio ${brl(ctx.patrimonioTotal)} • DY ${ctx.carteiraB3.dyMedioPct}%</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px">
      <div class="section-head">
        <h3>Consultor Financeiro IA</h3>
        ${msgs.length ? `<button class="btn sm" id="aiClearBtn">Limpar conversa</button>` : ''}
      </div>
      <div class="chat-chips">
        <button class="btn sm" data-ai-chip="Quanto consigo aportar este mês e quais ações da minha carteira ou radar estão melhores para comprar?">Onde aportar este mês?</button>
        <button class="btn sm" data-ai-chip="Analise meus gastos deste mês, meu teto do cartão de crédito e onde posso economizar.">Analisar gastos &amp; teto do cartão</button>
        <button class="btn sm" data-ai-chip="Como está a saúde da minha carteira de dividendos (DY, YoC, ROI) e o que ajustar para construir patrimônio?">Avaliar carteira de dividendos</button>
        <button class="btn sm" data-ai-chip="Faz um plano simples para eu atingir R$ 500/mês de renda passiva com o que eu ganho hoje.">Plano para R$ 500/mês</button>
      </div>
      <div class="chat-box" id="aiChatBox">
        ${msgs.length ? msgs.map(m => `<div class="chat-msg ${m.role === 'user' ? 'user' : 'assistant'}">${esc(m.text)}</div>`).join('')
          : `<div class="chat-msg assistant">Olá! Já estou vendo seu patrimônio (${brl(ctx.patrimonioTotal)}), seus gastos de ${esc(state.month)}, seu cartão e sua carteira/radar B3.\nClique em uma pergunta rápida acima ou escreva sua dúvida abaixo!</div>`}
        ${state.aiLoading ? '<div class="chat-msg assistant muted">Analisando seus números…</div>' : ''}
      </div>
      <form id="aiForm" style="display:flex;gap:8px">
        <input id="aiInput" placeholder="Pergunte sobre seus gastos, salário, teto do cartão ou ações..." ${state.aiLoading ? 'disabled' : ''} required>
        <button class="btn primary" type="submit" ${state.aiLoading ? 'disabled' : ''}>Enviar</button>
      </form>
      ${state.aiMsg ? `<p class="muted" style="margin:8px 0 0">${esc(state.aiMsg)}</p>` : ''}
    </div>

    <div class="card">
      <details class="fold">
        <summary>Configurar Google Gemini API Key (opcional e gratuita) <span class="muted">${hasKey ? 'chave salva' : 'não configurada'}</span></summary>
        <p class="muted" style="margin-top:0">Crie uma chave gratuita em <code>aistudio.google.com/apikey</code> e cole aqui para conversar com o <strong>Gemini 3.8 Flash</strong> usando seus dados reais (sua chave fica salva apenas localmente em <code>data/ai-config.json</code>).</p>
        <form id="aiConfigForm" class="form-grid">
          <label style="grid-column:span 2">Gemini API Key<input type="password" id="aiApiKey" placeholder="${hasKey ? '•••••••• (salva — cole nova para trocar)' : 'AIza...'}"></label>
          <label>Modelo<input id="aiModel" value="${esc(state.aiCfg?.model || 'gemini-3.8-flash')}"></label>
          <button class="btn primary" type="submit">Salvar chave IA</button>
        </form>
      </details>
    </div>
  `;
}

async function sendAiQuestion(question) {
  const q = String(question || '').trim();
  if (!q || state.aiLoading) return;
  state.aiMessages.push({ role: 'user', text: q });
  state.aiLoading = true;
  state.aiMsg = '';
  render();
  const box = document.getElementById('aiChatBox');
  if (box) box.scrollTop = box.scrollHeight;

  try {
    const r = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(32000),
      body: JSON.stringify({
        message: q,
        history: state.aiMessages.slice(0, -1),
        context: buildAiContext()
      })
    });
    const j = await r.json();
    if (!r.ok) {
      const fallback = runLocalAiAnalysis(q);
      state.aiMessages.push({ role: 'assistant', text: `${fallback}\n\n(Aviso API Gemini: ${j.error || 'erro'})` });
    } else if (j.mode === 'gemini' && j.reply) {
      state.aiMessages.push({ role: 'assistant', text: j.reply });
    } else {
      state.aiMessages.push({ role: 'assistant', text: runLocalAiAnalysis(q) });
    }
  } catch (err) {
    state.aiMessages.push({ role: 'assistant', text: runLocalAiAnalysis(q) });
  } finally {
    state.aiLoading = false;
    render();
    const box2 = document.getElementById('aiChatBox');
    if (box2) box2.scrollTop = box2.scrollHeight;
  }
}

function render() {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === state.tab));
  const el = document.getElementById('app');
  if (state.tab === 'resumo') el.innerHTML = renderResumo();
  else if (state.tab === 'proventos') el.innerHTML = renderProventos();
  else if (state.tab === 'carteira') el.innerHTML = renderCarteira();
  else if (state.tab === 'ia') el.innerHTML = renderIA();
  else el.innerHTML = renderGastos();
}

document.addEventListener('click', async e => {
  const tab = e.target.closest('[data-tab]');
  if (tab) { state.tab = tab.dataset.tab; return render(); }

  if (e.target.id === 'refreshAllBtn') return refreshQuotes();

  if (e.target.id === 'themeBtn') {
    const html = document.documentElement;
    html.dataset.theme = html.dataset.theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem('fh-theme', html.dataset.theme);
    return;
  }

  if (e.target.id === 'clearDemoBtn' || e.target.id === 'bannerClearBtn') {
    state.data = { isDemo: false, boxes: [], investments: [], watchlist: [], transactions: [], dividendsReceived: [], settings: state.data.settings || {} };
    ensureDefaults();
    state.quotesMsg = '';
    await saveData();
    return render();
  }

  if (e.target.id === 'simUsePatrimonyBtn') {
    const m = getPortfolioMetrics();
    state.data.settings.sim.initial = Math.round(m.totalPatrimonio);
    await saveData();
    return render();
  }

  if (e.target.id === 'simUseDyBtn') {
    const m = getPortfolioMetrics();
    state.data.settings.sim.dyPct = Number(m.avgDy.toFixed(2));
    await saveData();
    return render();
  }

  const delDiv = e.target.closest('[data-del-div]');
  if (delDiv) {
    state.data.dividendsReceived = state.data.dividendsReceived.filter(d => d.id !== delDiv.dataset.delDiv);
    await saveData();
    return render();
  }

  if (e.target.id === 'aiClearBtn') {
    state.aiMessages = [];
    return render();
  }

  const aiChip = e.target.closest('[data-ai-chip]');
  if (aiChip) return sendAiQuestion(aiChip.dataset.aiChip);

  const delBox = e.target.closest('[data-del-box]');
  if (delBox) { state.data.boxes = state.data.boxes.filter(b => b.id !== delBox.dataset.delBox); state.data.isDemo = false; await saveData(); return render(); }

  const delInv = e.target.closest('[data-del-inv]');
  if (delInv) { state.data.investments = state.data.investments.filter(i => i.id !== delInv.dataset.delInv); state.data.isDemo = false; await saveData(); return render(); }

  const delW = e.target.closest('[data-del-watch]');
  if (delW) { state.data.watchlist = state.data.watchlist.filter(w => w.id !== delW.dataset.delWatch); state.data.isDemo = false; await saveData(); return render(); }

  const delTx = e.target.closest('[data-del-tx]');
  if (delTx) { state.data.transactions = state.data.transactions.filter(t => t.id !== delTx.dataset.delTx); state.data.isDemo = false; await saveData(); return render(); }

  if (e.target.id === 'cancelB3Btn') { state.b3Preview = []; state.b3Msg = ''; return render(); }
  if (e.target.id === 'confirmB3Btn') {
    if (state.data.isDemo) { state.data.investments = []; state.data.isDemo = false; }
    for (const item of state.b3Preview) {
      const existing = state.data.investments.find(x => x.ticker === item.ticker);
      if (existing) {
        existing.qty = item.qty;
        if ((!existing.avgPrice || existing.avgPrice <= 0) && item.avgPrice > 0) existing.avgPrice = item.avgPrice;
      } else {
        state.data.investments.push({
          id: 'inv_' + Date.now() + '_' + item.ticker,
          ticker: item.ticker,
          kind: item.kind,
          qty: item.qty,
          avgPrice: item.avgPrice || 0,
          targetPrice: null,
          lastPrice: null,
          prevClose: null,
          divs12m: null
        });
      }
    }
    state.b3Preview = [];
    state.b3Msg = 'Carteira atualizada com a planilha da B3!';
    await saveData();
    return refreshQuotes();
  }

  const gfilter = e.target.closest('[data-gfilter]');
  if (gfilter) { state.gastosFilter = gfilter.dataset.gfilter; return render(); }

  const gtype = e.target.closest('[data-gtype]');
  if (gtype) { state.gastosType = gtype.dataset.gtype; return render(); }

  const jumpMonth = e.target.closest('[data-jump-month]');
  if (jumpMonth) {
    state.month = jumpMonth.dataset.jumpMonth;
    state.gastosAllMonths = false;
    state.gastosFilter = 'credito';
    return render();
  }

  if (e.target.id === 'allMonthsBtn') {
    state.gastosAllMonths = !state.gastosAllMonths;
    return render();
  }

  if (e.target.id === 'prevMonthBtn' || e.target.id === 'nextMonthBtn') {
    const [y, mo] = state.month.split('-').map(Number);
    const dt = new Date(y, mo - 1 + (e.target.id === 'nextMonthBtn' ? 1 : -1), 1);
    state.month = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    state.gastosAllMonths = false;
    return render();
  }

  if (e.target.id === 'pluggySyncBtn') {
    state.pluggyMsg = 'Sincronizando com a Pluggy…';
    state.pluggyPreview = null;
    render();
    try {
      const r = await fetch('/api/pluggy/sync', { method: 'POST' });
      const j = await r.json();
      if (!r.ok) {
        state.pluggyMsg = 'Erro: ' + (j.error || 'falha ao sincronizar');
      } else {
        const bankAccs = (j.accounts || []).filter(a => a.type === 'BANK');
        const creditAcc = (j.accounts || []).find(a => a.type === 'CREDIT');
        state.data.accountsSummary = {
          checkingBalance: bankAccs.reduce((s, a) => s + Number(a.balance || 0), 0),
          creditUsed: creditAcc ? Number(creditAcc.balance || 0) : 0,
          creditLimit: creditAcc?.creditData?.creditLimit ? Number(creditAcc.creditData.creditLimit) : 0,
          creditAvailable: creditAcc?.creditData?.availableCreditLimit ? Number(creditAcc.creditData.availableCreditLimit) : 0,
          creditDueDate: creditAcc?.creditData?.balanceDueDate || '',
          updatedAt: j.syncedAt
        };
        await saveData();

        const existing = new Set(state.data.transactions.map(t => t.id));
        const normalizedTxs = (j.transactions || []).map(t => ({
          ...t,
          category: normalizeCategory(t.category, t.desc, t.type)
        }));
        const newTxs = normalizedTxs.filter(t => !existing.has(t.id));
        const activeInvs = (j.investments || []).filter(iv => Number(iv.balance || 0) > 0 || Number(iv.quantity || 0) > 0);
        const fixedIncomeTotal = activeInvs
          .filter(iv => iv.type === 'FIXED_INCOME')
          .reduce((s, iv) => s + Number(iv.balance || 0), 0);
        const equityList = activeInvs.filter(iv => (iv.type === 'EQUITY' || iv.type === 'ETF') && iv.code && Number(iv.quantity || 0) > 0);
        state.pluggyPreview = {
          ...j,
          newTxs,
          newTxCount: newTxs.length,
          activeInvCount: activeInvs.length,
          fixedIncomeTotal: Number(fixedIncomeTotal.toFixed(2)),
          equityList
        };
        state.pluggyMsg = `Sincronizado em ${new Date(j.syncedAt).toLocaleTimeString('pt-BR')} — Conta e Cartão atualizados!`;
      }
    } catch (err) {
      state.pluggyMsg = 'Erro de conexão: ' + err.message;
    }
    return render();
  }

  if (e.target.id === 'pluggyApplyAllBtn' && state.pluggyPreview) {
    const pv = state.pluggyPreview;
    if (pv.newTxs?.length) {
      const existing = new Set(state.data.transactions.map(t => t.id));
      for (const t of pv.newTxs) if (!existing.has(t.id)) state.data.transactions.push(t);
    }
    if (pv.activeInvCount) {
      applyPluggyPortfolioData(pv);
      state.pluggyMsg = `Tudo aplicado: Caixinha, Carteira B3 e ${pv.newTxCount} transações!`;
      state.pluggyPreview = { ...pv, newTxs: [], newTxCount: 0 };
      await saveData();
      return refreshQuotes();
    }
    state.data.isDemo = false;
    state.pluggyMsg = `${pv.newTxCount} transações importadas!`;
    state.pluggyPreview = { ...pv, newTxs: [], newTxCount: 0 };
    await saveData();
    return render();
  }

  if (e.target.id === 'pluggyApplyPortfolioBtn' && state.pluggyPreview) {
    applyPluggyPortfolioData(state.pluggyPreview);
    state.pluggyMsg = 'Caixinha e Carteira B3 atualizadas com os dados do Pluggy!';
    await saveData();
    return refreshQuotes();
  }

  if (e.target.id === 'pluggyImportTxBtn' && state.pluggyPreview?.newTxs?.length) {
    const existing = new Set(state.data.transactions.map(t => t.id));
    for (const t of state.pluggyPreview.newTxs) {
      if (!existing.has(t.id)) state.data.transactions.push(t);
    }
    state.data.isDemo = false;
    state.pluggyMsg = `${state.pluggyPreview.newTxs.length} transações importadas para Gastos!`;
    state.pluggyPreview = { ...state.pluggyPreview, newTxs: [], newTxCount: 0 };
    await saveData();
    return render();
  }

  if (e.target.id === 'cancelImportBtn') { state.importPreview = []; return render(); }
  if (e.target.id === 'confirmImportBtn') {
    const existing = new Set(state.data.transactions.map(t => t.id));
    state.importPreview.forEach(r => { if (!existing.has(r.id)) state.data.transactions.push(r); });
    state.data.isDemo = false;
    state.importPreview = [];
    await saveData();
    return render();
  }
});

function applyPluggyPortfolioData(pv) {
  if (pv.fixedIncomeTotal > 0) {
    if (state.data.boxes.length) {
      state.data.boxes[0].balance = pv.fixedIncomeTotal;
    } else {
      state.data.boxes.push({ id: 'box_' + Date.now(), name: 'Caixinha NU', balance: pv.fixedIncomeTotal, cdiPct: 100 });
    }
  }
  const prevMap = new Map(state.data.investments.map(i => [i.ticker, i]));
  const merged = new Map();
  for (const iv of pv.equityList) {
    const ticker = String(iv.code).trim().toUpperCase();
    const qty = Math.round(Number(iv.quantity));
    if (merged.has(ticker)) {
      merged.get(ticker).qty += qty;
    } else {
      const old = prevMap.get(ticker);
      const kind = iv.type === 'ETF' ? 'ETF' : (iv.subtype === 'REAL_ESTATE_FUND' ? 'FII' : 'Ação');
      merged.set(ticker, {
        id: old?.id || ('inv_' + Date.now() + '_' + ticker),
        ticker,
        kind: old?.kind || kind,
        qty,
        avgPrice: old?.avgPrice || Number(iv.value || 0),
        targetPrice: old?.targetPrice ?? null,
        lastPrice: old?.lastPrice ?? null,
        prevClose: old?.prevClose ?? null,
        divs12m: old?.divs12m ?? null,
        dyPct: old?.dyPct ?? null,
        bazinPrice: old?.bazinPrice ?? null,
        divHistory: old?.divHistory ?? []
      });
    }
  }
  state.data.investments = [...merged.values()];
  state.data.isDemo = false;
}

document.addEventListener('input', e => {
  if (e.target.id === 'gastosSearchInput') {
    state.gastosSearch = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const inp = document.getElementById('gastosSearchInput');
    if (inp) { inp.focus(); inp.setSelectionRange(pos, pos); }
  }
});

document.addEventListener('change', async e => {
  if (['budgetSalary', 'budgetCreditCap', 'budgetExtraFixed', 'budgetExtraNote'].includes(e.target.id)) {
    const b = state.data.settings.budget;
    if (e.target.id === 'budgetSalary') b.salary = Math.max(0, parseFloat(e.target.value || '0'));
    if (e.target.id === 'budgetCreditCap') b.creditCap = Math.max(0, parseFloat(e.target.value || '0'));
    if (e.target.id === 'budgetExtraFixed') b.extraFixed = Math.max(0, parseFloat(e.target.value || '0'));
    if (e.target.id === 'budgetExtraNote') b.extraNote = e.target.value;
    await saveData();
    return render();
  }
  if (e.target.id === 'gastosMonthInput' && e.target.value) {
    state.month = e.target.value;
    state.gastosAllMonths = false;
    return render();
  }
  if (e.target.id === 'aporteInput') {
    state.aporteInput = Math.max(0, parseFloat(e.target.value || '0'));
    return render();
  }
  if (e.target.id === 'cdiRateInput') {
    state.data.settings.cdiRateYear = Math.max(0, parseFloat(e.target.value || '0'));
    await saveData();
    return render();
  }
  if (e.target.dataset.allocTarget) {
    state.data.settings.allocTargets[e.target.dataset.allocTarget] = Math.max(0, Math.min(100, parseFloat(e.target.value || '0')));
    await saveData();
    return render();
  }
  if (e.target.id === 'passiveGoalInput') {
    state.data.settings.passiveGoalMonthly = Math.max(1, parseFloat(e.target.value || '500'));
    await saveData();
    return render();
  }
  if (['simInitial', 'simMonthly', 'simYears', 'simGrowth', 'simDy', 'simReinvest'].includes(e.target.id)) {
    const sim = state.data.settings.sim;
    if (e.target.id === 'simInitial') sim.initial = Math.max(0, parseFloat(e.target.value || '0'));
    if (e.target.id === 'simMonthly') sim.monthly = Math.max(0, parseFloat(e.target.value || '0'));
    if (e.target.id === 'simYears') sim.years = Math.max(1, Math.min(40, parseInt(e.target.value || '10', 10)));
    if (e.target.id === 'simGrowth') sim.growthPct = parseFloat(e.target.value || '0');
    if (e.target.id === 'simDy') sim.dyPct = Math.max(0, parseFloat(e.target.value || '0'));
    if (e.target.id === 'simReinvest') sim.reinvest = e.target.checked;
    await saveData();
    return render();
  }
  if (e.target.dataset.boxBal) {
    const b = state.data.boxes.find(x => x.id === e.target.dataset.boxBal);
    if (b) { b.balance = parseFloat(e.target.value || '0'); state.data.isDemo = false; await saveData(); return render(); }
  }
  if (e.target.dataset.invQty) {
    const i = state.data.investments.find(x => x.id === e.target.dataset.invQty);
    if (i) { i.qty = Math.max(1, parseInt(e.target.value || '1', 10)); state.data.isDemo = false; await saveData(); return render(); }
  }
  if (e.target.dataset.invTarget) {
    const i = state.data.investments.find(x => x.id === e.target.dataset.invTarget);
    if (i) { i.targetPrice = e.target.value ? parseFloat(e.target.value) : null; state.data.isDemo = false; await saveData(); return render(); }
  }
  if (e.target.dataset.wTarget) {
    const w = state.data.watchlist.find(x => x.id === e.target.dataset.wTarget);
    if (w) { w.targetPrice = e.target.value ? parseFloat(e.target.value) : null; state.data.isDemo = false; await saveData(); return render(); }
  }
  if (e.target.id === 'b3File' && e.target.files[0]) {
    const file = e.target.files[0];
    state.b3Msg = 'Lendo planilha da B3…';
    render();
    const buf = await file.arrayBuffer();
    let binary = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    const r = await fetch('/api/b3/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: file.name, base64: btoa(binary) })
    });
    const j = await r.json();
    if (!r.ok) {
      state.b3Msg = j.error || 'Erro ao ler planilha.';
      state.b3Preview = [];
    } else if (!j.items?.length) {
      state.b3Msg = 'Nenhum ativo encontrado na planilha. Verifique se exportou a aba Posição em investidor.b3.com.br.';
      state.b3Preview = [];
    } else {
      state.b3Msg = '';
      state.b3Preview = j.items;
    }
    return render();
  }
  if (e.target.id === 'importFile' && e.target.files.length) {
    const existing = new Set(state.data.transactions.map(t => t.id));
    const collected = [];
    for (const file of e.target.files) {
      const text = await file.text();
      for (const r of parseCsvOrOfx(file.name, text)) {
        if (!existing.has(r.id)) { existing.add(r.id); collected.push(r); }
      }
    }
    state.importPreview = collected;
    return render();
  }
});

document.addEventListener('submit', async e => {
  if (e.target.id === 'boxForm') {
    e.preventDefault();
    state.data.boxes.push({
      id: 'box_' + Date.now(),
      name: document.getElementById('boxName').value.trim(),
      balance: parseFloat(document.getElementById('boxBal').value),
      cdiPct: parseFloat(document.getElementById('boxCdi').value || '100')
    });
    state.data.isDemo = false;
    await saveData();
    return render();
  }
  if (e.target.id === 'invForm') {
    e.preventDefault();
    const ticker = document.getElementById('invTicker').value.trim().toUpperCase();
    const kind = document.getElementById('invKind').value;
    const qty = parseInt(document.getElementById('invQty').value, 10);
    const avgPrice = parseFloat(document.getElementById('invAvg').value);
    const targetVal = document.getElementById('invTarget').value;
    state.data.investments.push({
      id: 'inv_' + Date.now(), ticker, kind, qty, avgPrice,
      targetPrice: targetVal ? parseFloat(targetVal) : null,
      lastPrice: null, prevClose: null, divs12m: null
    });
    state.data.isDemo = false;
    await saveData();
    return refreshQuotes();
  }
  if (e.target.id === 'aiForm') {
    e.preventDefault();
    const inp = document.getElementById('aiInput');
    const q = inp ? inp.value : '';
    if (inp) inp.value = '';
    return sendAiQuestion(q);
  }
  if (e.target.id === 'aiConfigForm') {
    e.preventDefault();
    const apiKey = document.getElementById('aiApiKey').value.trim();
    const model = document.getElementById('aiModel').value.trim() || 'gemini-3.8-flash';
    const r = await fetch('/api/ai/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: apiKey || undefined, model })
    });
    const j = await r.json();
    if (r.ok) {
      state.aiCfg = { provider: 'gemini', model: j.model, hasKey: j.hasKey };
      state.aiMsg = 'Chave Gemini salva! Agora suas perguntas no chat usarão a API do Gemini.';
    } else {
      state.aiMsg = j.error || 'Erro ao salvar chave.';
    }
    return render();
  }
  if (e.target.id === 'pluggyForm') {
    e.preventDefault();
    const clientId = document.getElementById('pluggyClientId').value.trim();
    const clientSecret = document.getElementById('pluggyClientSecret').value.trim();
    const itemIds = document.getElementById('pluggyItemIds').value.split(',').map(s => s.trim()).filter(Boolean);
    const r = await fetch('/api/pluggy/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, clientSecret, itemIds })
    });
    const j = await r.json();
    if (r.ok) {
      state.pluggyCfg = { clientId, hasSecret: j.hasSecret, itemIds };
      state.pluggyMsg = 'Credenciais salvas! Agora clique em "Sincronizar Pluggy agora".';
    } else {
      state.pluggyMsg = j.error || 'Erro ao salvar credenciais.';
    }
    return render();
  }

  if (e.target.id === 'divForm') {
    e.preventDefault();
    state.data.dividendsReceived.push({
      id: 'div_' + Date.now(),
      date: document.getElementById('divDate').value,
      ticker: document.getElementById('divTicker').value.trim().toUpperCase(),
      kind: document.getElementById('divKind').value,
      amount: parseFloat(document.getElementById('divAmt').value)
    });
    state.data.isDemo = false;
    await saveData();
    return render();
  }
  if (e.target.id === 'watchForm') {
    e.preventDefault();
    const ticker = document.getElementById('wTicker').value.trim().toUpperCase();
    const kind = document.getElementById('wKind').value;
    const targetVal = document.getElementById('wTarget').value;
    const note = document.getElementById('wNote').value.trim();
    state.data.watchlist.push({
      id: 'w_' + Date.now(), ticker, kind,
      targetPrice: targetVal ? parseFloat(targetVal) : null, note
    });
    state.data.isDemo = false;
    await saveData();
    return refreshQuotes();
  }
});

document.documentElement.dataset.theme = localStorage.getItem('fh-theme') || 'dark';
loadData();
