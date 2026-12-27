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
  assert.equal((await app.server.fetch('/api/photos')).status, 401)
})

test('people wait until the owner approves them, and lose access when removed', async () => {
  const owner = await app.signIn('owner@example.com')
  const friend = await app.signIn('friend@example.com')

  assert.equal((await friend.send('photos')).status, 403)
  const me = await (await owner.send('me')).json()
  assert.partialDeepStrictEqual(me, { isAdmin: true, approved: true, waiting: 1 })

  const people = await (await owner.send('people')).json()
  assert.deepEqual(people, [{ id: friend.id, name: 'friend', email: 'friend@example.com', approved: false }])

  assert.equal((await owner.send(`people/${friend.id}`, 'PATCH', { approved: true })).status, 200)
  assert.equal((await friend.send('photos')).status, 200)

  await owner.send(`people/${friend.id}`, 'PATCH', { approved: false })
  assert.equal((await friend.send('photos')).status, 403)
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
