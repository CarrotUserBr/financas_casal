-- Finanças do Casal — schema Supabase (NÃO aplicado automaticamente).
-- Usar em projeto próprio ou schema separado; não misturar com o sistema de gestão.
-- Pré-requisito: criar os 2 usuários no Supabase Auth e inserir os perfis.

create table if not exists public.fc_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  person text not null unique check (person in ('pablo', 'viih')),
  display_name text not null
);

create table if not exists public.fc_accounts (
  id text primary key check (id in ('conjunta', 'pablo', 'viih')),
  name text not null,
  owner_person text check (owner_person in ('pablo', 'viih')), -- null = conjunta
  initial_balance numeric(12,2) not null default 0
);

create table if not exists public.fc_transactions (
  id uuid primary key default gen_random_uuid(),
  account_id text not null references public.fc_accounts (id),
  type text not null check (type in ('gasto', 'receita')),
  description text not null,
  amount numeric(12,2) not null check (amount > 0),
  category text not null default 'Outros',
  date date not null default current_date,
  status text not null default 'pago' check (status in ('pago', 'pendente')),
  is_transfer boolean not null default false,
  created_by text not null check (created_by in ('pablo', 'viih')),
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
  created_by text not null check (created_by in ('pablo', 'viih'))
);

create table if not exists public.fc_budgets (
  category text primary key,
  monthly_limit numeric(12,2) not null check (monthly_limit >= 0)
);

insert into public.fc_accounts (id, name, owner_person) values
  ('conjunta', 'Conta conjunta', null),
  ('pablo', 'Pessoal do Pablo', 'pablo'),
  ('viih', 'Pessoal da Viih', 'viih')
on conflict (id) do nothing;

-- Quem é o usuário logado ('pablo' | 'viih' | null)
create or replace function public.fc_person()
returns text language sql stable security definer set search_path = public as $$
  select person from public.fc_profiles where user_id = auth.uid()
$$;

alter table public.fc_profiles enable row level security;
alter table public.fc_accounts enable row level security;
alter table public.fc_transactions enable row level security;
alter table public.fc_goals enable row level security;
alter table public.fc_goal_contributions enable row level security;
alter table public.fc_budgets enable row level security;

-- Perfis: cada um vê o próprio; os dois veem os nomes um do outro via fc_accounts.
create policy fc_profiles_self on public.fc_profiles
  for select using (user_id = auth.uid());

-- Contas: conjunta visível pros dois; pessoal só pro dono.
create policy fc_accounts_read on public.fc_accounts
  for select using (public.fc_person() is not null
    and (owner_person is null or owner_person = public.fc_person()));
create policy fc_accounts_update on public.fc_accounts
  for update using (owner_person is null or owner_person = public.fc_person());

-- Lançamentos: mesma regra da conta. É isto que torna a pessoal privada de verdade.
create policy fc_tx_all on public.fc_transactions
  for all using (exists (
    select 1 from public.fc_accounts a
    where a.id = account_id
      and (a.owner_person is null or a.owner_person = public.fc_person())))
  with check (exists (
    select 1 from public.fc_accounts a
    where a.id = account_id
      and (a.owner_person is null or a.owner_person = public.fc_person())));

-- Metas e limites: compartilhados pelo casal.
create policy fc_goals_all on public.fc_goals
  for all using (public.fc_person() is not null) with check (public.fc_person() is not null);
create policy fc_contrib_all on public.fc_goal_contributions
  for all using (public.fc_person() is not null) with check (public.fc_person() is not null);
create policy fc_budgets_all on public.fc_budgets
  for all using (public.fc_person() is not null) with check (public.fc_person() is not null);
