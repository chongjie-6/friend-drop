import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { handleMedia } from '../worker/media.ts'
import { read, startApp } from './helpers.ts'

const MB = 1024 * 1024
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==',
  'base64',
)
/** A real photo, padded to weigh as much as one from a phone. */
const BIG_JPEG = Buffer.concat([
  Buffer.from(
    '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDKooorgPrT/9k=',
    'base64',
  ),
  Buffer.alloc(3 * MB),
])
type Friend = Awaited<ReturnType<Awaited<ReturnType<typeof startApp>>['signIn']>>
type List = { items: { id: string; name: string; ownerName: string; saved: boolean }[]; next: string | null }

let app: Awaited<ReturnType<typeof startApp>>
let maya: Friend
let tom: Friend
let owner: Friend
before(async () => {
  app = await startApp()
  owner = await app.signIn('owner@example.com')
  maya = await app.signIn('maya@example.com', { approved: true })
  tom = await app.signIn('tom@example.com', { approved: true })
})
after(() => app.close())

const start = (friend: Friend, size: number, name = 'beach.mov', type = 'video/quicktime') =>
  friend.send('media', 'POST', { name, type, size })

async function upload(friend: Friend, bytes: Uint8Array, name?: string, type?: string) {
  const { id, partBytes } = await read<{ id: string; partBytes: number }>(await start(friend, bytes.length, name, type))
  const parts = await Promise.all(
    Array.from({ length: Math.ceil(bytes.length / partBytes) }, async (_, index) => {
      const chunk = bytes.subarray(index * partBytes, (index + 1) * partBytes)
      const res = await friend.send(`media/${id}/parts/${index + 1}`, 'PUT', chunk)
      assert.equal(res.status, 200)
      return res.json()
    }),
  )
  assert.equal((await friend.send(`media/${id}/complete`, 'POST', parts)).status, 200)
  assert.equal((await friend.send(`media/${id}/complete`, 'POST', parts)).status, 200, 'finishing twice is harmless')
  return id
}

const list = async (friend: Friend, before = '') =>
  read<List>(await friend.send(`media${before && `?before=${before}`}`))
const used = async () => (await read<{ used: number }>(await owner.send('storage'))).used
const bytesOf = async (res: { arrayBuffer(): Promise<ArrayBuffer> }) => Buffer.from(await res.arrayBuffer())

test('a big video arrives in parts and plays back in ranges for a friend', async () => {
  const video = randomBytes(11 * MB + 123)
  const id = await upload(maya, video, 'Bondi 🏖 (1).mov')

  const [item] = (await list(tom)).items
  assert.partialDeepStrictEqual(item, { id, name: 'Bondi 🏖 (1).mov', ownerName: 'maya' })

  const whole = await tom.send(`media/${id}/original`)
  assert.equal(whole.headers.get('content-type'), 'video/quicktime')
  assert.equal(whole.headers.get('content-disposition'), null)
  assert.ok((await bytesOf(whole)).equals(video))

  for (const [range, from, to] of [
    ['bytes=0-1', 0, 2],
    ['bytes=6000000-6000099', 6_000_000, 6_000_100],
    [`bytes=${11 * MB}-`, 11 * MB, video.length],
    ['bytes=-50', video.length - 50, video.length],
  ] as const) {
    const res = await tom.send(`media/${id}/original`, 'GET', undefined, { range })
    assert.equal(res.status, 206, range)
    assert.equal(res.headers.get('content-range'), `bytes ${from}-${to - 1}/${video.length}`)
    assert.ok((await bytesOf(res)).equals(video.subarray(from, to)), range)
  }
  const past = await tom.send(`media/${id}/original`, 'GET', undefined, { range: `bytes=${video.length}-` })
  assert.equal(past.status, 416)

  const download = await tom.send(`media/${id}/original?download`)
  assert.equal(
    download.headers.get('content-disposition'),
    "attachment; filename*=UTF-8''Bondi%20%F0%9F%8F%96%20%281%29.mov",
  )
  await download.arrayBuffer()

  const again = await tom.send(`media/${id}/original`, 'GET', undefined, { 'if-none-match': whole.headers.get('etag')! })
  assert.equal(again.status, 304)
  await owner.send(`media/${id}`, 'DELETE')
})

