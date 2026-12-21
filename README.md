# Finanças do Casal

App de finanças do Pablo e da Viih: visual escuro com roxo, resumo do mês, gastos, metas e análises — **sincronizado** entre os dois celulares via Supabase.

Publicado em https://carrotuserbr.github.io/financas_casal/

## Como entrar (primeiro acesso)

1. Abrir o link e escolher quem é (**Pablo** ou **Viih**).
2. Digitar o **PIN pessoal** (4 a 6 números; na primeira vez, o PIN digitado fica sendo o teu). Só isso — sem código do casal. São dois acessos: a conta conjunta aparece pros dois e a pessoal de cada um é invisível ao outro.
3. Tocar em **Entrar**. Sem e-mail e sem confirmação; a sessão fica salva no aparelho. Trocar o PIN: Ajustes → Trocar meu PIN.

## Contas e onde o dinheiro está

- **Locais** separados: dinheiro **em mãos**, **Pix/banco** (com nome do banco) e **cartão de crédito** (limite e dia de vencimento). Dá pra criar, renomear e ajustar saldo inicial nos Ajustes.
- **Conjunta** (os dois veem e lançam) e **pessoal** de cada um. A pessoal do outro é invisível de verdade: o RLS do Supabase não entrega nem saldo nem lançamentos.
- **Cartão com parte da empresa**: ao lançar no cartão, o escopo pode ser **Casa**, **Pessoal** ou **Empresa (CTS)**. Gasto da empresa **não** conta como gasto pessoal nem entra nos totais/limites — aparece como **"A receber da CTS"** até marcar **"Empresa pagou"** (reembolso). A fatura mostra separado: parte pessoal/casa × parte da empresa.

## Lançamentos pelo Muse (comprovantes/extratos)

O Pablo manda foto de comprovante/print de Pix/extrato no WhatsApp e o Muse lança direto no banco (via conector Supabase, `created_by = 'muse'`), na conta/local e escopo certos, conferindo duplicidade antes. Aparece pros dois na hora. Se não der pra saber a conta, ele pergunta antes.

## Banco de dados

- Tabelas `fc_*` no projeto Supabase existente (Acegua-Security), isoladas das tabelas do sistema de gestão, todas com RLS. Schema em `supabase/schema.sql`; migration `financas_casal_fc_tables` aplicada em 20/12/2026.
- Login estilo protótipo: escolher Pablo/Viih + PIN pessoal (sem código do casal; migration `financas_casal_sem_codigo_casal` em 20/12/2026 removeu o código e a tabela `fc_household`). Contas internas fixas no Supabase Auth (e-mail `.invalid`, já confirmado); a senha da conta é derivada no aparelho do PIN (SHA-256) e guardada como bcrypt. O PIN fica só como hash (`fc_setup_pin`/`fc_change_pin`).
- O front usa a publishable key pública + RLS. Nunca expor service role key.

## Rodar / testes

HTML/CSS/JS puro, sem build. GitHub Pages a partir da branch `main`, raiz.

```sh
node --check assets/app.js
node tests/logic.test.js
```

## Muse da Viih lançando como ela

A Viih pode dar ao Muse dela a mesma facilidade: ele autentica como ela
(só o PIN dela + chave pública do app, RLS valendo) e lança na conjunta ou
na pessoal dela — nunca na pessoal do Pablo. Instruções prontas para ela
colar no Muse dela em [`ACESSO-MUSE-VIIH.md`](ACESSO-MUSE-VIIH.md), com o
script [`muse-viih.py`](muse-viih.py) (contas/listar/lancar, com trava de
duplicidade e escopo empresa bloqueado).
