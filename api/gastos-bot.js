const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const CAT_RULES = [
  [/uber|99|taxi|gasolina|combust|posto|onibus|metro|estacion|pedagio|passagem/i, 'Transporte'],
  [/mercado|supermercado|atacad|assai|carrefour|hortifruti|padaria|acougue/i, 'Mercado'],
  [/almoco|almoço|jantar|lanche|ifood|rappi|pizza|hamburg|cafe|café|restaurante|sorvete|acai|açaí|padaria|doce|bolo|bebida/i, 'Alimentação'],
  [/farmacia|farmácia|remedio|remédio|drogaria|medico|médico|dentista|exame|consulta|academia/i, 'Saúde'],
  [/roupa|tenis|tênis|sapato|renner|cea|c&a|riachuelo|shein|zara|salao|salão|cabelo|unha|maquiagem|perfume|cosmet/i, 'Roupas & Beleza'],
  [/cinema|bar|show|viagem|hotel|passeio|jogo|ingresso|parque/i, 'Lazer'],
  [/netflix|spotify|amazon|prime|disney|youtube|icloud|internet|celular|vivo|claro|tim/i, 'Assinaturas'],
  [/aluguel|luz|energia|agua|água|condominio|gás|gas|faculdade|curso|livro/i, 'Casa & Educação'],
  [/shopping|presente|loja|shopee|mercado livre|eletron|fone|capinha/i, 'Compras']
];

function guessCategory(desc) {
  for (const [rx, cat] of CAT_RULES) if (rx.test(desc)) return cat;
  return 'Outros';
}

function getCurrentMonth() {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getTodayStr() {
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function getRedisCreds() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  return { url: url.replace(/\/$/, ''), token };
}

async function redisGet(key) {
  const { url, token } = getRedisCreds();
  if (!url || !token) throw new Error('Banco Redis não configurado na Vercel (Storage -> Upstash Redis).');
  const r = await fetch(`${url}/get/${encodeURIComponent(key)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(6000)
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || `Redis GET HTTP ${r.status}`);
  if (!j.result) return { users: {}, expenses: [] };
  let parsed = j.result;
  let guard = 0;
  while (typeof parsed === 'string' && guard < 3) {
    try { parsed = JSON.parse(parsed); } catch { break; }
    guard++;
  }
  if (!parsed || typeof parsed !== 'object') parsed = { users: {}, expenses: [] };
  if (!parsed.users || typeof parsed.users !== 'object') parsed.users = {};
  if (!Array.isArray(parsed.expenses)) parsed.expenses = [];
  return parsed;
}

async function redisSet(key, data) {
  const { url, token } = getRedisCreds();
  if (!url || !token) throw new Error('Banco Redis não configurado na Vercel.');
  const r = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(['SET', key, JSON.stringify(data)]),
    signal: AbortSignal.timeout(6000)
  });
  if (!r.ok) throw new Error(`Redis SET HTTP ${r.status}`);
}

async function sendTelegram(token, chatId, text) {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'Markdown' })
  });
}

function ensureUser(db, userId, firstName) {
  if (!db.users[userId]) {
    db.users[userId] = { name: firstName || 'Usuário', salary: 0, saveGoal: 0, fixed: [] };
  } else if (firstName) {
    db.users[userId].name = firstName;
  }
  if (!Array.isArray(db.users[userId].fixed)) db.users[userId].fixed = [];
  return db.users[userId];
}

function calcUserStats(db, userId, month) {
  const u = db.users[userId] || { name: 'Usuário', salary: 0, saveGoal: 0, fixed: [] };
  const fixedTotal = (u.fixed || []).reduce((s, f) => s + Number(f.amount || 0), 0);
  const myExp = db.expenses.filter(e => e.userId === userId && e.month === month);
  const spent = myExp.reduce((s, e) => s + Number(e.amount || 0), 0);
  const allowedToSpend = Math.max(0, Number(u.salary || 0) - fixedTotal - Number(u.saveGoal || 0));
  const remaining = Number(u.salary || 0) > 0 ? allowedToSpend - spent : null;

  const byCat = {};
  for (const e of myExp) byCat[e.category] = (byCat[e.category] || 0) + Number(e.amount || 0);
  const topCats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);

  return { u, fixedTotal, spent, allowedToSpend, remaining, count: myExp.length, topCats };
}

function parseAmount(raw) {
  const clean = String(raw || '').replace(/r\$/ig, '').replace(/\s/g, '').replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  const val = parseFloat(clean);
  return Number.isFinite(val) && val > 0 ? Number(val.toFixed(2)) : null;
}

function parseExpenseText(text) {
  const t = text.trim();
  if (!t || t.startsWith('/') || t.length > 80) return null;
  if (/\d+\s*(h|hrs|horas|:\d{2})/i.test(t)) return null;
  const words = t.split(/\s+/);
  if (words.length < 2 || words.length > 8) return null;

  // Padrão 1: "uber 22,50" ou "farmacia r$ 45"
  let m = t.match(/^(.+?)\s+(?:r\$\s*)?(\d+(?:[.,]\d{1,2})?)$/i);
  if (m) {
    const amount = parseAmount(m[2]);
    const desc = m[1].replace(/^[-•*]\s*/, '').trim();
    if (amount && desc.length >= 2) return { desc, amount };
  }
  // Padrão 2: "22,50 uber" ou "R$ 45 farmacia"
  m = t.match(/^(?:r\$\s*)?(\d+(?:[.,]\d{1,2})?)\s+(.+)$/i);
  if (m) {
    const amount = parseAmount(m[1]);
    const desc = m[2].trim();
    if (amount && desc.length >= 2) return { desc, amount };
  }
  return null;
}

function formatUserSummary(st, month) {
  const lines = [`📊 *Resumo de ${st.u.name}* (${month})`];
  if (st.u.salary > 0) {
    lines.push(`💵 Salário: ${brl(st.u.salary)}`);
    lines.push(`📌 Fixos: ${brl(st.fixedTotal)} | 🐷 Meta guardar: ${brl(st.u.saveGoal)}`);
    lines.push(`🎯 Livre p/ gastar no mês: *${brl(st.allowedToSpend)}*`);
  } else {
    lines.push(`ℹ️ Configure seu salário com \`/salario 2000\` para ver sua margem livre.`);
  }
  lines.push(`🧾 Gasto variável (${st.count} itens): *${brl(st.spent)}*`);
  if (st.remaining != null) {
    lines.push(st.remaining >= 0
      ? `✅ Ainda pode gastar: *${brl(st.remaining)}*`
      : `⚠️ Passou *${brl(Math.abs(st.remaining))}* do planejado!`);
  }
  if (st.topCats.length) {
    lines.push('\n*Por categoria:*');
    for (const [cat, val] of st.topCats.slice(0, 6)) {
      const pct = st.spent > 0 ? Math.round((val / st.spent) * 100) : 0;
      lines.push(`• ${cat}: ${brl(val)} (${pct}%)`);
    }
  }
  return lines.join('\n');
}

