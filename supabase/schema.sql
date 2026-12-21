-- Finanças do Casal — tabelas fc_* no projeto Supabase existente (Acegua-Security),
-- isoladas das tabelas do sistema de gestão e protegidas por RLS.
-- Login: Supabase Auth (e-mail+senha). Cada usuário reivindica seu perfil
-- (pablo/viih) via fc_claim_profile com o código do casal: o primeiro a
-- entrar define o código, o outro precisa do mesmo código.

create extension if not exists pgcrypto;

create table if not exists public.fc_household (
  id int primary key check (id = 1),
  code_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.fc_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  person text not null unique check (person in ('pablo', 'viih')),
  display_name text not null,
  created_at timestamptz not null default now()
);

-- Contas = onde o dinheiro está: em mãos, banco/Pix ou cartão de crédito.
-- owner_person null = conjunta; senão, pessoal (privada pro outro via RLS).
create table if not exists public.fc_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_person text check (owner_person in ('pablo', 'viih')),
  kind text not null default 'banco' check (kind in ('maos', 'banco', 'cartao')),
  bank text,
  initial_balance numeric(12,2) not null default 0,
  credit_limit numeric(12,2),
  due_day int check (due_day between 1 and 31),
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

-- scope: 'casa' (conjunta), 'pessoal' ou 'empresa' (gasto da CTS, ex. no
-- cartão do Pablo: não é gasto dele, é valor a receber da empresa até
-- reimbursed = true; não entra nos totais pessoais).
create table if not exists public.fc_transactions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.fc_accounts (id) on delete cascade,
  type text not null check (type in ('gasto', 'receita')),
  scope text not null default 'casa' check (scope in ('casa', 'pessoal', 'empresa')),
  description text not null,
  amount numeric(12,2) not null check (amount > 0),
  category text not null default 'Outros',
  date date not null default current_date,
  status text not null default 'pago' check (status in ('pago', 'pendente')),
  is_transfer boolean not null default false,
  transfer_group uuid,
  reimbursed boolean not null default false,
  created_by text not null check (created_by in ('pablo', 'viih', 'muse')),
  created_at timestamptz not null default now()
);

create table if not exists public.fc_goals (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  target numeric(12,2) not null check (target > 0),
  deadline date,
  created_at timestamptz not null default now()
);

create table if not exists public.fc_goal_contributions (
  id uuid primary key default gen_random_uuid(),
  goal_id uuid not null references public.fc_goals (id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  date date not null default current_date,
  created_by text not null check (created_by in ('pablo', 'viih', 'muse')),
  created_at timestamptz not null default now()
);

create table if not exists public.fc_budgets (
  category text primary key,
  monthly_limit numeric(12,2) not null check (monthly_limit >= 0)
);

create table if not exists public.fc_settings (
  key text primary key,
  value jsonb not null
);

-- Locais padrão (editáveis no app; nomes de banco são genéricos de propósito).
insert into public.fc_accounts (name, owner_person, kind, bank, sort)
select * from (values
  ('Dinheiro em mãos', null, 'maos', null, 1),
  ('Pix / banco conjunto', null, 'banco', null, 2),
  ('Em mãos — Pablo', 'pablo', 'maos', null, 3),
  ('Pix / banco — Pablo', 'pablo', 'banco', null, 4),
  ('Cartão — Pablo', 'pablo', 'cartao', null, 5),
  ('Em mãos — Viih', 'viih', 'maos', null, 6),
  ('Pix / banco — Viih', 'viih', 'banco', null, 7)
) as v(name, owner_person, kind, bank, sort)
where not exists (select 1 from public.fc_accounts);

create or replace function public.fc_person()
returns text language sql stable security definer set search_path = public as $$
  select person from public.fc_profiles where user_id = auth.uid()
$$;

-- Reivindicar perfil. Primeiro acesso define o código do casal; depois,
-- só entra quem souber o código. Perfil já reivindicado não pode repetir.
create or replace function public.fc_claim_profile(p_person text, p_code text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_existing text;
  v_hash text;
begin
  if auth.uid() is null then raise exception 'não autenticado'; end if;
  if p_person not in ('pablo', 'viih') then raise exception 'perfil inválido'; end if;
  if length(coalesce(p_code, '')) < 6 then raise exception 'código do casal precisa de pelo menos 6 caracteres'; end if;

  select person into v_existing from public.fc_profiles where user_id = auth.uid();
  if v_existing is not null then return v_existing; end if;

  select code_hash into v_hash from public.fc_household where id = 1;
  if v_hash is null then
    insert into public.fc_household (id, code_hash)
    values (1, crypt(p_code, gen_salt('bf')));
  elsif crypt(p_code, v_hash) <> v_hash then
    raise exception 'código do casal incorreto';
  end if;

  insert into public.fc_profiles (user_id, person, display_name)
  values (auth.uid(), p_person, case p_person when 'pablo' then 'Pablo' else 'Viih' end);
  return p_person;
end;
$$;

revoke all on function public.fc_claim_profile(text, text) from public, anon;
grant execute on function public.fc_claim_profile(text, text) to authenticated;
revoke all on function public.fc_person() from public, anon;
grant execute on function public.fc_person() to authenticated;

alter table public.fc_household enable row level security;
alter table public.fc_profiles enable row level security;
alter table public.fc_accounts enable row level security;
alter table public.fc_transactions enable row level security;
alter table public.fc_goals enable row level security;
alter table public.fc_goal_contributions enable row level security;
alter table public.fc_budgets enable row level security;
alter table public.fc_settings enable row level security;

-- fc_household: nenhuma policy = ninguém lê/escreve via API (só a função).
create policy fc_profiles_self on public.fc_profiles
  for select using (user_id = auth.uid());

create policy fc_accounts_read on public.fc_accounts
  for select using (public.fc_person() is not null
    and (owner_person is null or owner_person = public.fc_person()));
create policy fc_accounts_write on public.fc_accounts
  for insert with check (public.fc_person() is not null
    and (owner_person is null or owner_person = public.fc_person()));
create policy fc_accounts_update on public.fc_accounts
  for update using (owner_person is null or owner_person = public.fc_person())
  with check (owner_person is null or owner_person = public.fc_person());
create policy fc_accounts_delete on public.fc_accounts
  for delete using (owner_person is null or owner_person = public.fc_person());

-- Lançamentos seguem a visibilidade da conta: pessoal do outro é invisível.
create policy fc_tx_all on public.fc_transactions
  for all using (exists (
    select 1 from public.fc_accounts a
    where a.id = account_id
      and (a.owner_person is null or a.owner_person = public.fc_person())))
  with check (exists (
    select 1 from public.fc_accounts a
    where a.id = account_id
      and (a.owner_person is null or a.owner_person = public.fc_person())));

create policy fc_goals_all on public.fc_goals
  for all using (public.fc_person() is not null) with check (public.fc_person() is not null);
create policy fc_contrib_all on public.fc_goal_contributions
  for all using (public.fc_person() is not null) with check (public.fc_person() is not null);
create policy fc_budgets_all on public.fc_budgets
  for all using (public.fc_person() is not null) with check (public.fc_person() is not null);
create policy fc_settings_all on public.fc_settings
  for all using (public.fc_person() is not null) with check (public.fc_person() is not null);
