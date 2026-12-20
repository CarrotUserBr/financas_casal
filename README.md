# Finanças do Casal

App de finanças pessoais do Pablo e da Viih, inspirado nos apps pessoais que circulam no Threads: visual escuro com roxo, resumo do mês, gastos, contas a pagar, metas e análises.

## Como funciona

- **2 usuários** — Pablo e Viih, cada um com seu PIN (guardado só como hash SHA-256, nunca em texto puro).
- **3 contas** — conjunta (os dois veem e lançam), pessoal do Pablo e pessoal da Viih. A conta pessoal do outro aparece apenas como "Privada": sem saldo e sem lançamentos.
- **Início** — saldo das contas visíveis, resumo do mês (já pago, a pagar, entrou, sobrou), limite mensal de gastos e contas a pagar com baixa num toque. Avisos de categoria perto do limite e de contas vencidas.
- **Gastos** — busca, filtro por conta e por situação, transferência entre contas (aporte pra conjunta não conta como gasto nem receita).
- **Metas** — valor alvo, guardado, progresso e histórico de aportes.
- **Análises** — comparação com o mês anterior, gastos por categoria e últimos 6 meses.
- **Ajustes** — saldo inicial das contas, limite mensal, limite por categoria, dados de exemplo, exportar/importar backup em JSON.

## Rodar

É HTML/CSS/JS puro, sem build. Abrir `index.html` ou publicar com GitHub Pages (Settings → Pages → branch `main`, pasta raiz). URL esperada: `https://carrotuserbr.github.io/financas-casal/`.

## Persistência — estado atual e caminho Supabase

Nesta versão os dados ficam no `localStorage` do navegador de cada aparelho. Isso significa: funciona offline e sem conta, mas **não sincroniza** entre o celular do Pablo e o da Viih, e limpar os dados do navegador apaga os lançamentos (usar Exportar backup nos Ajustes).

Para sincronizar de verdade, o caminho planejado é o Supabase, em projeto/tabelas próprios — **sem misturar com o banco do sistema de gestão** (Aceguá Security/CTS):

1. Criar um projeto Supabase novo (ex.: `financas-casal`) ou, no mínimo, tabelas com prefixo `fc_` num schema separado. Não reaproveitar tabelas do sistema de gestão.
2. Aplicar `supabase/schema.sql` deste repositório: tabelas `fc_profiles`, `fc_accounts`, `fc_transactions`, `fc_goals`, `fc_goal_contributions`, `fc_budgets`, com RLS ativado.
3. Criar os dois usuários no Supabase Auth (e-mail + senha) e ligar cada um ao seu perfil (`pablo`/`viih`). As políticas de RLS garantem no servidor que cada um só lê a conta conjunta e a própria pessoal — a privacidade deixa de depender só da tela.
4. No front, trocar a camada `load()`/`save()` de `assets/app.js` por chamadas ao Supabase (anon key pública + RLS; nunca expor a service role key).
5. Migrar os dados atuais exportando o backup JSON nos Ajustes e importando na primeira versão sincronizada.

Decisões pendentes antes dessa etapa: projeto Supabase novo vs. schema separado no projeto existente, e-mails de login dos dois. Por isso a migration **não** foi aplicada automaticamente.

## Testes

```sh
node --check assets/app.js
node tests/logic.test.js
```
