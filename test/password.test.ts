import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { stretch } from '../src/utils/password.ts'
import { startApp } from './helpers.ts'

let app: Awaited<ReturnType<typeof startApp>>
before(async () => {
  app = await startApp()
})
after(() => app.close())

let visitors = 0
async function signInWith(email: string, password: string, ip = `10.0.0.${++visitors}`) {
  const { url } = await app.server.listen()
  const res = await app.server.fetch('/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: url.origin, 'cf-connecting-ip': ip },
    body: JSON.stringify({ email, password: await stretch(email, password) }),
  })
  const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? ''
  const me = await (await app.server.fetch('/api/me', { headers: { cookie } })).json()
  return { status: res.status, me }
}

test('someone who joined with Google can set a password and use it without Google', async () => {
  const maya = await app.signIn('maya@example.com', { approved: true })
  assert.partialDeepStrictEqual(await (await maya.send('me')).json(), { hasPassword: false, canSetPassword: true })
  assert.equal((await signInWith('maya@example.com', 'correct horse')).status, 401)

  const password = await stretch('maya@example.com', 'correct horse')
  assert.equal((await maya.send('password', 'POST', { password })).status, 200)

  const back = await signInWith('Maya@Example.com', 'correct horse')
  assert.equal(back.status, 200)
  assert.partialDeepStrictEqual(back.me, { id: maya.id, approved: true, hasPassword: true })
  const lasts = await app.env.DB.prepare('select max(expiresAt) as at from session where userId = ?')
    .bind(maya.id)
    .first<string>('at')
  assert.equal(Math.round((Date.parse(lasts!) - Date.now()) / 86_400_000), 180)
  assert.deepEqual(await signInWith('maya@example.com', 'wrong horse'), { status: 401, me: null })
  assert.deepEqual(await signInWith('nobody@example.com', 'correct horse'), { status: 401, me: null })
})

test('changing a password retires the old one and signs out other devices', async () => {
  const tom = await app.signIn('tom@example.com', { approved: true })
  const set = async (password: string) =>
    tom.send('password', 'POST', { password: await stretch('tom@example.com', password) })
  await set('first password')
  await signInWith('tom@example.com', 'first password')
  const sessions = () =>
    app.env.DB.prepare('select count(*) as n from session where userId = ?').bind(tom.id).first<number>('n')
  assert.equal(await sessions(), 2)

  await set('second password')
  assert.equal(await sessions(), 1)
  assert.partialDeepStrictEqual(await (await tom.send('me')).json(), { id: tom.id })
  assert.equal((await signInWith('tom@example.com', 'first password')).status, 401)
  assert.equal((await signInWith('tom@example.com', 'second password')).status, 200)
})

test("a phone left unlocked, an unhashed password or a stranger can't set one", async () => {
  const ana = await app.signIn('ana@example.com', { approved: true })
  const password = await stretch('ana@example.com', 'long enough')
  assert.equal((await ana.send('password', 'POST', { password: 'long enough' })).status, 400)
  assert.equal((await ana.send('password', 'POST')).status, 400)

  await app.env.DB.prepare('update session set createdAt = ? where userId = ?')
    .bind(new Date(Date.now() - 2 * 86_400_000).toISOString(), ana.id)
    .run()
  assert.equal((await ana.send('password', 'POST', { password })).status, 403)
  assert.partialDeepStrictEqual(await (await ana.send('me')).json(), { canSetPassword: false }, 'so nobody types one in vain')

  const waiting = await app.signIn('waiting@example.com')
  assert.equal((await waiting.send('password', 'POST', { password })).status, 403)
  assert.equal((await app.server.fetch('/api/password', { method: 'POST' })).status, 401)
})

test("a malformed login doesn't reveal who has an account", async () => {
  const { url } = await app.server.listen()
  const reply = async (email: string) => {
    const res = await app.server.fetch('/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: url.origin, 'cf-connecting-ip': `10.1.0.${++visitors}` },
      body: JSON.stringify({ email, password: 'not hashed' }),
    })
    return [res.status, await res.text()]
  }
  assert.deepEqual(await reply('maya@example.com'), await reply('nobody@example.com'))
  assert.deepEqual(await reply('waiting@example.com'), await reply('nobody@example.com'))
})

test('guessing gets cut off after five tries a minute', async () => {
  const tries = []
  for (let i = 0; i < 6; i++) tries.push((await signInWith('maya@example.com', `guess ${i}`, '10.9.9.9')).status)
  assert.deepEqual(tries, [401, 401, 401, 401, 401, 429])
  assert.equal((await signInWith('maya@example.com', 'correct horse')).status, 200, 'other people are unaffected')
})
