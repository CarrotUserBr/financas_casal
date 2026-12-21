# Finanças do Casal

App de finanças do Pablo e da Viih: visual escuro com roxo, resumo do mês, gastos, metas e análises — **sincronizado** entre os dois celulares via Supabase.

Publicado em https://carrotuserbr.github.io/financas_casal/

## Como entrar (primeiro acesso)

1. Abrir o link e escolher quem é (**Pablo** ou **Viih**).
2. Digitar o **PIN pessoal** (4 a 6 números; na primeira vez, o PIN digitado fica sendo o teu) e o **código do casal** (mínimo 6 caracteres). O primeiro a entrar define o código; o outro usa o mesmo — combinem entre vocês, não vai no chat com o Muse.
3. Tocar em **Entrar**. Sem e-mail e sem confirmação; a sessão fica salva no aparelho. Trocar o PIN: Ajustes → Trocar meu PIN.

## Contas e onde o dinheiro está

- **Locais** separados: dinheiro **em mãos**, **Pix/banco** (com nome do banco) e **cartão de crédito** (limite e dia de vencimento). Dá pra criar, renomear e ajustar saldo inicial nos Ajustes.
- **Conjunta** (os dois veem e lançam) e **pessoal** de cada um. A pessoal do outro é invisível de verdade: o RLS do Supabase não entrega nem saldo nem lançamentos.
- **Cartão com parte da empresa**: ao lançar no cartão, o escopo pode ser **Casa**, **Pessoal** ou **Empresa (CTS)**. Gasto da empresa **não** conta como gasto pessoal nem entra nos totais/limites — aparece como **"A receber da CTS"** até marcar **"Empresa pagou"** (reembolso). A fatura mostra separado: parte pessoal/casa × parte da empresa.

## Lançamentos pelo Muse (comprovantes/extratos)

O Pablo manda foto de comprovante/print de Pix/extrato no WhatsApp e o Muse lança direto no banco (via conector Supabase, `created_by = 'muse'`), na conta/local e escopo certos, conferindo duplicidade antes. Aparece pros dois na hora. Se não der pra saber a conta, ele pergunta antes.

## Banco de dados

- Tabelas `fc_*` no projeto Supabase existente (Acegua-Security), isoladas das tabelas do sistema de gestão, todas com RLS. Schema em `supabase/schema.sql`; migration `financas_casal_fc_tables` aplicada em 20/12/2026.
- Login estilo protótipo: escolher Pablo/Viih + PIN + código do casal. Contas internas fixas no Supabase Auth (e-mail `.invalid`, já confirmado); a senha da conta é derivada no aparelho de PIN+código (SHA-256) e guardada como bcrypt. PIN e código ficam só como hash (`fc_setup_pin`/`fc_change_pin`). Migrations `financas_casal_pin_login`, `financas_casal_pin_search_path` e `financas_casal_grants` aplicadas em 20/12/2026.
- O front usa a publishable key pública + RLS. Nunca expor service role key.

## Rodar / testes

HTML/CSS/JS puro, sem build. GitHub Pages a partir da branch `main`, raiz.

```sh
node --check assets/app.js
node tests/logic.test.js
```
