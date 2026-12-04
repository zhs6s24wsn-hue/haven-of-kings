// Supabase Edge Function «game»: проверяет подпись Telegram и работает с профилями и друзьями.
// Секрет функции BOT_TOKEN вводится в Dashboard (Edge Functions → game → Secrets),
// SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY Supabase подставляет сам.
// Verify JWT у функции лучше выключить: подпись Telegram проверяется ниже.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const BOT_TOKEN = Deno.env.get('BOT_TOKEN') || ''
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } })

const enc = new TextEncoder()
async function hmac(key: Uint8Array, msg: string) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)))
}

type Player = { id: number; first_name?: string; username?: string }

// Telegram: secret = HMAC_SHA256(key = BOT_TOKEN, "WebAppData"), hash = HMAC_SHA256(secret, data_check_string)
async function who(initData: string): Promise<Player> {
  if (!initData || !BOT_TOKEN) throw new Error('Нет данных Telegram')
  const p = new URLSearchParams(initData)
  const hash = p.get('hash') || ''
  p.delete('hash')
  const check = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n')
  const secret = await hmac(enc.encode(BOT_TOKEN), 'WebAppData')
  const sig = await hmac(secret, check)
  const hex = [...sig].map(b => b.toString(16).padStart(2, '0')).join('')
  if (!hash || hex !== hash) throw new Error('Подпись Telegram не совпала')
  const auth = Number(p.get('auth_date') || 0)
  if (!auth || Date.now() / 1000 - auth > 86400) throw new Error('Данные Telegram устарели')
  const user = JSON.parse(p.get('user') || 'null')
  if (!user || !user.id) throw new Error('В данных Telegram нет игрока')
  return user
}

const num = (v: unknown, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.floor(Number(v) || 0)))
const text = (v: unknown, n: number) => String(v ?? '').replace(/[<>\n\r\t]/g, ' ').trim().slice(0, n)
const FIELDS = 'id,name,username,castle,days,lands,army,mood,crowns,updated_at'

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ error: 'Только POST' }, 405)
  try {
    const body = await req.json()
    const me = await who(String(body.initData || ''))
    const myId = me.id
    const action = String(body.action || '')

    if (action === 'sync') {
      const p = (body.profile && typeof body.profile === 'object' ? body.profile : {}) as Record<string, unknown>
      const username = text(String(p.username || me.username || '').replace(/^@/, ''), 32).toLowerCase() || null
      // @username уникален: если он был у другого id (игрок его сменил), освобождаем
      if (username) await db.from('profiles').update({ username: null }).eq('username', username).neq('id', myId)
      const row = {
        id: myId,
        name: text(p.name || me.first_name || 'Государь', 24) || 'Государь',
        username,
        castle: num(p.castle, 1, 10),
        days: num(p.days, 1, 1000000),
        lands: num(p.lands, 0, 999),
        army: num(p.army, 0, 1000000000),
        mood: num(p.mood, 0, 100),
        crowns: num(p.crowns, 0, 1000000000),
        updated_at: new Date().toISOString(),
      }
      const { error } = await db.from('profiles').upsert(row, { onConflict: 'id' })
      if (error) throw new Error(error.message)
      return json({ ok: true })
    }

    if (action === 'search') {
      const q = text(body.q, 40).replace(/^@/, '').toLowerCase()
      if (!q) return json({ error: 'Введите @username' }, 400)
      const byId = /^\d{5,}$/.test(q)
      const { data, error } = await db
        .from('profiles')
        .select(FIELDS)
        .or(byId ? `id.eq.${q}` : `username.eq.${q}`)
        .limit(1)
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!data || Number(data.id) === myId) return json({ profile: null })
      const { data: rel } = await db
        .from('follows')
        .select('owner,friend')
        .or(`and(owner.eq.${myId},friend.eq.${data.id}),and(owner.eq.${data.id},friend.eq.${myId})`)
      const rows = rel || []
      return json({ profile: { ...data, friend: rows.some(r => Number(r.owner) === myId) } })
    }

    if (action === 'add') {
      const friend = num(body.id, 1, Number.MAX_SAFE_INTEGER)
      if (!friend || friend === myId) return json({ error: 'Нельзя добавить себя' }, 400)
      const { data: there } = await db.from('profiles').select('id').eq('id', friend).maybeSingle()
      if (!there) return json({ error: 'Игрок ещё не заходил в игру' }, 400)
      const { error } = await db.from('follows').upsert({ owner: myId, friend }, { onConflict: 'owner,friend' })
      if (error) throw new Error(error.message)
      return json({ ok: true })
    }

    if (action === 'remove') {
      const friend = num(body.id, 1, Number.MAX_SAFE_INTEGER)
      const { error } = await db.from('follows').delete().eq('owner', myId).eq('friend', friend)
      if (error) throw new Error(error.message)
      return json({ ok: true })
    }

    if (action === 'list') {
      const { data: mine, error: e1 } = await db.from('follows').select('friend').eq('owner', myId)
      if (e1) throw new Error(e1.message)
      const ids = (mine || []).map(r => Number(r.friend))
      const { data: friends } = ids.length
        ? await db.from('profiles').select(FIELDS).in('id', ids)
        : { data: [] as Record<string, unknown>[] }
      const { data: back } = await db.from('follows').select('owner').eq('friend', myId)
      const list = (friends || []).sort((a, b) => Number(b.castle) - Number(a.castle) || Number(b.days) - Number(a.days))
      return json({ friends: list, followers: (back || []).length })
    }

    return json({ error: 'Неизвестное действие' }, 400)
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 400)
  }
})