test('only the uploader or the owner can delete, and deleting frees the space', async () => {
  const before = await used()
  const first = await upload(maya, randomBytes(1000), 'a.jpg', 'image/jpeg')
  const second = await upload(maya, randomBytes(2000), 'b.jpg', 'image/jpeg')
  const thumb = await maya.send(`media/${first}/thumb`, 'PUT', randomBytes(300), { 'content-type': 'image/jpeg' })
  assert.equal(thumb.status, 200)
  assert.equal(await used(), before + 3300)

  assert.equal((await tom.send(`media/${first}`, 'DELETE')).status, 404)
  assert.equal((await tom.send(`media/${first}/thumb`, 'PUT', randomBytes(9), { 'content-type': 'image/jpeg' })).status, 404)

  assert.equal((await maya.send(`media/${first}`, 'DELETE')).status, 200)
  assert.equal((await owner.send(`media/${second}`, 'DELETE')).status, 200)
  assert.equal((await tom.send(`media/${first}/original`)).status, 404)
  assert.equal((await tom.send(`media/${first}/thumb`)).status, 404)
  assert.equal(await used(), before)
  assert.equal((await app.env.BUCKET.list()).objects.length, 0)
})

/** Downloads are marked just after their last byte, so wait for as many as should be there. */
async function savedBy(friend: Friend, expected = 0) {
  for (let tries = 0; ; tries++) {
    const saved = (await list(friend)).items.filter((item) => item.saved).map((item) => item.id)
    if (saved.length >= expected || tries === 30) return saved
    await sleep(100)
  }
}

test('each person can tell which items they have already saved', async () => {
  const first = await upload(maya, randomBytes(10), 'a.jpg', 'image/jpeg')
  const second = await upload(maya, randomBytes(10), 'b.jpg', 'image/jpeg')

  await bytesOf(await tom.send(`media/${first}/original`))
  assert.deepEqual(await savedBy(tom), [], "looking isn't saving")
  const download = await tom.send(`media/${first}/original?download`)
  assert.equal(download.headers.get('cache-control'), 'no-store', 'a cached download would go unnoticed')
  await bytesOf(download)
  assert.deepEqual(await savedBy(tom, 1), [first])
  assert.deepEqual(await savedBy(maya), [], 'one person saving says nothing about the others')

  assert.equal((await maya.send('media/saved', 'POST', [first, second, 'gone'])).status, 200)
  assert.equal((await maya.send('media/saved', 'POST', [first])).status, 200, 'saving twice is harmless')
  assert.deepEqual((await savedBy(maya)).sort(), [first, second].sort())
  assert.equal((await maya.send('media/saved', 'POST', { id: first })).status, 400)

  assert.equal((await maya.send(`media/${first}`, 'DELETE')).status, 200)
  assert.equal((await maya.send(`media/${second}`, 'DELETE')).status, 200)
  assert.equal(await app.env.DB.prepare('select count(*) as n from saved').first('n'), 0)
})

test('a download only counts as saved once all of it has been sent', async () => {
  const video = randomBytes(12 * MB)
  const id = await upload(maya, video)
  const download = (range?: string) =>
    tom.send(`media/${id}/original?download`, 'GET', undefined, range ? { range } : undefined)

  const whole = await download()
  assert.equal(whole.headers.get('content-length'), String(video.length), 'phones need it to show progress')
  const reader = whole.body!.getReader()
  await reader.read()
  await reader.cancel()
  await bytesOf(await download('bytes=0-99'))
  await sleep(500)
  assert.deepEqual(await savedBy(tom), [], 'the connection dropped')

  const rest = await download(`bytes=${11 * MB}-`)
  assert.equal(rest.status, 206)
  assert.equal(rest.headers.get('content-length'), String(MB))
  assert.ok((await bytesOf(rest)).equals(video.subarray(11 * MB)))
  assert.deepEqual(await savedBy(tom, 1), [id], 'the browser picked up where it stopped')
  await maya.send(`media/${id}`, 'DELETE')
})

