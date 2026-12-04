# Бэкенд для «Haven of Kings»: как сделать друзей и подписки

## Что вообще нужно от бэкенда

- Хранить по каждому игроку: имя, замок и его уровень, дни правления, земли, войско, настроение, достижения.
- Связи: кто у кого в друзьях, на кого подписан.
- Вход без пароля: по Telegram — `Telegram.WebApp.initData` уже содержит подписанные данные пользователя.
- Отдавать данные другим игрокам (для «следить за королевством»).

Сейчас игра — один `index.html` на GitHub Pages, а Pages умеет только отдавать файлы, запускать серверный код он не умеет. Значит нужен отдельный сервис.

---

## Вариант 1 (рекомендую): Supabase

Postgres + Auth + Edge Functions, бесплатный тариф, CORS из браузера работает.

### Шаги

1. Зарегистрироваться на supabase.com → **New project** (регион ближе к игрокам).
2. В SQL Editor создать схему:

```sql
create table profiles(
  id        bigint primary key,          -- Telegram user id
  name      text,
  castle    smallint default 1,
  days      int default 1,
  lands     smallint default 0,
  army      int default 0,
  mood      smallint default 67,
  updated_at timestamptz default now()
);

create table follows(
  owner  bigint references profiles(id) on delete cascade,
  friend bigint references profiles(id) on delete cascade,
  primary key(owner, friend)
);

alter table profiles enable row level security;
alter table follows  enable row level security;
```

3. Создать **Edge Function** `tg` (Deno) — вход по Telegram:

```ts
// supabase/functions/tg/index.ts
import { serve } from 'https://deno.land/std/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const BOT_TOKEN = Deno.env.get('BOT_TOKEN')!   // только в переменных функции, не в игре
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

function checkInitData(initData: string) {
  const p = new URLSearchParams(initData)
  const hash = p.get('hash')!
  p.delete('hash')
  const dataCheck = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n')
  const secret = new TextEncoder().encode(
    new TextEncoder().encode(`WebAppData`).reduce(() => new Uint8Array(), new Uint8Array())
  )
  // HMAC: secret = HMAC_SHA256("WebAppData", BOT_TOKEN), hash = HMAC_SHA256(secret, dataCheck)
  return { p, dataCheck, hash }
}
```

(Точную проверку `initData` нужно взять из документации Telegram: `secret_key = HMAC_SHA256("WebAppData", bot_token)`, затем `hash = HMAC_SHA256(secret_key, data_check_string)`.)

Функция получает `initData` из игры, проверяет подпись, берёт `user.id` и пишет профиль:

```ts
serve(async req => {
  const { initData, profile } = await req.json()
  const { p } = checkInitData(initData)      // проверка подписи ключом бота
  const user = JSON.parse(p.get('user')!)     // { id, first_name }
  await db.from('profiles').upsert({ id: user.id, name: user.first_name, ...profile })
  return new Response('ok')
})
```

4. В игре при старте — один раз:

```js
const initData = window.Telegram.WebApp.initData
fetch('https://<ref>.functions.supabase.co/tg', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ initData })
})
```

и при изменениях — не чаще раза в минуту отправлять «снимок» королевства. Ключ `anon` можно держать в `index.html`, бот-токен — **только** в секретах функции, иначе по нему можно угнать бота.

5. Список друзей: таблица `follows`, чтение через функцию `friends` (или `select` с RLS: `select` открыт всем, запись — только своя).

### Плюсы: живые данные, реальные аккаунты, бесплатно.
### Минусы: отдельный аккаунт на хостинге, правки в игре, проверка подписи — нетривиальная.

---

## Вариант 2: без сервера — «код друга» (быстро, сейчас)

Друзья по коду — вместо сервера:

1. Игрок экспортирует «снимок» королевства в короткий код (сжатый JSON в base64) и отправляет его другу в Telegram.
2. Друг вставляет код в «Профиль → Добавить друга», и игра запоминает снимок на устройстве: у него видно королевство на момент кода.
3. Обновление — снова отправить код.

Что это даёт: профиль, список друзей, «слежу за королевством» — **работает полностью локально**, без аккаунтов и сервера.
Чего не даёт: живых обновлений (только снимок), нет общего поиска игроков.

---

## Что я могу сделать сам, а что нет

Могу: схему БД и функции (код), клиентскую часть, интеграцию (MCP/API) и проверку.

Не могу: создать аккаунт в Supabase или подключить его без тебя; положить бот-токен в функцию — его туда вводишь ты (в настройках функции, не в игре); включить GitHub Pages.

---

## Рекомендация

Начать с **Варианта 2** («код друга») — это делается сегодня и без сервера, а когда понадобятся живые подписки, перейти на Supabase. Так ты увидишь, каким должен быть профиль, и не потратишь время на хостинг.

Скажи, что делаем: «код друга» сейчас или сразу Supabase, — и я начну с первого шага.
