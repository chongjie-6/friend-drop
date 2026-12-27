import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { read, startApp } from './helpers.ts'

type Id = { id: string }
type Friend = Awaited<ReturnType<Awaited<ReturnType<typeof startApp>>['signIn']>>
let app: Awaited<ReturnType<typeof startApp>>
before(async () => {
  app = await startApp()
})
after(() => app.close())

async function addPhoto(friend: Friend, name: string, albumId?: string) {
  const { id } = await read<Id>(await friend.send('media', 'POST', { name, type: 'image/jpeg', size: 3, albumId }))
  const part = await (await friend.send(`media/${id}/parts/1`, 'PUT', new Uint8Array(3))).json()
  assert.equal((await friend.send(`media/${id}/complete`, 'POST', [part])).status, 200)
  return id
}

test('friends group photos into albums, and deleting an album keeps its photos', async () => {
  const owner = await app.signIn('owner@example.com')
  const maya = await app.signIn('maya@example.com', { approved: true })
  const tom = await app.signIn('tom@example.com', { approved: true })
  const photosIn = async (album?: string) => {
    const { items } = await read<{ items: Id[] }>(await tom.send(album ? `media?album=${album}` : 'media'))
    return items.map((item) => item.id).sort()
  }

  assert.equal((await maya.send('albums', 'POST', { name: '   ' })).status, 400)
  assert.equal((await maya.send('albums', 'POST', { name: 'x'.repeat(81) })).status, 400)
  const { id: beach } = await read<Id>(await maya.send('albums', 'POST', { name: ' Beach ' }))

  const loose = await addPhoto(maya, 'a.jpg')
  const inBeach = await addPhoto(maya, 'b.jpg', beach)
  assert.deepEqual(await photosIn(), [loose, inBeach].sort())
  assert.deepEqual(await photosIn(beach), [inBeach])
  assert.deepEqual(await (await tom.send('albums')).json(), [
    { id: beach, name: 'Beach', ownerId: maya.id, coverId: inBeach, chosenId: null },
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

test('an album shows the cover its creator chose for as long as that photo is in it', async () => {
  const omar = await app.signIn('omar@example.com', { approved: true })
  const nina = await app.signIn('nina@example.com', { approved: true })
  const { id: trip } = await read<Id>(await nina.send('albums', 'POST', { name: 'Trip' }))
  const cover = async () => {
    const albums = await read<(Id & { coverId: string; chosenId: string | null })[]>(await omar.send('albums'))
    return albums.find((album) => album.id === trip)!
  }
  const choose = async (friend: Friend, coverId: unknown) =>
    (await friend.send(`albums/${trip}`, 'PATCH', { coverId })).status

  const loose = await addPhoto(nina, 'loose.jpg')
  const first = await addPhoto(nina, 'first.jpg', trip)
  const second = await addPhoto(nina, 'second.jpg', trip)
  assert.equal(await choose(omar, first), 404, "only the album's creator or the admin")
  assert.equal(await choose(nina, loose), 404, 'has to be in the album')
  assert.equal(await choose(nina, { no: 1 }), 404)
  assert.partialDeepStrictEqual(await cover(), { chosenId: null })

  assert.equal(await choose(nina, first), 200)
  const newest = await addPhoto(nina, 'newest.jpg', trip)
  assert.partialDeepStrictEqual(await cover(), { coverId: first, chosenId: first }, 'new photos leave it alone')
  assert.equal((await nina.send(`albums/${trip}`, 'PATCH', { name: 'Road trip' })).status, 200)
  assert.partialDeepStrictEqual(await cover(), { name: 'Road trip', coverId: first })

  await nina.send(`media/${first}`, 'PATCH', { albumId: null })
  assert.partialDeepStrictEqual(await cover(), { coverId: newest }, 'moved out, so back to the newest')
  assert.equal(await choose(nina, second), 200)
  await nina.send(`media/${second}`, 'DELETE')
  assert.partialDeepStrictEqual(await cover(), { coverId: newest, chosenId: null }, 'deleted, so back to the newest')
})