test("a photo isn't reported as deleted when storage is having trouble", async () => {
  const url = new URL('https://example.com/api/media/a/original')
  const down = () => Promise.reject(new Error('We encountered an internal error. (10001)'))
  const ask = (headers?: HeadersInit) => {
    const env = { BUCKET: { get: down, head: async () => ({ size: 5 }) } } as unknown as Env
    return handleMedia(new Request(url, { headers }), url, env, {} as ExecutionContext, { id: 'tom', isAdmin: false })
  }
  await assert.rejects(ask(), /10001/)
  await assert.rejects(ask({ range: 'bytes=0-1' }), /10001/)
})

test('storage having trouble at the last step is worth trying again, not a lost upload', async () => {
  const { id } = await read<{ id: string }>(await start(maya, 10))
  const part = await (await maya.send(`media/${id}/parts/1`, 'PUT', randomBytes(10))).json()
  const down = () => Promise.reject(new Error('We encountered an internal error. (10001)'))
  const BUCKET = { resumeMultipartUpload: () => ({ complete: down }), head: async () => null }
  const url = new URL(`https://example.com/api/media/${id}/complete`)
  const finish = () =>
    handleMedia(
      new Request(url, { method: 'POST', body: JSON.stringify([part]) }),
      url,
      { DB: app.env.DB, BUCKET } as unknown as Env,
      {} as ExecutionContext,
      { id: maya.id, isAdmin: false },
    )
  await assert.rejects(finish(), /10001/)
  assert.equal((await maya.send(`media/${id}/complete`, 'POST', [part])).status, 200)
  await maya.send(`media/${id}`, 'DELETE')
})

test("photos get a JPEG copy even when the uploader's phone can't make one", async () => {
  const before = await used()
  const id = await upload(maya, PNG, 'dot.png', 'image/png')
  const made = await tom.send(`media/${id}/thumb`)
  assert.equal(made.headers.get('content-type'), 'image/jpeg')
  const jpeg = await bytesOf(made)
  assert.deepEqual([...jpeg.subarray(0, 2)], [0xff, 0xd8])
  assert.equal(await used(), before + PNG.length + jpeg.length)
  assert.ok((await bytesOf(await tom.send(`media/${id}/thumb`))).equals(jpeg), 'made once, then reused')

  const view = () => maya.send(`media/${id}/view`, 'PUT', randomBytes(500), { 'content-type': 'image/jpeg' })
  await view()
  await view()
  assert.equal(await used(), before + PNG.length + jpeg.length + 500, 'sending a copy twice counts once')

  const video = await upload(maya, randomBytes(50))
  assert.equal((await tom.send(`media/${video}/thumb`)).status, 404)
  await owner.send(`media/${id}`, 'DELETE')
  await owner.send(`media/${video}`, 'DELETE')
  assert.equal(await used(), before)
  assert.equal((await app.env.BUCKET.list()).objects.length, 0)
})

test("videos get a thumbnail even when the uploader's phone can't make one", async () => {
  const before = await used()
  const id = await upload(maya, Buffer.from('film of a wave'), 'wave.mov')
  const made = await tom.send(`media/${id}/thumb`)
  assert.equal(made.status, 200)
  assert.equal(made.headers.get('content-type'), 'image/jpeg')
  const still = await bytesOf(made)
  assert.deepEqual(JSON.parse(still.toString()), {
    film: 'film of a wave',
    width: 480,
    height: 480,
    fit: 'cover',
    mode: 'frame',
    time: '0s',
    format: 'jpg',
  })
  assert.equal(await used(), before + 14 + still.length)
  assert.equal((await tom.send(`media/${id}/view`)).status, 404, 'videos only play as they were filmed')
  await owner.send(`media/${id}`, 'DELETE')
  assert.equal(await used(), before)
})

test('lighter copies of older photos stop once storage is full', async () => {
  const id = await upload(maya, PNG, 'pixel.png', 'image/png')
  const { limit } = await read<{ limit: number }>(await owner.send('storage'))
  const before = await used()
  const fill = (bytes: number) => app.env.DB.prepare('update storage set bytes = ?').bind(bytes).run()

  await fill(limit)
  const full = await tom.send(`media/${id}/view`)
  await full.arrayBuffer()
  assert.equal(full.status, 404)
  assert.equal(await used(), limit)

  await fill(before)
  const roomy = await tom.send(`media/${id}/view`)
  await roomy.arrayBuffer()
  assert.equal(roomy.status, 200)
  await maya.send(`media/${id}`, 'DELETE')
})