async function askGeminiTip(st, month) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const prompt = `Você é um consultor financeiro amigável e direto. Analise o mês ${month} de ${st.u.name}: Salário ${brl(st.u.salary)}, Fixos ${brl(st.fixedTotal)}, Meta de guardar ${brl(st.u.saveGoal)}, Livre p/ gastar ${brl(st.allowedToSpend)}, Gasto até agora ${brl(st.spent)}, Categorias: ${JSON.stringify(st.topCats)}. Dê 3 dicas curtas, práticas e encorajadoras em português (máximo 6 linhas).`;
  for (const model of ['gemini-3.8-flash', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite']) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4, maxOutputTokens: 300 } })
      });
      if (!r.ok) continue;
      const j = await r.json();
      const txt = j?.candidates?.[0]?.content?.parts?.map(p => p.text).join('').trim();
      if (txt) return txt;
    } catch {}
  }
  return null;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(200).send('Bot Financeiro do Casal online!');
  }

  const token = process.env.GASTOS_BOT_TOKEN;
  const allowedChat = String(process.env.GASTOS_ALLOWED_CHAT_ID || '').trim();
  const msg = req.body?.message;
  const chatId = msg?.chat?.id ? String(msg.chat.id) : '';
  const userId = msg?.from?.id ? String(msg.from.id) : '';
  const firstName = msg?.from?.first_name || 'Usuário';
  const rawText = String(msg?.text || '').trim();

  if (!token || !chatId || !userId || !rawText) return res.status(200).json({ ok: true });
  if (allowedChat && chatId !== allowedChat) return res.status(200).json({ ok: true });

  // Remove @botname em comandos de grupo (ex.: /resumo@meu_bot)
  const text = rawText.replace(/^(\/[a-zA-Z0-9_]+)@[a-zA-Z0-9_]+/, '$1').trim();
  const month = getCurrentMonth();

  try {
    if (/^\/(start|ajuda|help)$/i.test(text)) {
      const help = [
        `💰 *Bot Financeiro do Grupo*`,
        `Cada pessoa configura o seu e anota os gastos aqui normalmente:`,
        ``,
        `• \`/salario 2000\` — define seu salário`,
        `• \`/fixo faculdade 380\` — adiciona gasto fixo mensal`,
        `• \`/fixos\` — vê seus fixos (use \`/delfixo nome\` para remover)`,
        `• \`/guardar 400\` ou \`/guardar 20%\` — meta para guardar/mês`,
        `• *Para anotar gasto:* só escreva \`uber 22\` ou \`farmacia 45,90\``,
        `• \`/resumo\` — seu resumo e quanto ainda pode gastar`,
        `• \`/casal\` — resumo dos dois juntos`,
        `• \`/dica\` — análise rápida da IA`,
        `• \`/desfazer\` — apaga seu último gasto`
      ].join('\n');
      await sendTelegram(token, chatId, help);
      return res.status(200).json({ ok: true });
    }

    const dbKey = `gastos:chat:${chatId}`;
    const db = await redisGet(dbKey);
    const user = ensureUser(db, userId, firstName);

    if (/^\/salario\s+/i.test(text)) {
      const val = parseAmount(text.replace(/^\/salario\s+/i, ''));
      if (!val) {
        await sendTelegram(token, chatId, 'Use assim: `/salario 2000`');
      } else {
        user.salary = val;
        await redisSet(dbKey, db);
        const st = calcUserStats(db, userId, month);
        await sendTelegram(token, chatId, `✅ Salário de *${user.name}* salvo: *${brl(val)}*.\nLivre p/ gastar no mês: *${brl(st.allowedToSpend)}*.`);
      }
      return res.status(200).json({ ok: true });
    }

    if (/^\/guardar\s+/i.test(text)) {
      const arg = text.replace(/^\/guardar\s+/i, '').trim();
      let val = null;
      if (arg.endsWith('%')) {
        const pct = parseFloat(arg.replace('%', '').replace(',', '.'));
        if (Number.isFinite(pct) && pct >= 0 && user.salary > 0) val = Number(((user.salary * pct) / 100).toFixed(2));
      } else {
        val = parseAmount(arg);
      }
      if (val == null) {
        await sendTelegram(token, chatId, 'Use `/guardar 300` ou `/guardar 20%` (defina `/salario` antes se usar %).');
      } else {
        user.saveGoal = val;
        await redisSet(dbKey, db);
        const st = calcUserStats(db, userId, month);
        await sendTelegram(token, chatId, `🐷 Meta de guardar de *${user.name}*: *${brl(val)}/mês*.\nLivre p/ gastar: *${brl(st.allowedToSpend)}* (restam *${brl(st.remaining ?? 0)}*).`);
      }
      return res.status(200).json({ ok: true });
    }

    if (/^\/fixo\s+/i.test(text)) {
      const body = text.replace(/^\/fixo\s+/i, '').trim();
      const parsed = parseExpenseText(body);
      if (!parsed) {
        await sendTelegram(token, chatId, 'Use assim: `/fixo faculdade 380` ou `/fixo internet 30`');
      } else {
        const idx = user.fixed.findIndex(f => f.name.toLowerCase() === parsed.desc.toLowerCase());
        if (idx >= 0) user.fixed[idx].amount = parsed.amount;
        else user.fixed.push({ name: parsed.desc, amount: parsed.amount });
        await redisSet(dbKey, db);
        const st = calcUserStats(db, userId, month);
        await sendTelegram(token, chatId, `📌 Fixo salvo para *${user.name}*: ${parsed.desc} (${brl(parsed.amount)}).\nTotal fixos: *${brl(st.fixedTotal)}* | Livre p/ gastar: *${brl(st.allowedToSpend)}*.`);
      }
      return res.status(200).json({ ok: true });
    }

    if (/^\/delfixo\s+/i.test(text)) {
      const target = text.replace(/^\/delfixo\s+/i, '').trim().toLowerCase();
      const before = user.fixed.length;
      user.fixed = user.fixed.filter(f => !f.name.toLowerCase().includes(target));
      await redisSet(dbKey, db);
      await sendTelegram(token, chatId, user.fixed.length < before ? `🗑️ Fixo removido para *${user.name}*.` : `Não encontrei fixo com "${target}".`);
      return res.status(200).json({ ok: true });
    }

    if (/^\/fixos$/i.test(text)) {
      const lines = [`📌 *Gastos Fixos de ${user.name}:*`];
      if (!user.fixed.length) lines.push('Nenhum cadastrado ainda. Use `/fixo faculdade 380`.');
      else {
        let tot = 0;
        for (const f of user.fixed) { tot += Number(f.amount || 0); lines.push(`• ${f.name}: ${brl(f.amount)}`); }
        lines.push(`\n*Total fixos:* ${brl(tot)}`);
      }
      await sendTelegram(token, chatId, lines.join('\n'));
      return res.status(200).json({ ok: true });
    }

    if (/^\/desfazer$/i.test(text)) {
      let removed = null;
      for (let i = db.expenses.length - 1; i >= 0; i--) {
        if (db.expenses[i].userId === userId) { removed = db.expenses.splice(i, 1)[0]; break; }
      }
      if (removed) {
        await redisSet(dbKey, db);
        await sendTelegram(token, chatId, `↩️ Removido último gasto de *${user.name}*: ${removed.desc} (${brl(removed.amount)}).`);
      } else {
        await sendTelegram(token, chatId, `Nenhum gasto seu para desfazer.`);
      }
      return res.status(200).json({ ok: true });
    }

    if (/^(\/resumo|resumo)$/i.test(text)) {
      const st = calcUserStats(db, userId, month);
      await sendTelegram(token, chatId, formatUserSummary(st, month));
      return res.status(200).json({ ok: true });
    }

    if (/^(\/casal|casal)$/i.test(text)) {
      const ids = Object.keys(db.users);
      if (!ids.length) {
        await sendTelegram(token, chatId, 'Ainda não há dados cadastrados no grupo.');
      } else {
        let totSal = 0, totFix = 0, totSave = 0, totSpent = 0;
        const lines = [`💑 *Resumo do Casal* (${month})\n`];
        for (const id of ids) {
          const st = calcUserStats(db, id, month);
          totSal += Number(st.u.salary || 0);
          totFix += st.fixedTotal;
          totSave += Number(st.u.saveGoal || 0);
          totSpent += st.spent;
          lines.push(`• *${st.u.name}:* gastou ${brl(st.spent)}${st.remaining != null ? ` (restam ${brl(st.remaining)})` : ''}`);
        }
        const totFree = Math.max(0, totSal - totFix - totSave);
        lines.push(`\n💵 Renda somada: ${brl(totSal)}`);
        lines.push(`📌 Fixos: ${brl(totFix)} | 🐷 Meta guardar: ${brl(totSave)}`);
        lines.push(`🧾 Gasto variável total: *${brl(totSpent)}*`);
        if (totSal > 0) lines.push(`✅ Saldo livre do casal: *${brl(totFree - totSpent)}*`);
        await sendTelegram(token, chatId, lines.join('\n'));
      }
      return res.status(200).json({ ok: true });
    }

    if (/^\/dica$/i.test(text)) {
      const st = calcUserStats(db, userId, month);
      const aiTip = await askGeminiTip(st, month);
      if (aiTip) {
        await sendTelegram(token, chatId, `🤖 *Dica para ${user.name}:*\n${aiTip}`);
      } else {
        const top = st.topCats[0] ? `Seu maior gasto até agora é *${st.topCats[0][0]}* (${brl(st.topCats[0][1])}).` : 'Continue anotando seus gastos!';
        await sendTelegram(token, chatId, `💡 *Análise rápida (${user.name}):*\n${top}\n${st.remaining != null ? (st.remaining >= 0 ? `Você ainda tem *${brl(st.remaining)}* livres este mês protegendo sua meta de guardar ${brl(st.u.saveGoal)}.` : `Atenção: passou ${brl(Math.abs(st.remaining))} da sua margem livre.`) : 'Cadastre `/salario` e `/guardar` para eu acompanhar sua margem.'}`);
      }
      return res.status(200).json({ ok: true });
    }

    // Tentativa de registrar gasto natural (ex.: "uber 22" ou "farmacia 45,90")
    const exp = parseExpenseText(text);
    if (exp) {
      const category = guessCategory(exp.desc);
      db.expenses.push({
        id: 'e_' + Date.now(),
        month,
        date: getTodayStr(),
        userId,
        userName: user.name,
        desc: exp.desc,
        category,
        amount: exp.amount
      });
      // Mantém histórico leve (últimos 600 lançamentos)
      if (db.expenses.length > 600) db.expenses = db.expenses.slice(-600);
      await redisSet(dbKey, db);
      const st = calcUserStats(db, userId, month);
      const statusLine = st.remaining != null
        ? (st.remaining >= 0
          ? `✅ Ainda pode gastar: *${brl(st.remaining)}* (meta guardar ${brl(st.u.saveGoal)} protegida)`
          : `⚠️ Passou *${brl(Math.abs(st.remaining))}* da sua margem do mês!`)
        : `Total seu no mês: *${brl(st.spent)}*`;
      await sendTelegram(token, chatId, `✅ Anotado (*${user.name}*): *${brl(exp.amount)}* — ${exp.desc} _(${category})_\n${statusLine}`);
    }
  } catch (e) {
    await sendTelegram(token, chatId, '⚠️ ' + e.message);
  }

  return res.status(200).json({ ok: true });
};
