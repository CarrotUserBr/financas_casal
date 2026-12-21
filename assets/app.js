"use strict";
/* Finanças do Casal — Pablo + Viih, sincronizado via Supabase REST (fetch puro).
   Privacidade (conta pessoal do outro invisível) é garantida pelo RLS no banco;
   aqui só exibimos o que a API devolve. Escopo "empresa" (gasto da CTS) não
   entra nos totais/limites pessoais e fica como "a receber da empresa" até
   ser reembolsado. */

const SUPABASE_URL = "https://vsynebbxtonblnqcuhwh.supabase.co";
const SUPABASE_KEY = "sb_publishable_wUMFRYom0pc-LvZQkGL5lw_ELnpKcO5"; // publishable: pública por design
const SESSION_KEY = "financas-casal-session-v4";
const PEOPLE = [{ id: "pablo", name: "Pablo" }, { id: "viih", name: "Viih" }];
const CATEGORIES = ["Moradia", "Alimentação", "Transporte", "Saúde", "Lazer", "Assinaturas", "Compras", "Trabalho", "Outros"];
const KIND_LABEL = { maos: "Em mãos", banco: "Banco", cartao: "Cartão" };
const SCOPE_LABEL = { casa: "Casa", pessoal: "Pessoal", empresa: "Empresa CTS" };

/* ---------- lógica pura (testável sem DOM/rede) ---------- */
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const monthOf = (d) => String(d || "").slice(0, 7);
function parseAmount(v) {
  if (typeof v === "number") return v;
  let s = String(v ?? "").trim().replace(/R\$\s?/g, "").replace(/\s/g, "");
  if (!s) return NaN;
  if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
  return parseFloat(s);
}
/* Conta nos totais/limites pessoais? Empresa e transferência, não. */
const isCountable = (t) => !t.is_transfer && t.scope !== "empresa";
function monthTotals(tx, month) {
  const list = (tx || []).filter((t) => monthOf(t.date) === month && isCountable(t));
  const sum = (f) => r2(list.filter(f).reduce((s, t) => s + num(t.amount), 0));
  const income = sum((t) => t.type === "receita");
  const paid = sum((t) => t.type === "gasto" && t.status === "pago");
  const pending = sum((t) => t.type === "gasto" && t.status !== "pago");
  const spent = r2(paid + pending);
  return { income, paid, pending, spent, leftover: r2(income - spent) };
}
/* Saldo real do local: inicial + lançamentos pagos (inclui empresa/transferência,
   porque o dinheiro se mexeu de verdade). */
function accountBalance(account, tx) {
  return r2(num(account.initial_balance) + (tx || [])
    .filter((t) => t.account_id === account.id && t.status === "pago")
    .reduce((s, t) => s + (t.type === "receita" ? num(t.amount) : -num(t.amount)), 0));
}
/* Fatura em aberto do(s) cartão(ões): lançamentos ainda "a pagar" no cartão,
   separados em pessoal/casa x empresa. Transferência (pagamento da fatura) não entra. */
function cardInvoice(accounts, tx) {
  const cardIds = new Set((accounts || []).filter((a) => a.kind === "cartao").map((a) => a.id));
  let personal = 0, company = 0;
  for (const t of tx || []) {
    if (!cardIds.has(t.account_id) || t.is_transfer || t.status === "pago") continue;
    const signed = t.type === "receita" ? -num(t.amount) : num(t.amount);
    if (t.scope === "empresa") company += signed; else personal += signed;
  }
  return { personal: r2(personal), company: r2(company), total: r2(personal + company) };
}
/* A receber da empresa: gastos escopo empresa ainda não reembolsados. */
function companyReceivable(tx) {
  const items = (tx || []).filter((t) => t.type === "gasto" && t.scope === "empresa" && !t.reimbursed && !t.is_transfer);
  return { items, count: items.length, total: r2(items.reduce((s, t) => s + num(t.amount), 0)) };
}
function balancesByKind(accounts, tx) {
  const active = (accounts || []).filter((a) => a.active !== false);
  const sumKind = (kind) => r2(active.filter((a) => a.kind === kind)
    .reduce((s, a) => s + accountBalance(a, tx), 0));
  const maos = sumKind("maos"), banco = sumKind("banco");
  return { maos, banco, disponivel: r2(maos + banco), cartao: cardInvoice(active, tx).total };
}
function categoryTotals(tx, month) {
  const byCat = {};
  for (const t of tx || []) {
    if (monthOf(t.date) !== month || t.type !== "gasto" || !isCountable(t)) continue;
    byCat[t.category || "Outros"] = r2((byCat[t.category || "Outros"] || 0) + num(t.amount));
  }
  return Object.entries(byCat).sort((a, b) => b[1] - a[1]);
}
function scopeTotals(tx, month) {
  const out = { casa: 0, pessoal: 0 };
  for (const t of tx || []) {
    if (monthOf(t.date) !== month || t.type !== "gasto" || !isCountable(t)) continue;
    if (t.scope === "pessoal") out.pessoal = r2(out.pessoal + num(t.amount));
    else out.casa = r2(out.casa + num(t.amount));
  }
  return out;
}
const goalSaved = (contributions, goalId) =>
  r2((contributions || []).filter((c) => c.goal_id === goalId).reduce((s, c) => s + num(c.amount), 0));
function shiftMonth(m, n) {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 1 + n, 1);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}

