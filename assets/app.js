"use strict";
/* Finanças do Casal — 2 usuários (Pablo e Viih), 3 contas.
   Persistência local (localStorage). Caminho Supabase: ver README + supabase/schema.sql */
const KEY = "financas-casal-v1";
const PEOPLE = [{ id: "pablo", name: "Pablo" }, { id: "viih", name: "Viih" }];
const ACCOUNTS = [
  { id: "conjunta", name: "Conta conjunta", owner: null },
  { id: "pablo", name: "Pessoal do Pablo", owner: "pablo" },
  { id: "viih", name: "Pessoal da Viih", owner: "viih" },
];
const CATEGORIES = ["Moradia", "Alimentação", "Transporte", "Saúde", "Lazer", "Assinaturas", "Compras", "Trabalho", "Outros"];
const brl = (v) => (v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const today = () => new Date().toISOString().slice(0, 10);
const monthOf = (d) => (d || "").slice(0, 7);
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function emptyState() {
  return { pins: {}, initial: { conjunta: 0, pablo: 0, viih: 0 }, tx: [], goals: [], budgets: {}, monthlyLimit: 0 };
}
let state = load();
let session = null; // person id
let view = "inicio";
let cursor = monthOf(today());
let filter = { account: "todas", status: "todas", q: "" };

function load() {
  try { return Object.assign(emptyState(), JSON.parse(localStorage.getItem(KEY)) || {}); }
  catch { return emptyState(); }
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* sem storage */ } }
async function hashPin(pin, person) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(person + ":" + pin));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const visibleAccounts = () => ACCOUNTS.filter((a) => !a.owner || a.owner === session);
const canSee = (accountId) => visibleAccounts().some((a) => a.id === accountId);
const myTx = () => state.tx.filter((t) => canSee(t.account));
function balance(accountId) {
  return (state.initial[accountId] || 0) + state.tx
    .filter((t) => t.account === accountId && t.status === "pago")
    .reduce((s, t) => s + (t.type === "receita" ? t.amount : -t.amount), 0);
}
function monthTx(m) { return myTx().filter((t) => monthOf(t.date) === m && t.type !== "transferencia"); }
function totals(m) {
  const list = monthTx(m);
  const sum = (f) => list.filter(f).reduce((s, t) => s + t.amount, 0);
  const income = sum((t) => t.type === "receita");
  const paid = sum((t) => t.type === "gasto" && t.status === "pago");
  const pending = sum((t) => t.type === "gasto" && t.status !== "pago");
  return { income, paid, pending, spent: paid + pending, leftover: income - paid - pending };
}
function shiftMonth(m, n) {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 1 + n, 1);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
}
const monthName = (m) => new Date(m + "-15T12:00:00").toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const personName = (id) => PEOPLE.find((p) => p.id === id).name;
const accountName = (id) => ACCOUNTS.find((a) => a.id === id).name;

function alerts() {
  const out = [];
  const t = totals(monthOf(today()));
  for (const [cat, limit] of Object.entries(state.budgets)) {
    if (!limit) continue;
    const spent = monthTx(monthOf(today())).filter((x) => x.type === "gasto" && x.category === cat)
      .reduce((s, x) => s + x.amount, 0);
    if (spent >= limit * 0.8) out.push(`${cat} perto do limite: ${brl(spent)} de ${brl(limit)} neste mês.`);
  }
  const due = myTx().filter((x) => x.type === "gasto" && x.status !== "pago" && x.date <= today());
  if (due.length) out.push(`${due.length} conta(s) vencida(s) ou vencendo hoje, somando ${brl(due.reduce((s, x) => s + x.amount, 0))}.`);
  if (state.monthlyLimit && t.spent >= state.monthlyLimit * 0.85)
    out.push(`Gastos do mês em ${Math.round((t.spent / state.monthlyLimit) * 100)}% do limite de ${brl(state.monthlyLimit)}.`);
  return out;
}

