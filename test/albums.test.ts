import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { read, startApp } from './helpers.ts'

type Id = { id: string }
let app: Awaited<ReturnType<typeof startApp>>
before(async () => {
  app = await startApp()
})
after(() => app.close())

test('friends group photos into albums, and deleting an album keeps its photos', async () => {
  const owner = await app.signIn('owner@example.com')
  const maya = await app.signIn('maya@example.com', { approved: true })
  const tom = await app.signIn('tom@example.com', { approved: true })
  const addPhoto = async (name: string, albumId?: string) => {
    const start = await maya.send('media', 'POST', { name, type: 'image/jpeg', size: 3, albumId })
    const { id } = await read<Id>(start)
    const part = await (await maya.send(`media/${id}/parts/1`, 'PUT', new Uint8Array(3))).json()
    assert.equal((await maya.send(`media/${id}/complete`, 'POST', [part])).status, 200)
    return id
  }
  const photosIn = async (album?: string) => {
    const { items } = await read<{ items: Id[] }>(await tom.send(album ? `media?album=${album}` : 'media'))
    return items.map((item) => item.id).sort()
  }

  assert.equal((await maya.send('albums', 'POST', { name: '   ' })).status, 400)
  assert.equal((await maya.send('albums', 'POST', { name: 'x'.repeat(81) })).status, 400)
  const { id: beach } = await read<Id>(await maya.send('albums', 'POST', { name: ' Beach ' }))

  const loose = await addPhoto('a.jpg')
  const inBeach = await addPhoto('b.jpg', beach)
  assert.deepEqual(await photosIn(), [loose, inBeach].sort())
  assert.deepEqual(await photosIn(beach), [inBeach])
  assert.deepEqual(await (await tom.send('albums')).json(), [
    { id: beach, name: 'Beach', ownerId: maya.id, coverId: inBeach },
  ])

  assert.equal((await tom.send(`media/${loose}`, 'PATCH', { albumId: beach })).status, 404)
  assert.equal((await maya.send(`media/${loose}`, 'PATCH', { albumId: 'nope' })).status, 404)
  assert.equal((await maya.send(`media/${loose}`, 'PATCH', { albumId: beach })).status, 200)
  assert.deepEqual(await photosIn(beach), [loose, inBeach].sort())
  assert.equal((await maya.send(`media/${loose}`, 'PATCH', { albumId: null })).status, 200)
  assert.deepEqual(await photosIn(beach), [inBeach])

  assert.equal((await tom.send(`albums/${beach}`, 'PATCH', { name: 'Mine' })).status, 404)
  assert.equal((await tom.send(`albums/${beach}`, 'DELETE')).status, 404)
  assert.equal((await maya.send(`albums/${beach}`, 'PATCH', { name: 'Bondi' })).status, 200)
  assert.equal((await maya.send(`albums/${beach}`, 'DELETE')).status, 403, 'not even an album you made')
  assert.equal((await owner.send(`albums/${beach}`, 'DELETE')).status, 200)
  assert.deepEqual(await (await tom.send('albums')).json(), [])
  assert.deepEqual(await photosIn(), [loose, inBeach].sort())

  const gone = await maya.send('media', 'POST', { name: 'a.jpg', type: 'image/jpeg', size: 3, albumId: beach })
  assert.equal(gone.status, 404)
})
