import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { read, startApp } from './helpers.ts'

let app: Awaited<ReturnType<typeof startApp>>
before(async () => {
  app = await startApp()
})
after(() => app.close())

test('signed-out visitors are nobody and see nothing', async () => {
  assert.equal(await (await app.server.fetch('/api/me')).json(), null)
  assert.equal((await app.server.fetch('/api/media')).status, 401)
})

test('people wait until the owner approves them, and lose access when removed', async () => {
  const owner = await app.signIn('owner@example.com')
  const friend = await app.signIn('friend@example.com')

  assert.equal((await friend.send('media')).status, 403)
  const me = await (await owner.send('me')).json()
  assert.partialDeepStrictEqual(me, { isAdmin: true, approved: true, waiting: 1 })

  const people = await (await owner.send('people')).json()
  assert.deepEqual(people, [{ id: friend.id, name: 'friend', email: 'friend@example.com', approved: false, removed: false }])

  assert.equal((await owner.send(`people/${friend.id}`, 'PATCH', { approved: true })).status, 200)
  assert.equal((await friend.send('media')).status, 200)

  const after = async (approved: boolean) => {
    await owner.send(`people/${friend.id}`, 'PATCH', { approved })
    const { waiting } = await read<{ waiting: number }>(await owner.send('me'))
    const [{ removed }] = await read<{ removed: boolean }[]>(await owner.send('people'))
    return { access: (await friend.send('media')).status, waiting, removed }
  }
  assert.deepEqual(await after(false), { access: 403, waiting: 0, removed: true }, "removing isn't asking again")
  assert.deepEqual(await after(true), { access: 200, waiting: 0, removed: false })
})

test("files stay shut to signed-out visitors and to people who aren't approved", async () => {
  const maya = await app.signIn('uploader@example.com', { approved: true })
  const waiting = await app.signIn('waiting@example.com')
  const { id } = await read<{ id: string }>(
    await maya.send('media', 'POST', { name: 'a.jpg', type: 'image/jpeg', size: 3 }),
  )
  const part = await (await maya.send(`media/${id}/parts/1`, 'PUT', new Uint8Array(3))).json()
  await maya.send(`media/${id}/complete`, 'POST', [part])
  for (const copy of ['thumb', 'view']) {
    await maya.send(`media/${id}/${copy}`, 'PUT', new Uint8Array(3), { 'content-type': 'image/jpeg' })
  }

  const { url } = await app.server.listen()
  const selfApproval = await app.server.fetch('/api/auth/update-user', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: url.origin, cookie: waiting.cookie },
    body: JSON.stringify({ approved: true }),
  })
  assert.equal(selfApproval.status, 400)
  for (const file of ['original', 'original?download', 'thumb', 'view']) {
    const path = `media/${id}/${file}`
    assert.equal((await maya.send(path)).status, 200, file)
    assert.equal((await waiting.send(path)).status, 403, file)
    assert.equal((await app.server.fetch(`/api/${path}`)).status, 401, file)
  }
})

test('nobody but the owner can see or approve people', async () => {
  const friend = await app.signIn('approved@example.com', { approved: true })
  const stranger = await app.signIn('stranger@example.com')
  assert.equal((await friend.send('people')).status, 404)
  assert.equal((await friend.send(`people/${stranger.id}`, 'PATCH', { approved: true })).status, 404)
  assert.equal((await stranger.send(`people/${stranger.id}`, 'PATCH', { approved: true })).status, 403)
})

test("an unverified email can't pass as the owner or ask for approval", async () => {
  await app.env.DB.prepare("update user set email = 'moved@example.com' where email = 'owner@example.com'").run()
  const fake = await app.signIn('OWNER@example.com', { verified: false })
  const me = await (await fake.send('me')).json()
  assert.partialDeepStrictEqual(me, { isAdmin: false, approved: false })
})

test('password sign-up is gone and Google sign-in points at Google', async () => {
  const { url } = await app.server.listen()
  const post = (path: string, body: object) =>
    app.server.fetch(`/api/auth/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: url.origin },
      body: JSON.stringify(body),
    })
  const signUp = await post('sign-up/email', { email: 'x@example.com', password: 'password123', name: 'x' })
  assert.notEqual(signUp.status, 200)

  const google = await read<{ url: string }>(await post('sign-in/social', { provider: 'google', callbackURL: '/' }))
  const target = new URL(google.url)
  assert.equal(target.hostname, 'accounts.google.com')
  assert.equal(target.searchParams.get('redirect_uri'), `${url.origin}/api/auth/callback/google`)
})

test('using the site keeps people signed in, on any request', async () => {
  const maya = await app.signIn('regular@example.com', { approved: true })
  const [name, value] = maya.cookie.split('=')
  for (const path of ['me', 'albums']) {
    const inTenDays = new Date(Date.now() + 10 * 86_400_000).toISOString()
    await app.env.DB.prepare('update session set expiresAt = ? where userId = ?').bind(inTenDays, maya.id).run()
    const cookie = (await maya.send(path)).headers.get('set-cookie') ?? ''
    assert.ok(cookie.startsWith(`${name}=${value};`), path)
    assert.match(cookie, new RegExp(`Max-Age=${180 * 86_400}`))
  }
  assert.equal((await maya.send('albums')).headers.get('set-cookie'), null, 'once a day is enough')
})