test('a big photo gets its lighter copy in the background, before anyone opens it', async () => {
  const before = await used()
  const id = await upload(maya, BIG_JPEG, 'beach.jpg', 'image/jpeg')
  for (let tries = 0; tries < 30 && (await used()) === before + BIG_JPEG.length; tries++) await sleep(100)
  const made = await app.env.BUCKET.head(`view/${id}`)
  assert.equal(made?.httpMetadata?.contentType, 'image/webp')
  const opened = await tom.send(`media/${id}/view`)
  assert.equal(opened.headers.get('content-type'), 'image/webp')
  assert.equal((await bytesOf(opened)).toString('latin1', 8, 12), 'WEBP')
  assert.equal(await used(), before + BIG_JPEG.length + made!.size)

  await maya.send(`media/${id}`, 'DELETE')
  assert.equal(await used(), before)
})

test('deleting a photo while its copy is being made leaves nothing behind', async () => {
  const id = await upload(maya, BIG_JPEG, 'oops.jpg', 'image/jpeg')
  await maya.send(`media/${id}`, 'DELETE')
  await sleep(1000)
  assert.deepEqual((await app.env.BUCKET.list()).objects.map((object) => object.key), [])
})

test('adding a file again never makes a second copy, but does put it in the album', async () => {
  const add = (friend: Friend, albumId: string | null, name = 'a.jpg', size = 10) =>
    friend.send('media', 'POST', { name, type: 'image/jpeg', size, albumId })
  const albumOf = (id: string) => app.env.DB.prepare('select albumId from media where id = ?').bind(id).first('albumId')
  const newAlbum = async (name: string) =>
    (await read<{ id: string }>(await maya.send('albums', 'POST', { name }))).id
  const [beach, hike] = [await newAlbum('Beach'), await newAlbum('Hike')]
  const id = await upload(maya, randomBytes(10), 'a.jpg', 'image/jpeg')
  const before = await used()

  assert.deepEqual(await (await add(maya, null)).json(), { id })
  assert.equal(await albumOf(id), null)
  assert.deepEqual(await (await add(maya, beach)).json(), { id })
  assert.equal(await albumOf(id), beach)
  assert.deepEqual(await (await add(maya, null)).json(), { id }, 'the front page already shows it')
  assert.equal(await albumOf(id), beach)
  assert.equal(await used(), before)

  for (const [friend, albumId, name, size] of [
    [tom, null, 'a.jpg', 10],
    [maya, hike, 'a.jpg', 10],
    [maya, null, 'b.jpg', 10],
    [maya, null, 'a.jpg', 11],
  ] as const) {
    const res = await add(friend, albumId, name, size)
    assert.equal(res.status, 201)
    await friend.send(`media/${(await read<{ id: string }>(res)).id}`, 'DELETE')
  }
  await maya.send(`media/${id}`, 'DELETE')
})

test('starting a cut-off upload over frees the space the first try held', async () => {
  const before = await used()
  await start(maya, 5000)
  await start(tom, 5000)
  assert.equal(await used(), before + 10_000)
  const { id } = await read<{ id: string }>(await start(maya, 5000))
  assert.equal(await used(), before + 10_000)
  assert.equal((await maya.send(`media/${id}/parts/1`, 'PUT', randomBytes(5000))).status, 200)

  await app.env.DB.prepare('delete from media').run()
  assert.equal(await used(), before)
})

test('unfinished, wrong-sized and unsupported uploads never show up', async () => {
  assert.equal((await start(maya, 10, 'page.html', 'text/html')).status, 415)
  assert.equal((await start(maya, 10, 'logo.svg', 'image/svg+xml')).status, 415)
  assert.equal((await start(maya, 0)).status, 400)
  assert.equal((await start(maya, -5)).status, 400)
  assert.equal((await maya.send('media', 'POST')).status, 400)

  const { id } = await read<{ id: string }>(await start(maya, 100))
  assert.equal((await maya.send(`media/${id}/parts/1`, 'PUT', randomBytes(99))).status, 400)
  assert.equal((await maya.send(`media/${id}/parts/2`, 'PUT', randomBytes(100))).status, 404)
  assert.equal((await tom.send(`media/${id}/parts/1`, 'PUT', randomBytes(100))).status, 404)
  assert.equal((await maya.send(`media/${id}/complete`, 'POST', [])).status, 409)
  assert.equal((await list(maya)).items.length, 0)

  assert.equal((await maya.send(`media/${id}`, 'DELETE')).status, 200)
  assert.equal(await used(), 0)
})

