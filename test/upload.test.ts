/// <reference types="node" />
import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { queueUp, uploadAll, type Upload } from '../src/api/upload.ts'

const PART_BYTES = 4

/** Stands in for the Worker, so the connection can drop at any request. */
let requests: string[]
let received: Map<string, string[]>
let finished: string[]
let dropAfter: number
let onServer: string[]

beforeEach(() => {
  requests = []
  received = new Map()
  finished = []
  dropAfter = Infinity
  onServer = []
})

mock.method(globalThis, 'setTimeout', (run: () => void) => setImmediate(run))
mock.method(globalThis, 'fetch', async (url: string, { method, body }: { method: string; body?: string | Blob }) => {
  if (requests.length >= dropAfter) throw new TypeError('Failed to fetch')
  const [, , , id, action, part] = url.split('/')
  requests.push([method, id, action, part].filter(Boolean).join(' '))
  if (!id) {
    const { name, type } = JSON.parse(body as string)
    if (type === 'text/html') return Response.json({ error: 'Not supported' }, { status: 415 })
    if (onServer.includes(name)) return Response.json({ id: name })
    received.set(name, [])
    return Response.json({ id: name, partBytes: PART_BYTES }, { status: 201 })
  }
  if (action === 'parts') received.get(id)![Number(part) - 1] = await (body as Blob).text()
  if (action === 'complete') finished.push(id)
  return Response.json({ part })
})

const file = (name: string, text: string, type = 'image/jpeg') => new File([text], name, { type })
const names = (uploads: Upload[]) => uploads.map((upload) => upload.file.name)
const nothing = () => {}

test('after losing signal, trying again carries on where each file stopped', async () => {
  dropAfter = 4
  const files = [file('a.jpg', '0123456789'), file('b.jpg', 'abcdefghij'), file('c.jpg', 'xyz')]
  const { unsent, refused } = await uploadAll(queueUp(files, null, []), nothing)
  assert.deepEqual(names(unsent).sort(), ['a.jpg', 'b.jpg', 'c.jpg'])
  assert.deepEqual(refused, [])

  dropAfter = Infinity
  const again = await uploadAll(unsent, nothing)
  assert.deepEqual(again, { unsent: [], refused: [], duplicates: 0 })
  assert.deepEqual(finished.sort(), ['a.jpg', 'b.jpg', 'c.jpg'])
  assert.deepEqual([...received.values()].map((parts) => parts.join('')).sort(), ['0123456789', 'abcdefghij', 'xyz'])
  const parts = requests.filter((request) => request.includes('parts'))
  assert.equal(parts.length, new Set(parts).size, 'no part is sent twice')
})

test("a file the site won't take doesn't hold up the others", async () => {
  const files = [file('page.html', 'x', 'text/html'), file('a.jpg', 'x'), file('b.jpg', 'x')]
  const { unsent, refused } = await uploadAll(queueUp(files, null, []), nothing)
  assert.deepEqual(refused, ['page.html: Not supported'])
  assert.deepEqual(unsent, [])
  assert.deepEqual(finished.sort(), ['a.jpg', 'b.jpg'])
})

test('files already on the site are counted, not sent', async () => {
  onServer = ['a.jpg']
  const { duplicates } = await uploadAll(queueUp([file('a.jpg', 'x'), file('b.jpg', 'x')], null, []), nothing)
  assert.equal(duplicates, 1)
  assert.deepEqual(finished, ['b.jpg'])
})

test('picking a file again reuses its half-finished upload and brings the rest along', () => {
  const [a, b] = queueUp([file('a.jpg', '0123456789'), file('b.jpg', 'x')], null, [])
  Object.assign(a, { id: 'a', partBytes: PART_BYTES, parts: ['etag'], sent: 4 })
  const fresh = file('a.jpg', '0123456789')
  const queued = queueUp([fresh, file('c.jpg', 'x')], null, [a, b])
  assert.deepEqual(names(queued), ['a.jpg', 'b.jpg', 'c.jpg'])
  assert.equal(queued[0].file, fresh, "a phone may have thrown away the first pick's file")
  assert.equal(queued[0].sent, 4)

  assert.equal(queueUp([fresh], 'beach', [a]).length, 2, 'another album is another upload')
})
