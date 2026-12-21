"use strict";
const assert = require("node:assert");
// app.js só toca DOM/rede no navegador; aqui testamos a lógica pura exportada.
const {
  monthTotals, accountBalance, cardInvoice, companyReceivable, balancesByKind,
  categoryTotals, scopeTotals, goalSaved, isCountable, parseAmount, shiftMonth, monthOf,
} = require("../assets/app.js");

const accounts = [
  { id: "maos-p", name: "Em mãos Pablo", owner_person: "pablo", kind: "maos", initial_balance: 100, active: true },
  { id: "banco-c", name: "Banco conjunta", owner_person: null, kind: "banco", initial_balance: 1000, active: true },
  { id: "cartao-p", name: "Cartão Pablo", owner_person: "pablo", kind: "cartao", initial_balance: 0, credit_limit: 5000, active: true },
  { id: "velha", name: "Conta antiga", owner_person: null, kind: "banco", initial_balance: 999, active: false },
];
const tx = (over) => ({
  account_id: "banco-c", type: "gasto", scope: "casa", description: "x", amount: 0,
  category: "Outros", date: "2026-12-10", status: "pago", is_transfer: false, reimbursed: false, ...over,
});
const list = [
  tx({ type: "receita", amount: 4500, category: "Trabalho", date: "2026-12-05" }),
  tx({ amount: 950, category: "Moradia", date: "2026-12-05" }),                                  // casa pago
  tx({ amount: 200, category: "Alimentação", status: "pendente", date: "2026-12-20" }),           // casa a pagar
  tx({ account_id: "cartao-p", scope: "pessoal", amount: 300, category: "Compras", status: "pendente" }), // fatura pessoal
  tx({ account_id: "cartao-p", scope: "empresa", amount: 800, category: "Trabalho", status: "pendente" }), // CTS a receber
  tx({ account_id: "cartao-p", scope: "empresa", amount: 150, category: "Trabalho", status: "pendente", reimbursed: true }), // CTS já reembolsou
  tx({ scope: "empresa", amount: 500, category: "Trabalho", date: "2026-12-08" }),                // empresa pago fora do cartão, a receber
  tx({ amount: 400, is_transfer: true, transfer_group: "g1", date: "2026-12-09" }),                // transferência saída
  tx({ account_id: "maos-p", type: "receita", scope: "pessoal", amount: 400, is_transfer: true, transfer_group: "g1", date: "2026-12-09" }),
  tx({ amount: 777, date: "2026-11-10" }),                                                         // outro mês
];

// Totais do mês: empresa e transferência fora; receita entra; pago x a pagar separados.
assert.deepStrictEqual(monthTotals(list, "2026-12"),
  { income: 4500, paid: 950, pending: 500, spent: 1450, leftover: 3050 });
assert.strictEqual(isCountable(tx({ scope: "empresa" })), false);
assert.strictEqual(isCountable(tx({ is_transfer: true })), false);
assert.strictEqual(isCountable(tx({ scope: "pessoal" })), true);

// A receber da empresa: só gasto empresa não reembolsado (cartão ou não).
const receivable = companyReceivable(list);
assert.strictEqual(receivable.total, 1300); // 800 + 500; os 150 reembolsados ficam fora
assert.strictEqual(receivable.count, 2);

// Fatura do cartão: pendentes no cartão, pessoal x empresa (reembolsado continua na fatura).
assert.deepStrictEqual(cardInvoice(accounts, list), { personal: 300, company: 950, total: 1250 });

// Cartão desativado ainda mostra a fatura dele quando consultado sozinho (Ajustes).
assert.strictEqual(cardInvoice([{ id: "x", kind: "cartao", active: false }],
  [tx({ account_id: "x", amount: 10, status: "pendente" })]).total, 10);

// Saldo por conta: inicial + pagos (inclui empresa/transferência, exclui pendente).
assert.strictEqual(accountBalance(accounts[1], list), 1000 + 4500 - 950 - 500 - 400 - 777);
assert.strictEqual(accountBalance(accounts[0], list), 100 + 400); // transferência recebida
assert.strictEqual(accountBalance(accounts[2], list), 0);         // fatura ainda pendente

// Saldo por local: mãos + banco = disponível; cartão = fatura; inativa fora.
assert.deepStrictEqual(balancesByKind(accounts, list),
  { maos: 500, banco: 2873, disponivel: 3373, cartao: 1250 });

// Categorias/escopos sem empresa nem transferência.
assert.deepStrictEqual(categoryTotals(list, "2026-12"),
  [["Moradia", 950], ["Compras", 300], ["Alimentação", 200]]);
assert.deepStrictEqual(scopeTotals(list, "2026-12"), { casa: 1150, pessoal: 300 });

// Metas.
assert.strictEqual(goalSaved(
  [{ goal_id: "g1", amount: 600 }, { goal_id: "g1", amount: "150.50" }, { goal_id: "g2", amount: 10 }], "g1"), 750.5);

// Utilidades.
assert.strictEqual(monthOf("2026-12-20"), "2026-12");
assert.strictEqual(shiftMonth("2026-12", 1), "2027-01");
assert.strictEqual(shiftMonth("2026-01", -1), "2025-12");
assert.strictEqual(shiftMonth("2026-12", -5), "2026-07");
assert.strictEqual(parseAmount("1.234,56"), 1234.56);
assert.strictEqual(parseAmount("1234.56"), 1234.56);
assert.strictEqual(parseAmount("R$ 162,00"), 162);
assert.ok(Number.isNaN(parseAmount("")));

console.log("logic.test.js: ok");