test('an abandoned upload only holds its space until someone needs it', async () => {
  const { limit } = await read<{ limit: number }>(await owner.send('storage'))
  const { id } = await read<{ id: string }>(await start(maya, limit - 100))
  const leaveFor = (hours: number) =>
    app.env.DB.prepare('update media set createdAt = ? where id = ?').bind(Date.now() - hours * 3_600_000, id).run()
  const startAndStop = async (size: number) => {
    const res = await start(tom, size)
    if (res.status === 201) await tom.send(`media/${(await read<{ id: string }>(res)).id}`, 'DELETE')
    return res.status
  }

  await leaveFor(2)
  assert.equal(await startAndStop(100), 201)
  assert.equal((await maya.send(`media/${id}/parts/1`, 'PUT', randomBytes(5 * MB))).status, 200, 'it can carry on while there is room')
  assert.equal(await startAndStop(101), 507, 'a chunk shows it is still going')

  await leaveFor(2)
  assert.equal(await startAndStop(101), 201)
  assert.equal(await used(), 0)
})

test('uploads stop before storage starts to cost money', async () => {
  const { limit } = await read<{ limit: number }>(await owner.send('storage'))
  const claimed = await read<{ id: string }>(await start(maya, limit - 100))
  assert.equal((await start(tom, 101)).status, 507)
  const fits = await start(tom, 100)
  assert.equal(fits.status, 201)
  await tom.send(`media/${(await read<{ id: string }>(fits)).id}`, 'DELETE')

  await app.env.DB.prepare('update media set createdAt = createdAt - ? where id = ?').bind(8 * 86_400_000, claimed.id).run()
  assert.equal((await start(tom, 101)).status, 201, 'week-old unfinished uploads give their space back')
})

test('the admin can let uploads carry on past the free storage, and stop them again', async () => {
  const { limit } = await read<{ limit: number }>(await owner.send('storage'))
  const photo = await upload(maya, PNG, 'pixel.png', 'image/png')
  const claimed = await read<{ id: string }>(await start(maya, limit - (await used())))
  const viewStatus = async () => {
    const res = await tom.send(`media/${photo}/view`)
    await res.arrayBuffer()
    return res.status
  }
  const startAndStop = async () => {
    const res = await start(tom, 100)
    if (res.status === 201) await tom.send(`media/${(await read<{ id: string }>(res)).id}`, 'DELETE')
    return res.status
  }

  assert.equal((await tom.send('storage', 'PATCH', { unlimited: true })).status, 404, 'only the admin decides')
  assert.equal((await owner.send('storage', 'PATCH', { unlimited: 'yes' })).status, 400)
  assert.equal(await startAndStop(), 507)
  assert.equal(await viewStatus(), 404)

  assert.equal((await owner.send('storage', 'PATCH', { unlimited: true })).status, 200)
  assert.partialDeepStrictEqual(await read(await tom.send('storage')), { unlimited: true })
  assert.equal(await startAndStop(), 201)
  assert.equal(await viewStatus(), 200)

  assert.equal((await owner.send('storage', 'PATCH', { unlimited: false })).status, 200)
  assert.partialDeepStrictEqual(await read(await tom.send('storage')), { unlimited: false })
  assert.equal(await startAndStop(), 507)
  for (const id of [photo, claimed.id]) await maya.send(`media/${id}`, 'DELETE')
})

test('everything stays reachable past 1,000 photos', async () => {
  const insert = app.env.DB.prepare(
    "insert into media (id, ownerId, name, type, size, createdAt) values (?, ?, 'x.jpg', 'image/jpeg', 1, ?)",
  )
  await app.env.DB.batch(Array.from({ length: 1050 }, (_, i) => insert.bind(`bulk-${i}`, maya.id, 1000 + (i >> 2))))

  const seen = new Set<string>()
  let next: string | null = ''
  while (next !== null) {
    const page: List = await list(tom, next)
    page.items.forEach((item) => seen.add(item.id))
    next = page.next
  }
  assert.equal(seen.size, 1050)
})
