-- Haven of Kings: профили и дружба.
-- Выполнить один раз в Supabase → SQL Editor → New query → Run.

create table if not exists public.profiles (
  id         bigint primary key,              -- Telegram user id
  name       text   not null default 'Государь',
  username   text,                            -- @username в нижнем регистре, без «@»
  castle     smallint not null default 1,
  days       int      not null default 1,
  lands      smallint not null default 0,
  army       int      not null default 0,
  mood       smallint not null default 67,
  crowns     int      not null default 0,
  updated_at timestamptz not null default now()
);

-- по @username игрока находят ровно одного
create unique index if not exists profiles_username_key
  on public.profiles (lower(username)) where username is not null;

-- кто на кого подписан: owner следит за friend
create table if not exists public.follows (
  owner      bigint not null references public.profiles(id) on delete cascade,
  friend     bigint not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (owner, friend)
);

create index if not exists follows_friend_idx on public.follows (friend);

-- Игра не ходит в таблицы напрямую: всё делает функция game,
-- проверив подпись Telegram. Поэтому политик нет, а service_role их обходит.
alter table public.profiles enable row level security;
alter table public.follows  enable row level security;