function render() {
  const app = document.getElementById("app");
  if (!session) return renderLogin(app);
  const views = { inicio: viewHome, gastos: viewTx, metas: viewGoals, analises: viewAnalysis, ajustes: viewSettings };
  app.innerHTML = views[view]() + nav();
  bind();
}
function nav() {
  const item = (id, label) => `<button data-view="${id}" class="${view === id ? "on" : ""}">${label}</button>`;
  return `<button class="fab" id="fab" aria-label="Registrar">+</button>
  <nav>${item("inicio", "Início")}${item("gastos", "Gastos")}${item("metas", "Metas")}${item("analises", "Análises")}${item("ajustes", "Ajustes")}</nav>`;
}
function monthPicker() {
  return `<div class="row"><button class="ghost" data-month="-1">‹</button>
  <strong style="text-transform:capitalize">${monthName(cursor)}</strong>
  <button class="ghost" data-month="1">›</button></div>`;
}
function viewHome() {
  const t = totals(cursor);
  const totalBalance = visibleAccounts().reduce((s, a) => s + balance(a.id), 0);
  const limit = state.monthlyLimit;
  const pct = limit ? Math.min(100, Math.round((t.spent / limit) * 100)) : 0;
  const upcoming = myTx().filter((x) => x.type === "gasto" && x.status !== "pago")
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5);
  return `
  <div class="row"><div><div class="muted small">Olá,</div><h1>${esc(personName(session))}</h1></div>
  <div class="avatar">${esc(personName(session)[0])}</div></div>
  ${alerts().map((a) => `<div class="card alert">${esc(a)}</div>`).join("")}
  <section class="card hero">${monthPicker()}
    <div class="muted small" style="margin-top:14px">Saldo das contas que tu vê</div>
    <div class="big">${brl(totalBalance)}</div>
    <div class="grid" style="margin-top:12px">
      ${visibleAccounts().map((a) => `<div><div class="small muted">${esc(a.name)}</div><strong>${brl(balance(a.id))}</strong></div>`).join("")}
      <div><div class="small muted">Pessoal do outro</div><strong>Privada</strong></div>
    </div>
  </section>
  <section class="card"><h2>Resumo do mês</h2>
    <div class="row"><span>Gastos do mês</span><strong>${brl(t.spent)}</strong></div>
    ${limit ? `<div class="bar"><i style="width:${pct}%"></i></div>
    <div class="small muted">${pct}% do limite · ainda pode gastar ${brl(Math.max(0, limit - t.spent))}</div>` : ""}
    <div class="grid" style="margin-top:14px">
      <div>✓ Já pago<br><strong>${brl(t.paid)}</strong></div>
      <div>◷ A pagar<br><strong>${brl(t.pending)}</strong></div>
      <div>↓ Entrou no mês<br><strong>${brl(t.income)}</strong></div>
      <div>♡ Sobrou<br><strong class="${t.leftover >= 0 ? "pos" : "neg"}">${brl(t.leftover)}</strong></div>
    </div>
  </section>
  <section class="card"><h2>Contas a pagar</h2>
    ${upcoming.length ? upcoming.map(txRow).join("") : `<p class="muted">Nada pendente. 🎉</p>`}
  </section>`;
}
function txRow(t) {
  const sign = t.type === "receita" ? "+" : "−";
  return `<div class="tx"><div><strong>${esc(t.description)}</strong><br>
    <span class="tag">${esc(t.category || "Outros")}</span><span class="tag">${esc(accountName(t.account))}</span>
    <span class="small muted">${t.date.split("-").reverse().join("/")}</span>
    <span class="tag">${t.status === "pago" ? "Pago" : "A pagar"}</span></div>
    <div style="text-align:right"><strong class="${t.type === "receita" ? "pos" : ""}">${sign} ${brl(t.amount)}</strong><br>
    ${t.status !== "pago" ? `<button class="ghost small" data-pay="${t.id}">Baixar</button>` : ""}
    <button class="ghost small" data-edit="${t.id}">Editar</button></div></div>`;
}
function viewTx() {
  let list = monthTx(cursor).sort((a, b) => b.date.localeCompare(a.date));
  if (filter.account !== "todas") list = list.filter((t) => t.account === filter.account);
  if (filter.status !== "todas") list = list.filter((t) => t.status === filter.status);
  if (filter.q) list = list.filter((t) => (t.description + t.category).toLowerCase().includes(filter.q.toLowerCase()));
  const t = totals(cursor);
  return `<h1>Gastos</h1><p class="muted">Entradas e saídas do mês.</p>
  <section class="card hero">${monthPicker()}
    <div class="row" style="margin-top:12px"><span>Total que saiu</span><strong class="big" style="font-size:26px">${brl(t.spent)}</strong></div>
    <div class="grid3" style="margin-top:10px">
      <div class="small">Já pago<br><strong>${brl(t.paid)}</strong></div>
      <div class="small">A pagar<br><strong>${brl(t.pending)}</strong></div>
      <div class="small">Entrou<br><strong>${brl(t.income)}</strong></div>
    </div></section>
  <input id="q" type="search" placeholder="Buscar gasto…" value="${esc(filter.q)}">
  <div class="pills">
    ${["todas", ...visibleAccounts().map((a) => a.id)].map((id) =>
      `<button class="pill ${filter.account === id ? "on" : ""}" data-faccount="${id}">${id === "todas" ? "Todas as contas" : esc(accountName(id))}</button>`).join("")}
    ${[["todas", "Todas"], ["pendente", "A pagar"], ["pago", "Pagas"]].map(([id, label]) =>
      `<button class="pill ${filter.status === id ? "on" : ""}" data-fstatus="${id}">${label}</button>`).join("")}
  </div>
  <section class="card">${list.length ? list.map(txRow).join("") : `<p class="muted">Nenhum lançamento neste mês.</p>`}</section>
  <button class="ghost" id="transfer">Transferir entre contas</button>`;
}
function viewGoals() {
  const saved = state.goals.reduce((s, g) => s + g.saved, 0);
  const target = state.goals.reduce((s, g) => s + g.target, 0);
  return `<div class="row"><h1>Metas e desejos</h1><button id="new-goal">+ Nova meta</button></div>
  <p class="muted">Um pouco todo mês, até chegar lá.</p>
  <section class="card"><div class="grid3">
    <div class="small muted">JÁ GUARDADO<br><strong style="color:var(--text)">${brl(saved)}</strong></div>
    <div class="small muted">FALTA JUNTAR<br><strong style="color:var(--text)">${brl(Math.max(0, target - saved))}</strong></div>
    <div class="small muted">METAS<br><strong style="color:var(--text)">${state.goals.length}</strong></div>
  </div></section>
  ${state.goals.map((g) => {
    const pct = g.target ? Math.min(100, Math.round((g.saved / g.target) * 100)) : 0;
    return `<section class="card"><div class="row"><h2>${esc(g.name)}</h2><span class="tag">${pct}%</span></div>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <div class="small muted">Guardado ${brl(g.saved)} de ${brl(g.target)}${g.deadline ? " · até " + g.deadline.split("-").reverse().join("/") : ""}</div>
    ${(g.history || []).slice(-3).reverse().map((h) => `<div class="row small"><span>${h.date.split("-").reverse().join("/")}</span><span class="pos">+${brl(h.amount)}</span></div>`).join("")}
    <div class="row wrap" style="margin-top:12px">
      <button data-save-goal="${g.id}">Guardar</button>
      <button class="ghost" data-edit-goal="${g.id}">Editar</button>
      <button class="danger" data-del-goal="${g.id}">Apagar</button></div></section>`;
  }).join("") || `<section class="card"><p class="muted">Nenhuma meta ainda. Cria a primeira: reserva de emergência, viagem…</p></section>`}`;
}
function viewAnalysis() {
  const cur = totals(cursor), prev = totals(shiftMonth(cursor, -1));
  const byCat = {};
  monthTx(cursor).filter((t) => t.type === "gasto").forEach((t) => { byCat[t.category] = (byCat[t.category] || 0) + t.amount; });
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const max = cats.length ? cats[0][1] : 1;
  const months = [5, 4, 3, 2, 1, 0].map((n) => shiftMonth(cursor, -n));
  const maxMonth = Math.max(1, ...months.map((m) => totals(m).spent));
  const delta = (a, b) => b ? `${a >= b ? "▲" : "▼"} ${brl(Math.abs(a - b))} (${Math.round(Math.abs(a - b) / b * 100)}%) vs. mês anterior` : "sem mês anterior pra comparar";
  return `<h1>Análises</h1><p class="muted">Para onde foi o dinheiro. E onde economizar.</p>
  <section class="card">${monthPicker()}
    <div class="tx"><span>Entrou</span><strong>${brl(cur.income)}</strong></div>
    <div class="small muted">${delta(cur.income, prev.income)}</div>
    <div class="tx"><span>Saiu</span><strong>${brl(cur.spent)}</strong></div>
    <div class="small ${cur.spent > prev.spent ? "neg" : "pos"}">${delta(cur.spent, prev.spent)}</div>
    <div class="tx"><span>Resultado</span><strong class="${cur.leftover >= 0 ? "pos" : "neg"}">${brl(cur.leftover)}</strong></div>
  </section>
  <section class="card"><h2>Gastos por categoria</h2>
    ${cats.length ? cats.map(([c, v]) => `<div class="row"><span>${esc(c)}</span><strong>${brl(v)}</strong></div>
      <div class="bar"><i style="width:${Math.round(v / max * 100)}%"></i></div>`).join("")
      : `<p class="muted">Sem gastos neste mês.</p>`}
  </section>
  <section class="card"><h2>Últimos 6 meses</h2>
    ${months.map((m) => `<div class="row small"><span style="text-transform:capitalize">${monthName(m)}</span><span>${brl(totals(m).spent)}</span></div>
      <div class="bar"><i style="width:${Math.round(totals(m).spent / maxMonth * 100)}%"></i></div>`).join("")}
  </section>`;
}
function viewSettings() {
  return `<h1>Ajustes</h1>
  <section class="card"><h2>Contas</h2>
    ${visibleAccounts().map((a) => `<label>Saldo inicial — ${esc(a.name)} (R$)
      <input type="number" step="0.01" data-initial="${a.id}" value="${state.initial[a.id] || 0}"></label>`).join("")}
    <label>Limite mensal de gastos (R$, 0 = sem limite)
      <input type="number" step="0.01" id="monthly-limit" value="${state.monthlyLimit || 0}"></label>
    <button id="save-settings">Salvar ajustes</button>
  </section>
  <section class="card"><h2>Limite por categoria</h2>
    ${CATEGORIES.map((c) => `<label>${c} (R$/mês)
      <input type="number" step="0.01" data-budget="${c}" value="${state.budgets[c] || ""}" placeholder="sem limite"></label>`).join("")}
    <button id="save-budgets">Salvar limites</button>
  </section>
  <section class="card"><h2>Dados</h2>
    <div class="row wrap"><button class="ghost" id="demo">Ver com dados de exemplo</button>
    <button class="ghost" id="export">Exportar backup (JSON)</button>
    <button class="ghost" id="import-btn">Importar backup</button>
    <input type="file" id="import" accept="application/json" hidden></div>
    <p class="small muted">Nesta versão os dados ficam neste aparelho/navegador. Pra sincronizar entre os dois celulares, ver o caminho Supabase no README do repositório.</p>
  </section>
  <button class="danger" id="logout">Sair (${esc(personName(session))})</button>`;
}
function renderLogin(app) {
  app.innerHTML = `<h1>Finanças do Casal</h1>
  <p class="muted">Conta conjunta + pessoal de cada um. Quem está entrando?</p>
  ${PEOPLE.map((p) => `<section class="card"><div class="row">
    <div class="row"><div class="avatar">${p.name[0]}</div><strong>${p.name}</strong></div>
    <button data-login="${p.id}">${state.pins[p.id] ? "Entrar" : "Criar PIN"}</button></div></section>`).join("")}`;
  app.querySelectorAll("[data-login]").forEach((b) => b.onclick = () => pinModal(b.dataset.login));
}
function modal(html) {
  const root = document.getElementById("modal-root");
  root.innerHTML = `<div class="modal"><div class="sheet">${html}</div></div>`;
  root.querySelector(".modal").addEventListener("click", (e) => { if (e.target.classList.contains("modal")) closeModal(); });
  return root;
}
function closeModal() { document.getElementById("modal-root").innerHTML = ""; }
function pinModal(person) {
  const creating = !state.pins[person];
  const root = modal(`<h2>${creating ? "Criar PIN" : "Entrar"} — ${personName(person)}</h2>
    <label>PIN de 4 a 6 dígitos<input id="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="6"></label>
    ${creating ? `<label>Repete o PIN<input id="pin2" type="password" inputmode="numeric" maxlength="6"></label>` : ""}
    <p class="small neg" id="pin-err"></p>
    <div class="row"><button class="ghost" id="cancel">Cancelar</button><button id="ok">${creating ? "Criar e entrar" : "Entrar"}</button></div>`);
  root.querySelector("#cancel").onclick = closeModal;
  root.querySelector("#ok").onclick = async () => {
    const pin = root.querySelector("#pin").value.trim();
    const err = root.querySelector("#pin-err");
    if (!/^\d{4,6}$/.test(pin)) return err.textContent = "PIN precisa ter de 4 a 6 dígitos.";
    if (creating && pin !== root.querySelector("#pin2").value.trim()) return err.textContent = "Os PINs não conferem.";
    const hashed = await hashPin(pin, person);
    if (creating) { state.pins[person] = hashed; save(); }
    else if (state.pins[person] !== hashed) return err.textContent = "PIN incorreto.";
    session = person; closeModal(); render();
  };
}
function txModal(existing) {
  const t = existing || { type: "gasto", description: "", amount: "", category: "Alimentação", account: "conjunta", date: today(), status: "pago" };
  const root = modal(`<h2>${existing ? "Editar" : "Registrar"} lançamento</h2>
    <label>Tipo<select id="f-type">
      <option value="gasto" ${t.type === "gasto" ? "selected" : ""}>Gasto</option>
      <option value="receita" ${t.type === "receita" ? "selected" : ""}>Receita</option></select></label>
    <label>Descrição<input id="f-desc" value="${esc(t.description)}" placeholder="Ex.: mercado, aluguel, salário"></label>
    <label>Valor (R$)<input id="f-amount" type="number" step="0.01" min="0" value="${t.amount}"></label>
    <label>Categoria<select id="f-cat">${CATEGORIES.map((c) => `<option ${c === t.category ? "selected" : ""}>${c}</option>`).join("")}</select></label>
    <label>Conta<select id="f-account">${visibleAccounts().map((a) =>
      `<option value="${a.id}" ${a.id === t.account ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
    <label>Data<input id="f-date" type="date" value="${t.date}"></label>
    <label>Situação<select id="f-status">
      <option value="pago" ${t.status === "pago" ? "selected" : ""}>Pago</option>
      <option value="pendente" ${t.status !== "pago" ? "selected" : ""}>A pagar</option></select></label>
    <div class="row wrap">${existing ? `<button class="danger" id="del">Apagar</button>` : ""}
    <button class="ghost" id="cancel">Cancelar</button><button id="ok">Salvar</button></div>`);
  root.querySelector("#cancel").onclick = closeModal;
  if (existing) root.querySelector("#del").onclick = () => {
    state.tx = state.tx.filter((x) => x.id !== existing.id); save(); closeModal(); render();
  };
  root.querySelector("#ok").onclick = () => {
    const amount = parseFloat(root.querySelector("#f-amount").value);
    const description = root.querySelector("#f-desc").value.trim();
    if (!description || !(amount > 0)) return alert("Preenche descrição e um valor maior que zero.");
    const data = {
      id: existing ? existing.id : uid(), type: root.querySelector("#f-type").value, description,
      amount, category: root.querySelector("#f-cat").value, account: root.querySelector("#f-account").value,
      date: root.querySelector("#f-date").value || today(), status: root.querySelector("#f-status").value,
      createdBy: existing ? existing.createdBy : session,
    };
    if (existing) state.tx = state.tx.map((x) => x.id === existing.id ? data : x);
    else state.tx.push(data);
    save(); closeModal(); render();
  };
}
function goalModal(existing) {
  const g = existing || { name: "", target: "", deadline: "" };
  const root = modal(`<h2>${existing ? "Editar" : "Nova"} meta</h2>
    <label>Nome<input id="g-name" value="${esc(g.name)}" placeholder="Ex.: reserva de emergência"></label>
    <label>Valor alvo (R$)<input id="g-target" type="number" step="0.01" min="0" value="${g.target}"></label>
    <label>Quer juntar até<input id="g-deadline" type="date" value="${g.deadline || ""}"></label>
    <div class="row"><button class="ghost" id="cancel">Cancelar</button><button id="ok">Salvar</button></div>`);
  root.querySelector("#cancel").onclick = closeModal;
  root.querySelector("#ok").onclick = () => {
    const name = root.querySelector("#g-name").value.trim();
    const target = parseFloat(root.querySelector("#g-target").value);
    if (!name || !(target > 0)) return alert("Preenche nome e valor alvo.");
    const data = { id: existing ? existing.id : uid(), name, target,
      deadline: root.querySelector("#g-deadline").value, saved: existing ? existing.saved : 0,
      history: existing ? existing.history : [] };
    if (existing) state.goals = state.goals.map((x) => x.id === existing.id ? data : x);
    else state.goals.push(data);
    save(); closeModal(); render();
  };
}
function amountModal(title, onOk) {
  const root = modal(`<h2>${esc(title)}</h2>
    <label>Valor (R$)<input id="a-amount" type="number" step="0.01" min="0"></label>
    <div class="row"><button class="ghost" id="cancel">Cancelar</button><button id="ok">Confirmar</button></div>`);
  root.querySelector("#cancel").onclick = closeModal;
  root.querySelector("#ok").onclick = () => {
    const v = parseFloat(root.querySelector("#a-amount").value);
    if (!(v > 0)) return alert("Valor precisa ser maior que zero.");
    onOk(v); save(); closeModal(); render();
  };
}
function transferModal() {
  const opts = visibleAccounts().map((a) => `<option value="${a.id}">${esc(a.name)}</option>`).join("");
  const root = modal(`<h2>Transferir entre contas</h2>
    <label>De<select id="t-from">${opts}</select></label>
    <label>Para<select id="t-to">${opts}</select></label>
    <label>Valor (R$)<input id="t-amount" type="number" step="0.01" min="0"></label>
    <p class="small muted">Não conta como gasto nem receita nos resumos.</p>
    <div class="row"><button class="ghost" id="cancel">Cancelar</button><button id="ok">Transferir</button></div>`);
  root.querySelector("#cancel").onclick = closeModal;
  root.querySelector("#ok").onclick = () => {
    const from = root.querySelector("#t-from").value, to = root.querySelector("#t-to").value;
    const amount = parseFloat(root.querySelector("#t-amount").value);
    if (from === to || !(amount > 0)) return alert("Escolhe contas diferentes e um valor válido.");
    state.tx.push(
      { id: uid(), type: "gasto", description: "Transferência para " + accountName(to), amount, category: "Outros", account: from, date: today(), status: "pago", transfer: true, createdBy: session },
      { id: uid(), type: "receita", description: "Transferência de " + accountName(from), amount, category: "Outros", account: to, date: today(), status: "pago", transfer: true, createdBy: session });
    save(); closeModal(); render();
  };
}
function loadDemo() {
  const m = monthOf(today());
  const demo = [
    ["receita", "Salário", 4500, "Trabalho", "conjunta", m + "-05", "pago"],
    ["gasto", "Aluguel", 950, "Moradia", "conjunta", m + "-05", "pago"],
    ["gasto", "Mercado", 640, "Alimentação", "conjunta", m + "-12", "pago"],
    ["gasto", "Assinaturas", 150, "Assinaturas", "conjunta", m + "-20", "pendente"],
    ["gasto", "Combustível", 162, "Transporte", session, m + "-18", "pago"],
  ].map(([type, description, amount, category, account, date, status]) =>
    ({ id: uid(), type, description, amount, category, account, date, status, demo: true, createdBy: session }));
  state.tx = state.tx.filter((t) => !t.demo).concat(demo);
  if (!state.goals.some((g) => g.demo))
    state.goals.push({ id: uid(), name: "Reserva de emergência (exemplo)", target: 6000, saved: 2400, deadline: "", demo: true, history: [{ date: today(), amount: 600 }] });
  save(); view = "inicio"; render();
}
function bind() {
  document.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => { view = b.dataset.view; render(); });
  document.querySelectorAll("[data-month]").forEach((b) => b.onclick = () => { cursor = shiftMonth(cursor, Number(b.dataset.month)); render(); });
  const fab = document.getElementById("fab"); if (fab) fab.onclick = () => txModal(null);
  document.querySelectorAll("[data-pay]").forEach((b) => b.onclick = () => {
    const t = state.tx.find((x) => x.id === b.dataset.pay); if (t) { t.status = "pago"; save(); render(); }
  });
  document.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () =>
    txModal(state.tx.find((x) => x.id === b.dataset.edit)));
  document.querySelectorAll("[data-faccount]").forEach((b) => b.onclick = () => { filter.account = b.dataset.faccount; render(); });
  document.querySelectorAll("[data-fstatus]").forEach((b) => b.onclick = () => { filter.status = b.dataset.fstatus; render(); });
  const q = document.getElementById("q");
  if (q) q.oninput = () => { filter.q = q.value; const pos = q.selectionStart; render();
    const nq = document.getElementById("q"); nq.focus(); nq.setSelectionRange(pos, pos); };
  const tr = document.getElementById("transfer"); if (tr) tr.onclick = transferModal;
  const ng = document.getElementById("new-goal"); if (ng) ng.onclick = () => goalModal(null);
  document.querySelectorAll("[data-save-goal]").forEach((b) => b.onclick = () => {
    const g = state.goals.find((x) => x.id === b.dataset.saveGoal);
    amountModal("Guardar em " + g.name, (v) => { g.saved += v; (g.history = g.history || []).push({ date: today(), amount: v }); });
  });
  document.querySelectorAll("[data-edit-goal]").forEach((b) => b.onclick = () =>
    goalModal(state.goals.find((x) => x.id === b.dataset.editGoal)));
  document.querySelectorAll("[data-del-goal]").forEach((b) => b.onclick = () => {
    if (confirm("Apagar esta meta?")) { state.goals = state.goals.filter((x) => x.id !== b.dataset.delGoal); save(); render(); }
  });
  const ss = document.getElementById("save-settings");
  if (ss) ss.onclick = () => {
    document.querySelectorAll("[data-initial]").forEach((i) => state.initial[i.dataset.initial] = parseFloat(i.value) || 0);
    state.monthlyLimit = parseFloat(document.getElementById("monthly-limit").value) || 0;
    save(); render();
  };
  const sb = document.getElementById("save-budgets");
  if (sb) sb.onclick = () => {
    document.querySelectorAll("[data-budget]").forEach((i) => state.budgets[i.dataset.budget] = parseFloat(i.value) || 0);
    save(); render();
  };
  const demo = document.getElementById("demo"); if (demo) demo.onclick = loadDemo;
  const exp = document.getElementById("export");
  if (exp) exp.onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }));
    a.download = "financas-casal-backup.json"; a.click(); URL.revokeObjectURL(a.href);
  };
  const impBtn = document.getElementById("import-btn"), imp = document.getElementById("import");
  if (impBtn) impBtn.onclick = () => imp.click();
  if (imp) imp.onchange = async () => {
    try {
      const data = JSON.parse(await imp.files[0].text());
      if (!data || !Array.isArray(data.tx)) throw new Error("formato");
      state = Object.assign(emptyState(), data); save(); render();
    } catch { alert("Arquivo de backup inválido."); }
  };
  const out = document.getElementById("logout");
  if (out) out.onclick = () => { session = null; view = "inicio"; render(); };
}
/* Transferências não entram nos totais do mês */
const _monthTx = monthTx;
monthTx = function (m) { return _monthTx(m).filter((t) => !t.transfer); };

if (typeof module !== "undefined") module.exports = { totals, shiftMonth, monthOf, emptyState };
if (typeof document !== "undefined") render();