/* ---------- estado da tela ---------- */
const brl = (v) => num(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const monthName = (m) => new Date(m + "-15T12:00:00").toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
const fmtDate = (d) => d ? String(d).slice(0, 10).split("-").reverse().join("/") : "";
const CAT_ICON = { "Moradia": "🏠", "Alimentação": "🛒", "Transporte": "🚗", "Saúde": "💊",
  "Lazer": "🎉", "Assinaturas": "🔁", "Compras": "🛍️", "Trabalho": "💼", "Outros": "✨" };
const KIND_ICON = { maos: "💵", banco: "🏦", cartao: "💳" };
const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const brlShort = (v) => Math.abs(num(v)) >= 1000
  ? (num(v) / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "k"
  : String(Math.round(num(v)));
function daysUntil(dateStr) {
  const a = new Date(today() + "T12:00:00"), b = new Date(String(dateStr).slice(0, 10) + "T12:00:00");
  return Math.round((b - a) / 86400000);
}
function urgencyChip(dateStr) {
  const d = daysUntil(dateStr);
  if (d < 0) return `<span class="chip red">vencido há ${-d} dia${d === -1 ? "" : "s"}</span>`;
  if (d === 0) return `<span class="chip red">vence hoje</span>`;
  if (d === 1) return `<span class="chip amber">amanhã</span>`;
  if (d <= 7) return `<span class="chip amber">em ${d} dias</span>`;
  return `<span class="chip green">em ${d} dias</span>`;
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const personName = (id) => (PEOPLE.find((p) => p.id === id) || {}).name || id || "";
const moneyInput = (v) => v === "" || v == null ? "" : String(v).replace(".", ",");
function uuid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

let session = null;        // {access_token, refresh_token, expires_at, user}
let person = null;         // 'pablo' | 'viih'
let data = { accounts: [], tx: [], goals: [], contributions: [], budgets: {}, monthlyLimit: 0 };
let view = "inicio";
let cursor = monthOf(today());
let filter = { account: "todas", status: "todas", scope: "todas", q: "" };
let booting = true, fatalError = "", busy = false, lastLoad = 0;
let authError = "", authPerson = "pablo", setupStatus = null;

const activeAccounts = () => data.accounts.filter((a) => a.active !== false);
const accountById = (id) => data.accounts.find((a) => a.id === id);
const accountName = (id) => (accountById(id) || {}).name || "Local removido";
const ownerLabel = (a) => a.owner_person ? personName(a.owner_person) : "Conjunta";
const allCategories = () => [...new Set([...CATEGORIES, ...Object.keys(data.budgets),
  ...data.tx.map((t) => t.category).filter(Boolean)])];

/* ---------- Supabase REST ---------- */
function friendlyError(payload, status) {
  const raw = (payload && (payload.message || payload.msg || payload.error_description || payload.error)) || "";
  const m = String(raw).toLowerCase();
  if (m.includes("invalid login credentials")) return "PIN incorreto.";
  if (m.includes("pin já definido") || m.includes("pin ja definido")) return "Esse perfil já tem PIN. Entra com o teu PIN.";
  if (m.includes("pin inválido") || m.includes("pin invalido")) return "PIN precisa ter de 4 a 6 números.";
  if (m.includes("already registered") || m.includes("already exists") && m.includes("user"))
    return "Esse e-mail já tem conta. Tenta entrar em vez de criar.";
  if (m.includes("email not confirmed")) return "E-mail ainda não confirmado. Abre o link que chegou no teu e-mail e depois entra.";
  if (m.includes("password") && (m.includes("weak") || m.includes("short") || m.includes("least")))
    return "Senha muito fraca/curta. Usa pelo menos 6 caracteres.";
  if (m.includes("invalid email") || m.includes("unable to validate email")) return "E-mail inválido, confere aí.";
  if (m.includes("rate limit") || status === 429) return "Muitas tentativas seguidas. Espera um pouquinho e tenta de novo.";
  if (m.includes("already") && (m.includes("claim") || m.includes("profile") || m.includes("person") || m.includes("taken")))
    return "Esse perfil já foi escolhido por outra conta. Se és tu, entra com o e-mail que usaste da primeira vez.";
  if (m.includes("foreign key"))
    return "Não deu pra apagar: ainda há lançamentos ligados a isso. Desativa o local em vez de apagar.";
  if (m.includes("check constraint") || m.includes("violates"))
    return "Algum valor não foi aceito pelo servidor. Confere os campos e tenta de novo.";
  if (m.includes("row-level security") || m.includes("permission denied") || status === 403)
    return "Sem permissão pra isso (a conta pessoal do outro é privada).";
  if (status === 401) return "Sessão expirada. Entra de novo, por favor.";
  return raw ? "Não deu certo: " + raw : "Não deu certo (erro " + status + "). Tenta de novo.";
}
async function fetchJson(url, options) {
  let res;
  try { res = await fetch(url, options); }
  catch { throw new Error("Sem conexão com o servidor. Confere a internet e tenta de novo."); }
  const text = await res.text();
  let payload = null;
  if (text) { try { payload = JSON.parse(text); } catch { payload = { message: text }; } }
  if (!res.ok) { const e = new Error(friendlyError(payload, res.status)); e.status = res.status; throw e; }
  return payload;
}
function saveSession(payload) {
  if (!payload || !payload.access_token) return false;
  session = {
    access_token: payload.access_token,
    refresh_token: payload.refresh_token || (session && session.refresh_token) || "",
    expires_at: payload.expires_at || Math.floor(Date.now() / 1000) + (payload.expires_in || 3600),
    user: payload.user || (session && session.user) || null,
  };
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* sem storage */ }
  return true;
}
function restoreSession() {
  try { session = JSON.parse(localStorage.getItem(SESSION_KEY)) || null; } catch { session = null; }
  if (session && !session.access_token) session = null;
}
function clearSession() {
  session = null; person = null;
  try { localStorage.removeItem(SESSION_KEY); } catch { /* sem storage */ }
}
let refreshing = null;
function refreshSession() {
  if (!session || !session.refresh_token) return Promise.reject(new Error("Sessão expirada. Entra de novo, por favor."));
  if (!refreshing) {
    refreshing = fetchJson(SUPABASE_URL + "/auth/v1/token?grant_type=refresh_token", {
      method: "POST",
      headers: { apikey: SUPABASE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    }).then((p) => { if (!saveSession(p)) throw new Error("Sessão expirada. Entra de novo, por favor."); })
      .catch((e) => { // refresh recusado pelo servidor = sessão morta; falha de rede, mantém
        if (e.status === 400 || e.status === 401) {
          clearSession(); const err = new Error("Sessão expirada. Entra de novo, por favor."); err.status = 401; throw err;
        }
        throw e;
      })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}
async function ensureFresh() {
  if (session && session.expires_at && session.expires_at - Math.floor(Date.now() / 1000) < 60)
    await refreshSession();
}
async function api(path, { method = "GET", body, retry = true } = {}) {
  await ensureFresh();
  const headers = { apikey: SUPABASE_KEY, Authorization: "Bearer " + (session ? session.access_token : SUPABASE_KEY) };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") headers.Prefer = "return=representation";
  try {
    return await fetchJson(SUPABASE_URL + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch (e) {
    if (e.status === 401 && retry && session && session.refresh_token) {
      await refreshSession();
      return api(path, { method, body, retry: false });
    }
    throw e;
  }
}
async function authPost(path, body) {
  return fetchJson(SUPABASE_URL + path, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/* ---------- carregar dados ---------- */
const normTx = (t) => ({ ...t, amount: num(t.amount), date: String(t.date || "").slice(0, 10),
  category: t.category || "Outros", scope: t.scope || "casa", status: t.status || "pendente",
  is_transfer: !!t.is_transfer, reimbursed: !!t.reimbursed });
const normAccount = (a) => ({ ...a, initial_balance: num(a.initial_balance),
  credit_limit: a.credit_limit == null ? null : num(a.credit_limit),
  due_day: a.due_day == null ? null : Number(a.due_day), sort: num(a.sort), active: a.active !== false });
async function loadData() {
  const [accounts, tx, goals, contributions, budgets, settings] = await Promise.all([
    api("/rest/v1/fc_accounts?select=*&order=sort.asc,created_at.asc&limit=10000"),
    api("/rest/v1/fc_transactions?select=*&order=date.desc,created_at.desc&limit=10000"),
    api("/rest/v1/fc_goals?select=*&order=created_at.asc&limit=10000"),
    api("/rest/v1/fc_goal_contributions?select=*&order=date.desc,created_at.desc&limit=10000"),
    api("/rest/v1/fc_budgets?select=*&limit=10000"),
    api("/rest/v1/fc_settings?select=*&limit=10000"),
  ]);
  const monthly = (settings || []).find((s) => s.key === "monthly_limit");
  let monthlyLimit = 0;
  if (monthly) {
    const v = monthly.value;
    monthlyLimit = num(typeof v === "object" && v !== null ? (v.value ?? v.amount) : v);
  }
  data = {
    accounts: (accounts || []).map(normAccount),
    tx: (tx || []).map(normTx),
    goals: (goals || []).map((g) => ({ ...g, target: num(g.target), deadline: g.deadline ? String(g.deadline).slice(0, 10) : "" })),
    contributions: (contributions || []).map((c) => ({ ...c, amount: num(c.amount), date: String(c.date || "").slice(0, 10) })),
    budgets: Object.fromEntries((budgets || []).map((b) => [b.category, num(b.monthly_limit)])),
    monthlyLimit,
  };
  lastLoad = Date.now();
}
async function loadProfileAndData() {
  const profiles = await api("/rest/v1/fc_profiles?select=*");
  person = profiles && profiles.length ? profiles[0].person : null;
  if (person) await loadData();
}

/* ---------- avisos / escrita ---------- */
function toast(msg, isError) {
  let el = document.getElementById("toast");
  if (!el) { el = document.createElement("div"); el.id = "toast"; document.body.appendChild(el); }
  el.textContent = msg;
  el.className = "toast show" + (isError ? " err" : "");
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.className = "toast"; }, isError ? 6000 : 3200);
}
/* Executa a escrita, recarrega tudo do servidor e redesenha. */
async function mutate(fn, successMsg, { close = true } = {}) {
  if (busy) return;
  busy = true;
  document.querySelectorAll("button").forEach((b) => { b.disabled = true; });
  try {
    await fn();
    await loadData();
    if (close) closeModal();
    render();
    if (successMsg) toast(successMsg);
  } catch (e) {
    if (e.status === 401) { clearSession(); closeModal(); render(); }
    toast(e.message || "Não deu certo. Tenta de novo.", true);
  } finally {
    busy = false;
    document.querySelectorAll("button").forEach((b) => { b.disabled = false; });
  }
}

/* ---------- alertas ---------- */
function alerts() {
  const out = [];
  const m = monthOf(today());
  const t = monthTotals(data.tx, m);
  for (const [cat, limit] of Object.entries(data.budgets)) {
    if (!limit) continue;
    const spent = data.tx.filter((x) => monthOf(x.date) === m && x.type === "gasto" && isCountable(x) && x.category === cat)
      .reduce((s, x) => s + x.amount, 0);
    if (spent >= limit * 0.8) out.push(`${cat} perto do limite: ${brl(spent)} de ${brl(limit)} neste mês.`);
  }
  const due = data.tx.filter((x) => x.type === "gasto" && x.status !== "pago" && isCountable(x) && x.date <= today());
  if (due.length) out.push(`${due.length} conta(s) vencida(s) ou vencendo hoje, somando ${brl(due.reduce((s, x) => s + x.amount, 0))}.`);
  if (data.monthlyLimit && t.spent >= data.monthlyLimit * 0.85)
    out.push(`Gastos do mês em ${Math.round((t.spent / data.monthlyLimit) * 100)}% do limite de ${brl(data.monthlyLimit)}.`);
  return out;
}

/* ---------- telas ---------- */
function render() {
  const app = document.getElementById("app");
  if (booting) { app.innerHTML = `<div class="auth"><div class="logo">💜</div><h1>Finanças do Casal</h1><p class="muted tagline">Carregando…</p></div>`; return; }
  if (fatalError) {
    app.innerHTML = `<div class="auth"><h1>Finanças do Casal</h1>
      <section class="card"><p>${esc(fatalError)}</p>
      <div class="row wrap"><button id="retry-boot">Tentar de novo</button>
      <button class="ghost" id="fatal-logout">Sair</button></div></section></div>`;
    document.getElementById("retry-boot").onclick = boot;
    document.getElementById("fatal-logout").onclick = logout;
    return;
  }
  if (!session || !person) return renderAuth(app);
  document.body.dataset.person = person;
  const views = { inicio: viewHome, gastos: viewTx, metas: viewGoals, analises: viewAnalysis, ajustes: viewSettings };
  app.innerHTML = views[view]() + nav();
  bind();
}
function nav() {
  const icons = {
    inicio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>',
    gastos: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
    metas: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>',
    analises: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 20V10M12 20V4M19 20v-7"/></svg>',
    ajustes: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/></svg>',
  };
  const item = (id, label) => `<button data-view="${id}" class="${view === id ? "on" : ""}">${icons[id]}${label}</button>`;
  return `<nav>${item("inicio", "Início")}${item("gastos", "Gastos")}${item("metas", "Metas")}${item("analises", "Análises")}${item("ajustes", "Ajustes")}</nav>`;
}
function monthPicker() {
  return `<div class="month-nav"><button class="ghost" data-month="-1" aria-label="Mês anterior">‹</button>
  <span class="mname">${monthName(cursor)}</span>
  <button class="ghost" data-month="1" aria-label="Próximo mês">›</button></div>`;
}
async function derivePassword(personId, pin) {
  const raw = new TextEncoder().encode(`financas-casal:v2:${personId}:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", raw);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function fetchSetupStatus() {
  try { setupStatus = await authPost("/rest/v1/rpc/fc_setup_status", {}); }
  catch { setupStatus = null; }
  return setupStatus;
}
function renderAuth(app) {
  document.body.dataset.person = authPerson;
  const pinSet = setupStatus ? !!setupStatus[authPerson] : null;
  app.innerHTML = `<div class="auth">
  <div class="logo">💜</div>
  <h1>Finanças do Casal</h1>
  <p class="muted tagline">Escolhe quem és tu e digita teu PIN.
  ${pinSet === false ? "Primeira vez neste perfil: o PIN que digitares fica sendo o teu." : ""}</p>
  <div class="grid">
    ${PEOPLE.map((p) => `<button class="choice ${authPerson === p.id ? "on" : ""}" data-person="${p.id}">
      <span class="avatar">${p.name[0]}</span><strong>${p.name}</strong></button>`).join("")}
  </div>
  <section class="card">
    <label>Teu PIN (4 a 6 números)<input id="auth-pin" class="pin-input" type="password" inputmode="numeric" autocomplete="current-password" placeholder="••••" maxlength="6"></label>
    ${authError ? `<p class="small neg">${esc(authError)}</p>` : ""}
    <button id="auth-ok" style="width:100%">${pinSet === false ? "Criar PIN e entrar" : "Entrar"} como ${esc(personName(authPerson))}</button>
    <p class="small muted" style="text-align:center;margin:14px 0 0">Sem e-mail, sem confirmação. A conta pessoal do outro continua privada.</p>
  </section></div>`;
  app.querySelectorAll("[data-person]").forEach((b) => b.onclick = () => { authPerson = b.dataset.person; authError = ""; render(); });
  const submit = async () => {
    const pin = document.getElementById("auth-pin").value.trim();
    authError = "";
    if (!/^\d{4,6}$/.test(pin)) { authError = "PIN precisa ter de 4 a 6 números."; return render(); }
    const btn = document.getElementById("auth-ok"); btn.disabled = true; btn.textContent = "Um momento…";
    try {
      const derived = await derivePassword(authPerson, pin);
      const status = await fetchSetupStatus();
      if (status && !status[authPerson]) {
        await authPost("/rest/v1/rpc/fc_setup_pin",
          { p_person: authPerson, p_pin: pin, p_derived: derived });
      }
      const res = await authPost("/auth/v1/token?grant_type=password",
        { email: authPerson + "@financas-casal.invalid", password: derived });
      if (!saveSession(res)) throw new Error("Não deu pra entrar. Tenta de novo.");
      booting = true; render();
      await loadProfileAndData();
      if (!person) throw new Error("Perfil não encontrado. Tenta de novo.");
      booting = false; view = "inicio"; render();
      toast("Pronto, " + personName(person) + "! Dados sincronizados.");
    } catch (e) {
      booting = false; clearSession(); authError = e.message; render();
    }
  };
  document.getElementById("auth-ok").onclick = submit;
  document.getElementById("auth-pin").onkeydown = (e) => { if (e.key === "Enter") submit(); };
}
async function logout() {
  try {
    if (session) await fetch(SUPABASE_URL + "/auth/v1/logout?scope=local", {
      method: "POST",
      headers: { apikey: SUPABASE_KEY, Authorization: "Bearer " + session.access_token },
    });
  } catch { /* sai local mesmo assim */ }
  clearSession();
  document.body.dataset.person = authPerson;
  fatalError = ""; authError = ""; view = "inicio"; fetchSetupStatus().then(render);
  data = { accounts: [], tx: [], goals: [], contributions: [], budgets: {}, monthlyLimit: 0 };
  render();
}

function placeRow(a, maxPositive) {
  const isCard = a.kind === "cartao";
  const invoice = isCard ? cardInvoice([a], data.tx) : null;
  const value = isCard ? invoice.total : accountBalance(a, data.tx);
  const limitPct = isCard && a.credit_limit ? Math.min(100, Math.round((value / a.credit_limit) * 100)) : null;
  const sharePct = !isCard && maxPositive > 0 ? Math.max(0, Math.min(100, Math.round((value / maxPositive) * 100))) : 0;
  const barClass = isCard ? (limitPct >= 85 ? "red" : limitPct >= 60 ? "amber" : "") : "teal";
  const meta = [KIND_LABEL[a.kind] || a.kind, ownerLabel(a), a.bank || "",
    isCard && a.due_day ? "vence dia " + a.due_day : "",
    isCard && a.credit_limit ? limitPct + "% do limite de " + brl(a.credit_limit) : ""]
    .filter(Boolean).join(" · ");
  return `<div class="place">
    <div class="ic">${KIND_ICON[a.kind] || "💰"}</div>
    <div class="mid"><div class="name">${esc(a.name)}</div>
      <div class="meta">${esc(meta)}</div>
      ${isCard
        ? (a.credit_limit ? `<div class="bar ${barClass}"><i style="width:${limitPct}%"></i></div>` : "")
        : `<div class="bar ${barClass}"><i style="width:${sharePct}%"></i></div>`}
    </div>
    <div class="val"><span class="k">${isCard ? "Fatura" : "Saldo"}</span>
      <span class="${value < 0 ? "neg" : ""}">${brl(value)}</span></div>
  </div>`;
}
function dueRow(t) {
  const d = daysUntil(t.date);
  const badgeClass = d <= 0 ? "hot" : d <= 7 ? "soon" : "";
  const [, m, day] = String(t.date).slice(0, 10).split("-");
  return `<div class="due-row">
    <div class="date-badge ${badgeClass}"><span class="d">${Number(day)}</span><span class="m">${MONTHS_SHORT[Number(m) - 1] || ""}</span></div>
    <div class="mid"><div class="name">${CAT_ICON[t.category] || "✨"} ${esc(t.description)}</div>
      <div class="meta">${urgencyChip(t.date)} <span>${esc(accountName(t.account_id))} · ${esc(SCOPE_LABEL[t.scope] || t.scope)}</span></div></div>
    <div><div class="val">${brl(t.amount)}</div>
      <div class="actions" style="margin-top:5px;text-align:right"><button class="ghost small" data-pay="${esc(t.id)}">Baixar</button></div></div>
  </div>`;
}
function monthChart() {
  const months = [5, 4, 3, 2, 1, 0].map((n) => shiftMonth(cursor, -n));
  const totals = months.map((m) => monthTotals(data.tx, m));
  const max = Math.max(1, ...totals.map((t) => Math.max(t.spent, t.income)));
  const cols = months.map((m, i) => {
    const h = Math.max(3, Math.round((totals[i].spent / max) * 100));
    return `<div class="col ${m === cursor ? "now" : ""}">
      <span class="amt">${totals[i].spent ? brlShort(totals[i].spent) : ""}</span>
      <div class="colbar" style="height:${h}%"></div></div>`;
  }).join("");
  const labels = months.map((m) =>
    `<span class="${m === cursor ? "now" : ""}">${MONTHS_SHORT[Number(m.slice(5, 7)) - 1]}</span>`).join("");
  return `<div class="chart">${cols}</div><div class="chart-labels">${labels}</div>`;
}
/* Missões e pontos do mês — calculados dos dados, sem cadastro extra.
   É o empurrãozinho visual dos prints; quem alimenta é o uso normal do app. */
function monthMissions() {
  const m = cursor;
  const overdue = data.tx.filter((x) => x.type === "gasto" && x.status !== "pago" && isCountable(x) && x.date < today());
  const savedThisMonth = r2(data.contributions.filter((c) => monthOf(c.date) === m)
    .reduce((s, c) => s + c.amount, 0));
  const t = monthTotals(data.tx, m);
  const limit = data.monthlyLimit;
  const launched = data.tx.filter((x) => monthOf(x.date) === m && !x.is_transfer).length;
  const missions = [
    { icon: "📅", name: "Contas em dia", pts: 30, done: overdue.length === 0,
      meta: overdue.length === 0 ? "Nenhuma conta vencida" : overdue.length + " conta(s) vencida(s) pra baixar" },
    { icon: "🎯", name: "Guardar nas metas", pts: 30, done: savedThisMonth > 0,
      meta: savedThisMonth > 0 ? brl(savedThisMonth) + " guardado neste mês" : "Nada guardado neste mês ainda" },
    { icon: "⚖️", name: limit ? "Respeitar o limite do mês" : "Fechar o mês no positivo", pts: 25,
      done: limit ? t.spent <= limit : (t.income > 0 && t.leftover >= 0),
      meta: limit ? brl(t.spent) + " de " + brl(limit)
        : t.income > 0 ? "Sobrou " + brl(t.leftover) + " até agora" : "Esperando a primeira entrada do mês" },
    { icon: "🧾", name: "Tudo registrado", pts: 15, done: launched >= 5,
      meta: launched + " lançamento(s) neste mês" + (launched >= 5 ? "" : " · meta: 5") },
  ];
  const points = missions.filter((x) => x.done).reduce((s, x) => s + x.pts, 0);
  const level = points >= 85 ? "Casal afiado 🏆" : points >= 55 ? "Organizados 💪" : points >= 30 ? "No caminho 🌱" : "Começando ✨";
  return { missions, points, level };
}
function missionsCard() {
  const { missions, points, level } = monthMissions();
  return `<section class="card">
    <div class="card-head"><h2>🏅 Missões do mês</h2><span class="chip violet">${level}</span></div>
    <div class="row"><span class="points">${points}<span class="small muted"> / 100 pontos</span></span>
      <span class="small muted">${missions.filter((x) => x.done).length} de ${missions.length} missões</span></div>
    <div class="bar green"><i style="width:${points}%"></i></div>
    ${missions.map((x) => `<div class="mission ${x.done ? "done" : ""}">
      <div class="ic">${x.done ? "✅" : x.icon}</div>
      <div class="mid"><div class="name">${esc(x.name)}</div><div class="meta">${esc(x.meta)}</div></div>
      <span class="chip ${x.done ? "green" : "violet"}">+${x.pts} pts</span></div>`).join("")}
  </section>`;
}
function invoiceCard(invoice) {
  const cards = activeAccounts().filter((a) => a.kind === "cartao");
  if (!cards.length) return "";
  const totalLimit = r2(cards.reduce((s, a) => s + num(a.credit_limit), 0));
  const usedPct = totalLimit ? Math.min(100, Math.round((invoice.total / totalLimit) * 100)) : 0;
  const personalPct = invoice.total > 0 ? Math.round((invoice.personal / invoice.total) * 100) : 0;
  const dueDays = [...new Set(cards.map((a) => a.due_day).filter(Boolean))];
  return `<section class="card">
    <div class="card-head"><h2>💳 Fatura do cartão</h2>
      ${dueDays.length ? `<span class="hint">vence dia ${dueDays.join(", ")}</span>` : ""}</div>
    <div class="big" style="font-size:32px">${brl(invoice.total)}</div>
    ${invoice.total > 0 ? `<div class="split">
        <i class="pessoal" style="width:${personalPct}%"></i>
        <i class="empresa" style="width:${100 - personalPct}%"></i></div>
      <div class="legend">
        <span><span class="dot" style="background:var(--accent)"></span>Pessoal/casa <b>${brl(invoice.personal)}</b></span>
        <span><span class="dot" style="background:var(--amber)"></span>Empresa CTS <b>${brl(invoice.company)}</b></span>
      </div>` : `<p class="small muted" style="margin:6px 0 0">Fatura zerada. 🎉</p>`}
    ${totalLimit ? `<div class="bar ${usedPct >= 85 ? "red" : usedPct >= 60 ? "amber" : ""}" style="margin-top:14px"><i style="width:${usedPct}%"></i></div>
    <div class="small muted">${usedPct}% do limite total de ${brl(totalLimit)}</div>` : ""}
  </section>`;
}
function viewHome() {
  const t = monthTotals(data.tx, cursor);
  const byKind = balancesByKind(data.accounts, data.tx);
  const invoice = cardInvoice(activeAccounts(), data.tx);
  const receivable = companyReceivable(data.tx);
  const hasCard = activeAccounts().some((a) => a.kind === "cartao");
  const limit = data.monthlyLimit;
  const limitPct = limit ? Math.min(100, Math.round((t.spent / limit) * 100)) : 0;
  const upcoming = data.tx.filter((x) => x.type === "gasto" && x.status !== "pago" && isCountable(x))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
  const upcomingTotal = r2(data.tx.filter((x) => x.type === "gasto" && x.status !== "pago" && isCountable(x))
    .reduce((s, x) => s + x.amount, 0));
  const places = activeAccounts();
  const maxPositive = Math.max(0, ...places.filter((a) => a.kind !== "cartao")
    .map((a) => accountBalance(a, data.tx)));
  const recent = [...data.tx].sort((a, b) =>
    String(b.created_at || b.date).localeCompare(String(a.created_at || a.date))).slice(0, 5);
  const goalsSaved = r2(data.goals.reduce((s, g) => s + goalSaved(data.contributions, g.id), 0));
  const goalsTarget = r2(data.goals.reduce((s, g) => s + g.target, 0));
  const goalsPct = goalsTarget ? Math.min(100, Math.round((goalsSaved / goalsTarget) * 100)) : 0;
  const hour = new Date().getHours();
  const greeting = hour < 6 ? "Boa madrugada" : hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  return `
  <div class="topbar">
    <div><div class="hello">${greeting},</div><h1>${esc(personName(person))} ${person === "viih" ? "💗" : "🥕"}</h1></div>
    <div class="row">
      <button class="ghost icon-btn" id="refresh-data" title="Atualizar" aria-label="Atualizar">↻</button>
      <div class="avatar">${esc(personName(person)[0] || "?")}</div>
    </div>
  </div>
  ${alerts().map((a) => `<div class="card alert">⚠️ ${esc(a)}</div>`).join("")}

  <section class="card hero">
    <div class="label">Disponível agora · em mãos + bancos</div>
    <div class="big">${brl(byKind.disponivel)}</div>
    <div class="sub">💵 ${brl(byKind.maos)} em mãos &nbsp;·&nbsp; 🏦 ${brl(byKind.banco)} nos bancos${hasCard ? ` &nbsp;·&nbsp; 💳 fatura ${brl(byKind.cartao)}` : ""}</div>
    <div class="hero-stats">
      <div class="hero-stat"><div class="k">Sobrou no mês</div>
        <div class="v">${brl(t.leftover)}</div></div>
      <div class="hero-stat"><div class="k">Ainda a pagar</div>
        <div class="v">${brl(upcomingTotal)}</div></div>
    </div>
    ${limit ? `<div class="bar" style="margin-top:16px"><i style="width:${limitPct}%"></i></div>
    <div class="sub" style="margin-top:0">${limitPct}% do limite do mês (${brl(limit)}) · ainda pode gastar ${brl(Math.max(0, limit - t.spent))}</div>` : ""}
  </section>

  <div class="row" style="margin-top:6px"><h2 style="text-transform:capitalize">${monthName(cursor)}</h2>${monthPicker()}</div>
  <div class="stats four">
    <div class="stat in"><div class="ic">⬇️</div><div class="k">Entrou</div><div class="v pos">${brl(t.income)}</div></div>
    <div class="stat left"><div class="ic">💜</div><div class="k">Sobrou</div><div class="v ${t.leftover >= 0 ? "pos" : "neg"}">${brl(t.leftover)}</div></div>
    <div class="stat paid"><div class="ic">✅</div><div class="k">Já pago</div><div class="v">${brl(t.paid)}</div></div>
    <div class="stat due"><div class="ic">⏳</div><div class="k">A pagar</div><div class="v warn">${brl(t.pending)}</div></div>
  </div>

  <section class="card">
    <div class="card-head"><h2>📅 Próximos vencimentos</h2>
      ${upcoming.length ? `<span class="hint">${brl(upcomingTotal)} no total</span>` : ""}</div>
    ${upcoming.length ? upcoming.map(dueRow).join("")
      : `<div class="empty"><span class="ic">🎉</span>Nada a pagar. Tudo em dia!</div>`}
  </section>

  ${missionsCard()}

  ${invoiceCard(invoice)}

  <section class="card">
    <div class="card-head"><h2>📍 Onde está o dinheiro</h2><span class="hint">pessoal do outro é privado</span></div>
    ${places.length ? places.map((a) => placeRow(a, maxPositive)).join("")
      : `<div class="empty"><span class="ic">👛</span>Nenhum local ativo. Cria em Ajustes.</div>`}
  </section>

  ${receivable.count ? `<section class="card cts">
    <div class="card-head"><h2>🧾 A receber da CTS</h2><span class="chip amber">${receivable.count} lançamento${receivable.count > 1 ? "s" : ""}</span></div>
    <div class="big">${brl(receivable.total)}</div>
    <p class="small muted" style="margin:6px 0 14px">Gasto da empresa pago por ti — fora das tuas contas pessoais${hasCard ? `. Na fatura do cartão: ${brl(invoice.company)} da empresa e ${brl(invoice.personal)} pessoal/casa` : ""}.</p>
    <button id="company-paid" style="width:100%">Empresa pagou</button>
  </section>` : ""}

  <section class="card">
    <div class="card-head"><h2>📊 Gastos dos últimos meses</h2>
      <button class="link small" data-view="analises">ver análises</button></div>
    ${monthChart()}
    <p class="small muted" style="margin:10px 0 0">Sem contar empresa (CTS) nem transferências.</p>
  </section>

  ${data.goals.length ? `<section class="card">
    <div class="card-head"><h2>🎯 Metas</h2><button class="link small" data-view="metas">ver metas</button></div>
    <div class="row"><span class="muted small">Guardado até agora</span><strong>${brl(goalsSaved)} de ${brl(goalsTarget)}</strong></div>
    <div class="bar green"><i style="width:${goalsPct}%"></i></div>
    <div class="small muted">${goalsPct}% do caminho · ${data.goals.length} meta${data.goals.length > 1 ? "s" : ""}</div>
  </section>` : ""}

  <section class="card">
    <div class="card-head"><h2>🕘 Últimos lançamentos</h2>
      <button class="link small" data-view="gastos">ver todos</button></div>
    ${recent.length ? recent.map(txRow).join("")
      : `<div class="empty"><span class="ic">🌱</span>Nada lançado ainda. Manda um comprovante pro Muse que ele cadastra pra ti.</div>`}
  </section>

  ${person === "viih" ? `<div class="love-note"><span class="heart">💗</span>
    <div class="msg">“Não esquece que eu sempre vou te amar.”<span class="sign">Ass. Pablo</span></div></div>` : ""}

  <div class="manual-row">
    <button class="ghost small" id="manual-add">+ Registrar manualmente</button>
    <button class="ghost small" id="transfer">⇄ Transferir</button>
  </div>`;
}
function txRow(t) {
  const sign = t.type === "receita" ? "+" : "−";
  const overdue = t.status !== "pago" && t.date < today() && isCountable(t);
  const meta = [fmtDate(t.date), accountName(t.account_id), SCOPE_LABEL[t.scope] || t.scope,
    t.created_by ? "por " + personName(t.created_by) : ""].filter(Boolean).join(" · ");
  return `<div class="tx">
    <div class="ic">${t.is_transfer ? "⇄" : (CAT_ICON[t.category] || "✨")}</div>
    <div class="mid"><div class="name">${esc(t.description)}</div>
      <div class="meta">${esc(meta)}</div>
      <div class="meta">
        ${t.is_transfer ? `<span class="tag">Transferência</span>` : ""}
        ${t.scope === "empresa" ? `<span class="tag ${t.reimbursed ? "ok" : "empresa"}">${t.reimbursed ? "CTS reembolsou" : "A receber da CTS"}</span>` : ""}
        ${overdue ? `<span class="chip red">vencido</span>` : t.status !== "pago" && !t.is_transfer ? `<span class="chip amber">a pagar</span>` : ""}
      </div></div>
    <div><div class="val ${t.type === "receita" ? "pos" : ""}">${sign} ${brl(t.amount)}</div>
      <div class="actions">
        ${t.status !== "pago" && !t.is_transfer ? `<button class="ghost small" data-pay="${esc(t.id)}">Baixar</button>` : ""}
        <button class="ghost small" data-edit="${esc(t.id)}">Editar</button>
      </div></div>
  </div>`;
}
function viewTx() {
  let list = data.tx.filter((t) => monthOf(t.date) === cursor)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.created_at || "").localeCompare(String(a.created_at || "")));
  if (filter.account !== "todas") list = list.filter((t) => t.account_id === filter.account);
  if (filter.status !== "todas") list = list.filter((t) => t.status === filter.status);
  if (filter.scope !== "todas") list = list.filter((t) => t.scope === filter.scope);
  if (filter.q) list = list.filter((t) =>
    (t.description + " " + t.category + " " + accountName(t.account_id)).toLowerCase().includes(filter.q.toLowerCase()));
  const t = monthTotals(data.tx, cursor);
  const receivable = companyReceivable(data.tx.filter((x) => monthOf(x.date) === cursor));
  const pill = (attr, id, label, current) =>
    `<button class="pill ${current === id ? "on" : ""}" data-${attr}="${esc(id)}">${esc(label)}</button>`;
  return `<div class="topbar"><div><h1>Gastos</h1><div class="hello">Entradas e saídas do mês</div></div>
    <button class="ghost small" id="manual-add">+ Registrar</button></div>
  <section class="card hero">
    <div class="row"><span class="label">Total que saiu · casa + pessoal</span>${monthPicker()}</div>
    <div class="big" style="font-size:34px;margin-top:6px">${brl(t.spent)}</div>
    <div class="hero-stats" style="grid-template-columns:repeat(3,1fr)">
      <div class="hero-stat"><div class="k">Entrou</div><div class="v">${brl(t.income)}</div></div>
      <div class="hero-stat"><div class="k">Já pago</div><div class="v">${brl(t.paid)}</div></div>
      <div class="hero-stat"><div class="k">A pagar</div><div class="v">${brl(t.pending)}</div></div>
    </div>
    ${receivable.count ? `<p class="sub" style="margin:12px 0 0">🧾 Empresa (CTS) a receber neste mês: <strong>${brl(receivable.total)}</strong> — fora dos totais acima.</p>` : ""}
  </section>
  <input id="q" type="search" placeholder="🔎 Buscar lançamento…" value="${esc(filter.q)}">
  <div class="pills">
    <button class="pill" data-shortcut="apagar">⏳ A pagar</button>
    <button class="pill" data-shortcut="cartao">💳 Cartão</button>
    <button class="pill" data-shortcut="empresa">🧾 Empresa CTS</button>
    <button class="pill" data-shortcut="casa">🏠 Casa</button>
    <button class="pill" data-shortcut="pessoal">👤 Pessoal</button>
    <button class="pill" data-shortcut="limpar">✕ Limpar</button>
  </div>
  <div class="pills">
    ${pill("faccount", "todas", "Todos os locais", filter.account)}
    ${activeAccounts().map((a) => pill("faccount", a.id, a.name, filter.account)).join("")}
  </div>
  <div class="pills">
    ${pill("fstatus", "todas", "Todas", filter.status)}${pill("fstatus", "pendente", "A pagar", filter.status)}${pill("fstatus", "pago", "Pagas", filter.status)}
    ${pill("fscope", "todas", "Todos os escopos", filter.scope)}${pill("fscope", "casa", "Casa", filter.scope)}${pill("fscope", "pessoal", "Pessoal", filter.scope)}${pill("fscope", "empresa", "Empresa CTS", filter.scope)}
  </div>
  <section class="card">${list.length ? list.map(txRow).join("") : `<div class="empty"><span class="ic">🔍</span>Nenhum lançamento com esses filtros neste mês.</div>`}</section>
  <div class="manual-row"><button class="ghost small" id="transfer">⇄ Transferir entre locais</button></div>`;
}
function viewGoals() {
  const savedOf = (g) => goalSaved(data.contributions, g.id);
  const saved = r2(data.goals.reduce((s, g) => s + savedOf(g), 0));
  const target = r2(data.goals.reduce((s, g) => s + g.target, 0));
  return `<div class="topbar"><div><h1>Metas 🎯</h1><div class="hello">Um pouco todo mês, até chegar lá</div></div><button class="ghost small" id="new-goal">+ Nova meta</button></div>
  <section class="card"><div class="grid3">
    <div class="small muted">JÁ GUARDADO<br><strong style="color:var(--text)">${brl(saved)}</strong></div>
    <div class="small muted">FALTA JUNTAR<br><strong style="color:var(--text)">${brl(Math.max(0, target - saved))}</strong></div>
    <div class="small muted">METAS<br><strong style="color:var(--text)">${data.goals.length}</strong></div>
  </div></section>
  ${data.goals.map((g) => {
    const savedG = savedOf(g);
    const pct = g.target ? Math.min(100, Math.round((savedG / g.target) * 100)) : 0;
    const history = data.contributions.filter((c) => c.goal_id === g.id).slice(0, 3);
    return `<section class="card"><div class="row"><h2>${esc(g.name)}</h2><span class="tag">${pct}%</span></div>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <div class="small muted">Guardado ${brl(savedG)} de ${brl(g.target)}${g.deadline ? " · até " + fmtDate(g.deadline) : ""}</div>
    ${history.map((h) => `<div class="row small"><span>${fmtDate(h.date)}${h.created_by ? " · " + esc(personName(h.created_by)) : ""}</span><span class="pos">+${brl(h.amount)}</span></div>`).join("")}
    <div class="row wrap" style="margin-top:12px">
      <button data-save-goal="${esc(g.id)}">Guardar</button>
      <button class="ghost" data-edit-goal="${esc(g.id)}">Editar</button>
      <button class="danger" data-del-goal="${esc(g.id)}">Apagar</button></div></section>`;
  }).join("") || `<section class="card"><p class="muted">Nenhuma meta ainda. Cria a primeira: reserva de emergência, viagem…</p></section>`}`;
}
function viewAnalysis() {
  const cur = monthTotals(data.tx, cursor), prev = monthTotals(data.tx, shiftMonth(cursor, -1));
  const cats = categoryTotals(data.tx, cursor);
  const max = cats.length ? cats[0][1] : 1;
  const scopes = scopeTotals(data.tx, cursor);
  const byAccount = {};
  data.tx.filter((t) => monthOf(t.date) === cursor && t.type === "gasto" && isCountable(t))
    .forEach((t) => { byAccount[t.account_id] = r2((byAccount[t.account_id] || 0) + t.amount); });
  const accountRows = Object.entries(byAccount).sort((a, b) => b[1] - a[1]);
  const months = [5, 4, 3, 2, 1, 0].map((n) => shiftMonth(cursor, -n));
  const maxMonth = Math.max(1, ...months.map((m) => monthTotals(data.tx, m).spent));
  const delta = (a, b) => b ? `${a >= b ? "▲" : "▼"} ${brl(Math.abs(a - b))} (${Math.round(Math.abs(a - b) / b * 100)}%) vs. mês anterior` : "sem mês anterior pra comparar";
  const receivable = companyReceivable(data.tx.filter((t) => monthOf(t.date) === cursor));
  return `<div class="topbar"><div><h1>Análises 📊</h1><div class="hello">Para onde foi o dinheiro</div></div></div>
  <section class="card">${monthPicker()}
    <div class="tx"><span>Entrou</span><strong>${brl(cur.income)}</strong></div>
    <div class="small muted">${delta(cur.income, prev.income)}</div>
    <div class="tx"><span>Saiu</span><strong>${brl(cur.spent)}</strong></div>
    <div class="small ${cur.spent > prev.spent ? "neg" : "pos"}">${delta(cur.spent, prev.spent)}</div>
    <div class="tx"><span>Resultado</span><strong class="${cur.leftover >= 0 ? "pos" : "neg"}">${brl(cur.leftover)}</strong></div>
    <div class="grid" style="margin-top:12px">
      <div class="small muted">Casa<br><strong style="color:var(--text)">${brl(scopes.casa)}</strong></div>
      <div class="small muted">Pessoal<br><strong style="color:var(--text)">${brl(scopes.pessoal)}</strong></div>
    </div>
    ${receivable.count ? `<p class="small muted">A receber da CTS neste mês: ${brl(receivable.total)} (não entra nas contas acima).</p>` : ""}
  </section>
  <section class="card"><div class="card-head"><h2>Gastos por categoria</h2></div>
    ${cats.length ? cats.map(([c, v]) => `<div class="row"><span>${CAT_ICON[c] || "✨"} ${esc(c)}${data.budgets[c] ? ` <span class="small muted">/ ${brl(data.budgets[c])}</span>` : ""}</span><strong>${brl(v)}</strong></div>
      <div class="bar"><i style="width:${Math.round(v / max * 100)}%"></i></div>`).join("")
      : `<p class="muted">Sem gastos neste mês.</p>`}
  </section>
  ${accountRows.length ? `<section class="card"><h2>Gastos por local</h2>
    ${accountRows.map(([id, v]) => `<div class="row"><span>${esc(accountName(id))}</span><strong>${brl(v)}</strong></div>`).join("")}
  </section>` : ""}
  <section class="card"><div class="card-head"><h2>Gastos dos últimos 6 meses</h2></div>
${monthChart()}
  </section>`;
}
function viewSettings() {
  return `<div class="topbar"><div><h1>Ajustes ⚙️</h1><div class="hello">Locais, limites e conta</div></div></div>
  <section class="card"><h2>Locais (contas)</h2>
    ${data.accounts.map((a) => `<div class="tx"><div><strong>${esc(a.name)}</strong><br>
      <span class="tag">${esc(KIND_LABEL[a.kind] || a.kind)}</span><span class="tag">${esc(ownerLabel(a))}</span>
      ${a.bank ? `<span class="tag">${esc(a.bank)}</span>` : ""}
      ${a.active === false ? `<span class="tag empresa">Desativado</span>` : ""}
      <br><span class="small muted">${a.kind === "cartao"
        ? "Fatura em aberto " + brl(cardInvoice([a], data.tx).total) + (a.credit_limit ? " · limite " + brl(a.credit_limit) : "") + (a.due_day ? " · vence dia " + a.due_day : "")
        : "Saldo " + brl(accountBalance(a, data.tx))}</span></div>
      <div class="row wrap" style="justify-content:flex-end">
        <button class="ghost small" data-edit-account="${esc(a.id)}">Editar</button>
        <button class="ghost small" data-toggle-account="${esc(a.id)}">${a.active === false ? "Reativar" : "Desativar"}</button>
        <button class="danger small" data-del-account="${esc(a.id)}">Apagar</button>
      </div></div>`).join("") || `<p class="muted">Nenhum local cadastrado.</p>`}
    <button id="new-account" style="margin-top:12px">+ Novo local</button>
    <p class="small muted">Só dá pra criar local conjunto ou teu (${esc(personName(person))}) — o pessoal do outro é privado.</p>
  </section>
  <section class="card"><h2>Limites</h2>
    <label>Limite mensal de gastos (R$, 0 = sem limite)
      <input id="monthly-limit" type="text" inputmode="decimal" value="${moneyInput(data.monthlyLimit || 0)}"></label>
    <button id="save-monthly">Salvar limite mensal</button>
    <h3 class="section-head">Limite por categoria (R$/mês)</h3>
    ${allCategories().map((c) => `<label>${esc(c)}
      <input type="text" inputmode="decimal" data-budget="${esc(c)}" value="${data.budgets[c] ? moneyInput(data.budgets[c]) : ""}" placeholder="sem limite"></label>`).join("")}
    <button id="save-budgets">Salvar limites por categoria</button>
  </section>
  <section class="card"><h2>Dados</h2>
    <p class="small muted">Tudo sincroniza pelo servidor entre os dois celulares. O backup abaixo exporta só o que tu vês (sem a pessoal do outro).</p>
    <div class="row wrap"><button class="ghost" id="refresh-data">↻ Atualizar agora</button>
    <button class="ghost" id="export">Exportar backup (JSON)</button></div>
  </section>
  <section class="card"><h2>Conta</h2>
    <p class="small muted">Entrando como <strong style="color:var(--text)">${esc(personName(person))}</strong> (só PIN)</p>
    <div class="row wrap"><button class="ghost" id="change-pin">Trocar meu PIN</button>
    <button class="danger" id="logout">Sair</button></div>
  </section>`;
}

/* ---------- modais ---------- */
function modal(html) {
  const root = document.getElementById("modal-root");
  root.innerHTML = `<div class="modal"><div class="sheet">${html}</div></div>`;
  root.querySelector(".modal").addEventListener("click", (e) => { if (e.target.classList.contains("modal") && !busy) closeModal(); });
  return root;
}
function closeModal() { document.getElementById("modal-root").innerHTML = ""; }
function confirmModal(title, text, okLabel, onOk, danger) {
  const root = modal(`<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p>
    <div class="row"><button class="ghost" id="cancel">Cancelar</button>
    <button class="${danger ? "danger" : ""}" id="ok">${esc(okLabel)}</button></div>`);
  root.querySelector("#cancel").onclick = closeModal;
  root.querySelector("#ok").onclick = onOk;
}
function defaultAccount() {
  const list = activeAccounts();
  return list.find((a) => !a.owner_person && a.kind !== "cartao") || list.find((a) => a.kind !== "cartao") || list[0];
}
function txModal(existing) {
  if (existing && existing.is_transfer) return transferEditModal(existing);
  const fallback = defaultAccount();
  if (!existing && !fallback) return toast("Cria um local em Ajustes antes de lançar.", true);
  const t = existing || { type: "gasto", description: "", amount: "", category: "Alimentação",
    account_id: fallback.id, scope: fallback.owner_person ? "pessoal" : "casa",
    date: today(), status: fallback.kind === "cartao" ? "pendente" : "pago", reimbursed: false };
  const accounts = activeAccounts().some((a) => a.id === t.account_id) ? activeAccounts() : [...activeAccounts(), accountById(t.account_id)].filter(Boolean);
  const root = modal(`<h2>${existing ? "Editar" : "Registrar"} lançamento</h2>
    <label>Tipo<select id="f-type">
      <option value="gasto" ${t.type === "gasto" ? "selected" : ""}>Gasto</option>
      <option value="receita" ${t.type === "receita" ? "selected" : ""}>Receita</option></select></label>
    <label>Descrição<input id="f-desc" value="${esc(t.description)}" placeholder="Ex.: mercado, aluguel, salário"></label>
    <label>Valor (R$)<input id="f-amount" type="text" inputmode="decimal" value="${moneyInput(t.amount)}" placeholder="0,00"></label>
    <label>Categoria<select id="f-cat">${allCategories().map((c) =>
      `<option value="${esc(c)}" ${c === t.category ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
    <label>Conta / local<select id="f-account">${accounts.map((a) =>
      `<option value="${esc(a.id)}" ${a.id === t.account_id ? "selected" : ""}>${esc(a.name)} (${esc(KIND_LABEL[a.kind] || a.kind)} · ${esc(ownerLabel(a))})</option>`).join("")}</select></label>
    <label>Escopo<select id="f-scope">
      <option value="casa" ${t.scope === "casa" ? "selected" : ""}>Casa</option>
      <option value="pessoal" ${t.scope === "pessoal" ? "selected" : ""}>Pessoal</option>
      <option value="empresa" ${t.scope === "empresa" ? "selected" : ""}>Empresa CTS (não conta no pessoal)</option></select></label>
    <label class="check" id="f-reimbursed-row" ${t.scope === "empresa" ? "" : "hidden"}>
      <input type="checkbox" id="f-reimbursed" ${t.reimbursed ? "checked" : ""}> Empresa já reembolsou</label>
    <label>Data<input id="f-date" type="date" value="${esc(t.date)}"></label>
    <label>Situação<select id="f-status">
      <option value="pago" ${t.status === "pago" ? "selected" : ""}>Pago</option>
      <option value="pendente" ${t.status !== "pago" ? "selected" : ""}>A pagar</option></select></label>
    <p class="small muted">No cartão, deixa “A pagar” até baixar a fatura — é assim que a fatura em aberto é calculada. Gasto da empresa fica como “a receber da CTS” até reembolsar.</p>
    <div class="row wrap">${existing ? `<button class="danger" id="del">Apagar</button>` : ""}
    <button class="ghost" id="cancel">Cancelar</button><button id="ok">Salvar</button></div>`);
  const scopeSel = root.querySelector("#f-scope");
  scopeSel.onchange = () => { root.querySelector("#f-reimbursed-row").hidden = scopeSel.value !== "empresa"; };
  root.querySelector("#f-account").onchange = (e) => {
    const a = accountById(e.target.value);
    if (a && scopeSel.value !== "empresa") scopeSel.value = a.owner_person ? "pessoal" : "casa";
    if (a && a.kind === "cartao" && !existing) root.querySelector("#f-status").value = "pendente";
  };
  root.querySelector("#cancel").onclick = closeModal;
  if (existing) root.querySelector("#del").onclick = () =>
    confirmModal("Apagar lançamento?", `"${existing.description}" (${brl(existing.amount)}) sai pra todo mundo que vê essa conta.`, "Apagar",
      () => mutate(() => api("/rest/v1/fc_transactions?id=eq." + encodeURIComponent(existing.id), { method: "DELETE" }), "Lançamento apagado."), true);
  root.querySelector("#ok").onclick = () => {
    const amount = parseAmount(root.querySelector("#f-amount").value);
    const description = root.querySelector("#f-desc").value.trim();
    if (!description || !(amount > 0)) return toast("Preenche descrição e um valor maior que zero.", true);
    const scope = scopeSel.value;
    const payload = {
      account_id: root.querySelector("#f-account").value,
      type: root.querySelector("#f-type").value, description, amount: r2(amount),
      category: root.querySelector("#f-cat").value, scope,
      date: root.querySelector("#f-date").value || today(),
      status: root.querySelector("#f-status").value,
      is_transfer: false, transfer_group: null,
      reimbursed: scope === "empresa" && root.querySelector("#f-reimbursed").checked,
    };
    mutate(() => existing
      ? api("/rest/v1/fc_transactions?id=eq." + encodeURIComponent(existing.id), { method: "PATCH", body: payload })
      : api("/rest/v1/fc_transactions", { method: "POST", body: { ...payload, created_by: person } }),
      existing ? "Lançamento atualizado." : "Lançamento registrado.");
  };
}
function transferEditModal(t) {
  const root = modal(`<h2>Transferência</h2>
    <p class="muted">${esc(t.description)} · ${fmtDate(t.date)}</p>
    <label>Valor (R$)<input id="f-amount" type="text" inputmode="decimal" value="${moneyInput(t.amount)}"></label>
    <label>Data<input id="f-date" type="date" value="${esc(t.date)}"></label>
    <p class="small muted">Editar/apagar vale pros dois lados da transferência. Transferência não conta como gasto nem receita.</p>
    <div class="row wrap"><button class="danger" id="del">Apagar transferência</button>
    <button class="ghost" id="cancel">Cancelar</button><button id="ok">Salvar</button></div>`);
  const group = t.transfer_group;
  root.querySelector("#cancel").onclick = closeModal;
  root.querySelector("#del").onclick = () =>
    confirmModal("Apagar transferência?", "Os dois lados (saída e entrada) serão apagados.", "Apagar",
      () => mutate(() => group
        ? api("/rest/v1/fc_transactions?transfer_group=eq." + encodeURIComponent(group), { method: "DELETE" })
        : api("/rest/v1/fc_transactions?id=eq." + encodeURIComponent(t.id), { method: "DELETE" }),
        "Transferência apagada."), true);
  root.querySelector("#ok").onclick = () => {
    const amount = parseAmount(root.querySelector("#f-amount").value);
    if (!(amount > 0)) return toast("Valor precisa ser maior que zero.", true);
    const payload = { amount: r2(amount), date: root.querySelector("#f-date").value || t.date };
    mutate(() => group
      ? api("/rest/v1/fc_transactions?transfer_group=eq." + encodeURIComponent(group), { method: "PATCH", body: payload })
      : api("/rest/v1/fc_transactions?id=eq." + encodeURIComponent(t.id), { method: "PATCH", body: payload }),
      "Transferência atualizada.");
  };
}
function transferModal() {
  const list = activeAccounts();
  if (list.length < 2) return toast("Precisa de pelo menos dois locais ativos pra transferir.", true);
  const opts = list.map((a) => `<option value="${esc(a.id)}">${esc(a.name)} (${esc(KIND_LABEL[a.kind] || a.kind)} · ${esc(ownerLabel(a))})</option>`).join("");
  const root = modal(`<h2>Transferir entre locais</h2>
    <label>De<select id="t-from">${opts}</select></label>
    <label>Para<select id="t-to">${opts}</select></label>
    <label>Valor (R$)<input id="t-amount" type="text" inputmode="decimal" placeholder="0,00"></label>
    <label>Data<input id="t-date" type="date" value="${today()}"></label>
    <p class="small muted">Não conta como gasto nem receita nos resumos. Pra pagar a fatura do cartão, transfere do banco pro cartão e baixa os lançamentos da fatura.</p>
    <div class="row"><button class="ghost" id="cancel">Cancelar</button><button id="ok">Transferir</button></div>`);
  root.querySelector("#t-to").selectedIndex = 1;
  root.querySelector("#cancel").onclick = closeModal;
  root.querySelector("#ok").onclick = () => {
    const from = root.querySelector("#t-from").value, to = root.querySelector("#t-to").value;
    const amount = parseAmount(root.querySelector("#t-amount").value);
    if (from === to || !(amount > 0)) return toast("Escolhe locais diferentes e um valor válido.", true);
    const group = uuid();
    const date = root.querySelector("#t-date").value || today();
    const scope = (!accountById(from).owner_person || !accountById(to).owner_person) ? "casa" : "pessoal";
    const base = { amount: r2(amount), category: "Outros", scope, date, status: "pago",
      is_transfer: true, transfer_group: group, reimbursed: false, created_by: person };
    mutate(() => api("/rest/v1/fc_transactions", { method: "POST", body: [
      { ...base, account_id: from, type: "gasto", description: "Transferência para " + accountName(to) },
      { ...base, account_id: to, type: "receita", description: "Transferência de " + accountName(from) },
    ] }), "Transferência registrada.");
  };
}
function goalModal(existing) {
  const g = existing || { name: "", target: "", deadline: "" };
  const root = modal(`<h2>${existing ? "Editar" : "Nova"} meta</h2>
    <label>Nome<input id="g-name" value="${esc(g.name)}" placeholder="Ex.: reserva de emergência"></label>
    <label>Valor alvo (R$)<input id="g-target" type="text" inputmode="decimal" value="${moneyInput(g.target)}" placeholder="0,00"></label>
    <label>Quer juntar até<input id="g-deadline" type="date" value="${esc(g.deadline || "")}"></label>
    <div class="row"><button class="ghost" id="cancel">Cancelar</button><button id="ok">Salvar</button></div>`);
  root.querySelector("#cancel").onclick = closeModal;
  root.querySelector("#ok").onclick = () => {
    const name = root.querySelector("#g-name").value.trim();
    const target = parseAmount(root.querySelector("#g-target").value);
    if (!name || !(target > 0)) return toast("Preenche nome e valor alvo.", true);
    const payload = { name, target: r2(target), deadline: root.querySelector("#g-deadline").value || null };
    mutate(() => existing
      ? api("/rest/v1/fc_goals?id=eq." + encodeURIComponent(existing.id), { method: "PATCH", body: payload })
      : api("/rest/v1/fc_goals", { method: "POST", body: payload }),
      existing ? "Meta atualizada." : "Meta criada.");
  };
}
function contributionModal(goal) {
  const root = modal(`<h2>Guardar em ${esc(goal.name)}</h2>
    <label>Valor (R$)<input id="a-amount" type="text" inputmode="decimal" placeholder="0,00"></label>
    <label>Data<input id="a-date" type="date" value="${today()}"></label>
    <div class="row"><button class="ghost" id="cancel">Cancelar</button><button id="ok">Confirmar</button></div>`);
  root.querySelector("#cancel").onclick = closeModal;
  root.querySelector("#ok").onclick = () => {
    const amount = parseAmount(root.querySelector("#a-amount").value);
    if (!(amount > 0)) return toast("Valor precisa ser maior que zero.", true);
    mutate(() => api("/rest/v1/fc_goal_contributions", { method: "POST", body: {
      goal_id: goal.id, amount: r2(amount), date: root.querySelector("#a-date").value || today(), created_by: person } }),
      "Guardado na meta.");
  };
}
function accountModal(existing) {
  const a = existing || { name: "", kind: "banco", bank: "", owner_person: null,
    initial_balance: 0, credit_limit: "", due_day: "" };
  const root = modal(`<h2>${existing ? "Editar" : "Novo"} local</h2>
    <label>Nome<input id="a-name" value="${esc(a.name)}" placeholder="Ex.: Nubank, Carteira, Cartão Itaú"></label>
    <label>Tipo<select id="a-kind">
      <option value="maos" ${a.kind === "maos" ? "selected" : ""}>Em mãos (dinheiro vivo)</option>
      <option value="banco" ${a.kind === "banco" ? "selected" : ""}>Banco / conta</option>
      <option value="cartao" ${a.kind === "cartao" ? "selected" : ""}>Cartão de crédito</option></select></label>
    <label>Banco (opcional)<input id="a-bank" value="${esc(a.bank || "")}" placeholder="Ex.: Nubank, Itaú, Sicredi"></label>
    <label>Dono<select id="a-owner">
      <option value="" ${!a.owner_person ? "selected" : ""}>Conjunta (os dois veem)</option>
      <option value="${esc(person)}" ${a.owner_person === person ? "selected" : ""}>Pessoal — ${esc(personName(person))} (só tu vês)</option></select></label>
    <label>Saldo inicial (R$)<input id="a-initial" type="text" inputmode="decimal" value="${moneyInput(a.initial_balance)}"></label>
    <div id="a-card-fields" ${a.kind === "cartao" ? "" : "hidden"}>
      <label>Limite do cartão (R$, vazio = sem limite)<input id="a-credit" type="text" inputmode="decimal" value="${moneyInput(a.credit_limit)}"></label>
      <label>Dia de vencimento da fatura (1–31)<input id="a-due" type="number" min="1" max="31" value="${a.due_day || ""}"></label>
    </div>
    <p class="small muted">Saldo inicial é o ponto de partida antes dos lançamentos do app. No cartão, normalmente 0.</p>
    <div class="row"><button class="ghost" id="cancel">Cancelar</button><button id="ok">Salvar</button></div>`);
  root.querySelector("#a-kind").onchange = (e) => { root.querySelector("#a-card-fields").hidden = e.target.value !== "cartao"; };
  root.querySelector("#cancel").onclick = closeModal;
  root.querySelector("#ok").onclick = () => {
    const name = root.querySelector("#a-name").value.trim();
    const kind = root.querySelector("#a-kind").value;
    const initial = parseAmount(root.querySelector("#a-initial").value || "0");
    const creditRaw = root.querySelector("#a-credit").value.trim();
    const credit = creditRaw ? parseAmount(creditRaw) : null;
    const dueRaw = root.querySelector("#a-due").value.trim();
    const due = dueRaw ? Number(dueRaw) : null;
    if (!name) return toast("Dá um nome pro local.", true);
    if (Number.isNaN(initial)) return toast("Saldo inicial inválido.", true);
    if (kind === "cartao" && credit !== null && !(credit >= 0)) return toast("Limite do cartão inválido.", true);
    if (kind === "cartao" && due !== null && !(due >= 1 && due <= 31)) return toast("Dia de vencimento precisa ser de 1 a 31.", true);
    const payload = {
      name, kind, bank: root.querySelector("#a-bank").value.trim() || null,
      owner_person: root.querySelector("#a-owner").value || null,
      initial_balance: r2(initial),
      credit_limit: kind === "cartao" ? credit : null,
      due_day: kind === "cartao" ? due : null,
    };
    mutate(() => existing
      ? api("/rest/v1/fc_accounts?id=eq." + encodeURIComponent(existing.id), { method: "PATCH", body: payload })
      : api("/rest/v1/fc_accounts", { method: "POST", body: { ...payload, active: true,
          sort: data.accounts.reduce((m, x) => Math.max(m, x.sort || 0), 0) + 1 } }),
      existing ? "Local atualizado." : "Local criado.");
  };
}

/* ---------- ações ---------- */
async function upsertSetting(key, value) {
  const updated = await api("/rest/v1/fc_settings?key=eq." + encodeURIComponent(key),
    { method: "PATCH", body: { value } });
  if (!updated || !updated.length)
    await api("/rest/v1/fc_settings", { method: "POST", body: { key, value } });
}
async function saveBudgets(inputs) {
  for (const input of inputs) {
    const category = input.dataset.budget;
    const value = input.value.trim() ? parseAmount(input.value) : 0;
    if (Number.isNaN(value) || value < 0) throw new Error("Limite inválido em " + category + ".");
    if (r2(value) === r2(data.budgets[category] || 0)) continue;
    if (!value) {
      await api("/rest/v1/fc_budgets?category=eq." + encodeURIComponent(category), { method: "DELETE" });
    } else {
      const updated = await api("/rest/v1/fc_budgets?category=eq." + encodeURIComponent(category),
        { method: "PATCH", body: { monthly_limit: r2(value) } });
      if (!updated || !updated.length)
        await api("/rest/v1/fc_budgets", { method: "POST", body: { category, monthly_limit: r2(value) } });
    }
  }
}
function bind() {
  document.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => { view = b.dataset.view; render(); });
  document.querySelectorAll("[data-month]").forEach((b) => b.onclick = () => { cursor = shiftMonth(cursor, Number(b.dataset.month)); render(); });
  const manualAdd = document.getElementById("manual-add"); if (manualAdd) manualAdd.onclick = () => txModal(null);
  document.querySelectorAll("[data-pay]").forEach((b) => b.onclick = () =>
    mutate(() => api("/rest/v1/fc_transactions?id=eq." + encodeURIComponent(b.dataset.pay),
      { method: "PATCH", body: { status: "pago" } }), "Baixa feita.", { close: false }));
  document.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () =>
    txModal(data.tx.find((x) => x.id === b.dataset.edit)));
  const companyPaid = document.getElementById("company-paid");
  if (companyPaid) companyPaid.onclick = () => {
    const receivable = companyReceivable(data.tx);
    confirmModal("Empresa pagou?",
      `Marcar ${receivable.count} lançamento(s) da CTS, somando ${brl(receivable.total)}, como reembolsados? Eles saem do “a receber da CTS”.`,
      "Sim, empresa pagou",
      () => mutate(() => api("/rest/v1/fc_transactions?id=in.(" + receivable.items.map((t) => t.id).join(",") + ")",
        { method: "PATCH", body: { reimbursed: true } }), "Reembolso da CTS registrado."));
  };
  document.querySelectorAll("[data-faccount]").forEach((b) => b.onclick = () => { filter.account = b.dataset.faccount; render(); });
  document.querySelectorAll("[data-fstatus]").forEach((b) => b.onclick = () => { filter.status = b.dataset.fstatus; render(); });
  document.querySelectorAll("[data-shortcut]").forEach((b) => b.onclick = () => {
    const k = b.dataset.shortcut;
    if (k === "apagar") filter.status = "pendente";
    else if (k === "cartao") { const c = activeAccounts().find((a) => a.kind === "cartao"); if (c) filter.account = c.id; }
    else if (k === "limpar") filter = { account: "todas", status: "todas", scope: "todas", q: "" };
    else filter.scope = k;
    render();
  });
  document.querySelectorAll("[data-fscope]").forEach((b) => b.onclick = () => { filter.scope = b.dataset.fscope; render(); });
  const q = document.getElementById("q");
  if (q) q.oninput = () => { filter.q = q.value; const pos = q.selectionStart; render();
    const nq = document.getElementById("q"); nq.focus(); nq.setSelectionRange(pos, pos); };
  const tr = document.getElementById("transfer"); if (tr) tr.onclick = transferModal;
  const ng = document.getElementById("new-goal"); if (ng) ng.onclick = () => goalModal(null);
  document.querySelectorAll("[data-save-goal]").forEach((b) => b.onclick = () =>
    contributionModal(data.goals.find((x) => x.id === b.dataset.saveGoal)));
  document.querySelectorAll("[data-edit-goal]").forEach((b) => b.onclick = () =>
    goalModal(data.goals.find((x) => x.id === b.dataset.editGoal)));
  document.querySelectorAll("[data-del-goal]").forEach((b) => b.onclick = () => {
    const g = data.goals.find((x) => x.id === b.dataset.delGoal);
    confirmModal("Apagar meta?", `"${g.name}" e o histórico de guardados dela serão apagados.`, "Apagar",
      () => mutate(async () => {
        try {
          await api("/rest/v1/fc_goals?id=eq." + encodeURIComponent(g.id), { method: "DELETE" });
        } catch {
          // sem cascade no banco: apaga as contribuições e tenta a meta de novo
          await api("/rest/v1/fc_goal_contributions?goal_id=eq." + encodeURIComponent(g.id), { method: "DELETE" });
          await api("/rest/v1/fc_goals?id=eq." + encodeURIComponent(g.id), { method: "DELETE" });
        }
      }, "Meta apagada."), true);
  });
  const na = document.getElementById("new-account"); if (na) na.onclick = () => accountModal(null);
  document.querySelectorAll("[data-edit-account]").forEach((b) => b.onclick = () =>
    accountModal(accountById(b.dataset.editAccount)));
  document.querySelectorAll("[data-toggle-account]").forEach((b) => b.onclick = () => {
    const a = accountById(b.dataset.toggleAccount);
    mutate(() => api("/rest/v1/fc_accounts?id=eq." + encodeURIComponent(a.id),
      { method: "PATCH", body: { active: a.active === false } }),
      a.active === false ? "Local reativado." : "Local desativado.", { close: false });
  });
  document.querySelectorAll("[data-del-account]").forEach((b) => b.onclick = () => {
    const a = accountById(b.dataset.delAccount);
    confirmModal("Apagar local?",
      `"${a.name}" será apagado. Se tiver lançamentos, o servidor bloqueia — nesse caso desativa o local.`, "Apagar",
      () => mutate(() => api("/rest/v1/fc_accounts?id=eq." + encodeURIComponent(a.id), { method: "DELETE" }),
        "Local apagado."), true);
  });
  const sm = document.getElementById("save-monthly");
  if (sm) sm.onclick = () => {
    const value = parseAmount(document.getElementById("monthly-limit").value || "0");
    if (Number.isNaN(value) || value < 0) return toast("Limite mensal inválido.", true);
    mutate(() => upsertSetting("monthly_limit", r2(value)), "Limite mensal salvo.", { close: false });
  };
  const sb = document.getElementById("save-budgets");
  if (sb) sb.onclick = () =>
    mutate(() => saveBudgets([...document.querySelectorAll("[data-budget]")]), "Limites salvos.", { close: false });
  const exp = document.getElementById("export");
  if (exp) exp.onclick = () => {
    const payload = { exported_at: new Date().toISOString(), person,
      accounts: data.accounts, transactions: data.tx, goals: data.goals,
      goal_contributions: data.contributions, budgets: data.budgets, monthly_limit: data.monthlyLimit };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
    a.download = "financas-casal-" + today() + ".json"; a.click(); URL.revokeObjectURL(a.href);
    toast("Backup exportado (só o que tu vês).");
  };
  document.querySelectorAll("#refresh-data").forEach((b) => b.onclick = () =>
    mutate(async () => {}, "Dados atualizados.", { close: false }));
  const out = document.getElementById("logout");
  if (out) out.onclick = logout;
  const cp = document.getElementById("change-pin");
  if (cp) cp.onclick = () => {
    const root = modal(`<h2>Trocar meu PIN</h2>
      <label>PIN atual<input id="cp-current" type="password" inputmode="numeric"></label>
      <label>Novo PIN (4 a 6 números)<input id="cp-new" type="password" inputmode="numeric"></label>
      <div class="row wrap"><button id="cp-ok">Trocar PIN</button>
      <button class="ghost" id="cp-cancel">Cancelar</button></div>`);
    root.querySelector("#cp-cancel").onclick = closeModal;
    root.querySelector("#cp-ok").onclick = async () => {
      const current = root.querySelector("#cp-current").value.trim();
      const next = root.querySelector("#cp-new").value.trim();
      if (!/^\d{4,6}$/.test(next)) return toast("Novo PIN precisa ter de 4 a 6 números.", true);
      try {
        const derived = await derivePassword(person, next);
        await api("/rest/v1/rpc/fc_change_pin", { method: "POST",
          body: { p_current_pin: current, p_new_pin: next, p_derived: derived } });
        closeModal(); toast("PIN trocado. Usa o novo na próxima entrada.");
      } catch (e) { toast(e.message, true); }
    };
  };
}

/* ---------- boot ---------- */
async function boot() {
  booting = true; fatalError = ""; render();
  restoreSession();
  if (!session) { await fetchSetupStatus(); booting = false; render(); return; }
  try {
    await ensureFresh();
    await loadProfileAndData();
    if (!person) { clearSession(); await fetchSetupStatus(); }
    booting = false; render();
  } catch (e) {
    booting = false;
    if (e.status === 401) { clearSession(); authError = "Sessão expirada. Entra de novo, por favor."; }
    else fatalError = e.message || "Não deu pra carregar os dados.";
    render();
  }
}
if (typeof module !== "undefined") module.exports = {
  monthTotals, totals: monthTotals, accountBalance, cardInvoice, companyReceivable,
  balancesByKind, categoryTotals, scopeTotals, goalSaved, isCountable,
  parseAmount, shiftMonth, monthOf,
};
if (typeof document !== "undefined") {
  boot();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && person && !busy && Date.now() - lastLoad > 60000)
      loadData().then(render).catch(() => { /* mantém o que está na tela */ });
  });
}
