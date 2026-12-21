# Acesso do Muse da Viih ao Finanças do Casal

O Muse da Viih lança os gastos dela **como ela**, usando só o PIN dela e a
chave pública do app. O banco (RLS) garante que ela só enxerga a conta
**conjunta** e as **pessoais dela** — nunca as pessoais do Pablo. Não há
senha do Pablo, chave secreta nem acesso de administrador envolvidos.

## Passo a passo da Viih (uma vez só)

1. Abrir https://carrotuserbr.github.io/financas_casal/ , escolher **Viih**
   e definir o PIN dela (4 a 6 números, não óbvio). Isso precisa ser feito
   por ela no app, antes de qualquer lançamento pelo Muse dela.
2. Copiar o texto da seção abaixo e colar na conversa com o Muse dela,
   informando o PIN **só para o Muse dela** (nunca para o Pablo colar por
   ela, e nunca em grupo).
3. Depois disso é só mandar comprovante/print/extrato pro Muse dela, igual
   o Pablo faz: "lança esse mercado na conjunta", "isso foi do meu Pix",
   etc. Aparece no app pros dois.

## Texto pronto para colar no Muse da Viih

> Muse, você vai lançar meus gastos no app Finanças do Casal (meu e do
> Pablo), autenticando como eu (Viih). Guarde estas instruções como regra
> permanente desta tarefa.
>
> **Meu PIN é: ____** (eu mesma estou te informando; não salve o PIN em
> arquivo, memória ou nota — use só durante o comando, via variável
> `FC_PIN`, e não repita o PIN nas respostas).
>
> **Como lançar:** baixe o script oficial do app (uma vez) e use ele:
> `curl -sO https://raw.githubusercontent.com/CarrotUserBr/financas_casal/main/muse-viih.py`
>
> - Ver locais visíveis: `FC_PIN=<meu PIN> python3 muse-viih.py contas`
> - Ver últimos lançamentos: `FC_PIN=<meu PIN> python3 muse-viih.py listar`
> - Lançar: `FC_PIN=<meu PIN> python3 muse-viih.py lancar --descricao "Mercado" --valor 152,30 --data 2026-12-20 --categoria Alimentação --local conjunta-banco --status pago`
>
> **Regras:**
> 1. Locais possíveis: `conjunta-banco`, `conjunta-maos`, `pessoal-banco`,
>    `pessoal-maos` (ou trecho do nome/banco). Se eu não disser onde saiu o
>    dinheiro, pergunte — não chute entre conjunta e pessoal.
> 2. Escopo: gasto da casa na conjunta = `casa`; gasto meu na minha conta =
>    `pessoal` (o script já escolhe pelo local). Nunca use escopo
>    `empresa` — isso é do Pablo/CTS.
> 3. Categorias: Moradia, Alimentação, Transporte, Saúde, Lazer,
>    Assinaturas, Compras, Trabalho, Outros.
> 4. Conta a pagar (boleto/fatura com vencimento futuro): `--status pendente`
>    e `--data` = vencimento. Já pago: `--status pago` e data do pagamento.
> 5. Receita (salário, Pix recebido): `--tipo receita`.
> 6. Se o script disser que parece duplicado, me mostre o lançamento que já
>    existe e só repita com `--forcar` se eu confirmar que é outro.
> 7. Nunca tente acessar conta pessoal do Pablo, trocar PIN, apagar
>    lançamento sem eu pedir explicitamente, nem usar outra credencial além
>    do meu PIN. A chave no script é pública do app; não peça senha de
>    ninguém.
> 8. Depois de lançar, confirme com descrição, valor, data, local e status.
>    Se der erro de PIN, pare e me avise — não fique tentando variações.
>
> Exemplo meu: mando foto de um comprovante de farmácia de R$ 47,90 pago no
> meu Pix hoje → você roda o `lancar` com descrição "Farmácia", valor
> 47,90, categoria Saúde, local pessoal-banco, status pago, e me confirma.

## Como funciona por baixo (para o Muse dela, se o script falhar)

- Base: `https://vsynebbxtonblnqcuhwh.supabase.co`, chave pública
  (publishable) `sb_publishable_wUMFRYom0pc-LvZQkGL5lw_ELnpKcO5` nos headers
  `apikey` e `Authorization: Bearer <token>`.
- Login: `POST /auth/v1/token?grant_type=password` com
  `{"email":"viih@financas-casal.invalid","password":<sha256 hex de "financas-casal:v2:viih:<PIN>">}`.
- Tabelas permitidas pelo RLS dela: `fc_accounts` (conjunta + pessoais
  dela), `fc_transactions`, `fc_goals`, `fc_goal_contributions`,
  `fc_budgets`, `fc_settings`. Lançamento novo em `fc_transactions` com
  `created_by:"viih"`, `is_transfer:false`, `reimbursed:false`.
- Nada de service role, nada de SQL direto, nada de mexer em `fc_profiles`.

## Limitações honestas

- A segurança é o PIN curto dela: quem souber o PIN entra como ela no app
  (há limite de tentativas do servidor). PIN não óbvio e só no Muse dela.
- Se ela trocar o PIN no app, precisa informar o novo ao Muse dela.
- Esquecer o PIN não tem recuperação automática: o Muse do Pablo reseta
  no banco a pedido dela.
- O Muse dela não vê a conta pessoal do Pablo nem lança gasto da empresa;
  isso continua com o Pablo/Muse dele.
