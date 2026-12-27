/// <reference types="node" />
import assert from 'node:assert/strict'
import { beforeEach, mock, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { api, messageOf } from '../src/api/api.ts'
import { queueUp, uploadAll, type Upload } from '../src/api/upload.ts'

const PART_BYTES = 4

/** Stands in for the Worker, so the connection can drop at any request. */
let requests: string[]
let received: Map<string, string[]>
let finished: string[]
let dropAfter: number
let onServer: string[]
/** Gives one request a bad reply, or throws to lose it. */
let trouble: (request: string) => Response | undefined
/** Leaves a request waiting for a reply that never comes. */
let stuck: (request: string) => boolean
/** How long each request was given, in the order they were sent. */
let limits: number[]
/** How long each pause between tries would have been. */
let pauses: number[]
let sending: number
let mostAtOnce: number

beforeEach(() => {
  requests = []
  received = new Map()
  finished = []
  dropAfter = Infinity
  onServer = []
  trouble = () => undefined
  stuck = () => false
  limits = []
  pauses = []
  sending = 0
  mostAtOnce = 0
})

mock.method(globalThis, 'setTimeout', (run: () => void, wait: number) => {
  if (wait) pauses.push(wait)
  return setImmediate(run)
})
mock.method(AbortSignal, 'timeout', (limit: number) => {
  limits.push(limit)
  const timeout = new AbortController()
  sleep(20).then(() => timeout.abort(new DOMException('', 'TimeoutError')))
  return timeout.signal
})
type Init = { method: string; body?: string | Blob; signal: AbortSignal }
mock.method(globalThis, 'fetch', async (url: string, { method, body, signal }: Init) => {
  signal.throwIfAborted()
  if (requests.length >= dropAfter) throw new TypeError('Failed to fetch')
  const [, , , id, action, part] = url.split('/')
  const request = [method, id, action, part].filter(Boolean).join(' ')
  const reply = trouble(request)
  requests.push(request)
  if (reply) return reply
  if (stuck(request)) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  if (!id) {
    const { name, type } = JSON.parse(body as string)
    if (type === 'text/html') return Response.json({ error: 'Not supported' }, { status: 415 })
    if (onServer.includes(name)) return Response.json({ id: name })
    received.set(name, [])
    return Response.json({ id: name, partBytes: PART_BYTES }, { status: 201 })
  }
  if (action === 'parts') {
    mostAtOnce = Math.max(mostAtOnce, ++sending)
    received.get(id)![Number(part) - 1] = await (body as Blob).text()
    await new Promise((resolve) => setTimeout(resolve, 0))
    sending--
  }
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

test('four chunks go up at a time, from one video or shared between several', async () => {
  const text = '0123456789'.repeat(4)
  await uploadAll(queueUp([file('a.mov', text)], null, []), nothing)
  assert.equal(mostAtOnce, 4)
  assert.equal(received.get('a.mov')!.join(''), text)

  mostAtOnce = 0
  await uploadAll(queueUp(['b.mov', 'c.mov', 'd.mov', 'e.mov'].map((name) => file(name, text)), null, []), nothing)
  assert.equal(mostAtOnce, 4)
  assert.deepEqual(finished.sort(), ['a.mov', 'b.mov', 'c.mov', 'd.mov', 'e.mov'])
})

test('trying again fills in a lost chunk without resending the ones after it', async () => {
  trouble = (request) => {
    if (request === 'PUT a.mov parts 2') throw new TypeError('Failed to fetch')
    return undefined
  }
  const { unsent } = await uploadAll(queueUp([file('a.mov', '0123456789')], null, []), nothing)
  assert.deepEqual(Object.values(received.get('a.mov')!), ['0123', '89'])
  assert.equal(unsent[0].sent, 6)

  trouble = () => undefined
  requests = []
  await uploadAll(unsent, nothing)
  assert.deepEqual(requests.slice(0, 2), ['PUT a.mov parts 2', 'POST a.mov complete'])
  assert.equal(received.get('a.mov')!.join(''), '0123456789')
})

test('a refused chunk stops the rest of its file before the file is thrown away', async () => {
  let sendingWhenDeleted: number | undefined
  trouble = (request) => {
    if (request === 'DELETE a.mov') sendingWhenDeleted = sending
    return request === 'PUT a.mov parts 1' ? Response.json({ error: 'Bad chunk' }, { status: 400 }) : undefined
  }
  const { refused } = await uploadAll(queueUp([file('a.mov', '0123456789'.repeat(4))], null, []), nothing)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(refused, ['a.mov: Bad chunk'])
  assert.deepEqual(requests.slice(1), [
    'PUT a.mov parts 1',
    'PUT a.mov parts 2',
    'PUT a.mov parts 3',
    'PUT a.mov parts 4',
    'DELETE a.mov',
  ])
  assert.equal(sendingWhenDeleted, 0)
})

test('a chunk whose reply never comes is sent again, with longer to finish', async () => {
  stuck = (request) => request === 'PUT a.mov parts 2' && requests.filter((sent) => sent === request).length === 1
  await uploadAll(queueUp([file('a.mov', '0123456789')], null, []), nothing)
  assert.deepEqual(finished, ['a.mov'])
  assert.equal(received.get('a.mov')!.join(''), '0123456789')
  const again = requests.lastIndexOf('PUT a.mov parts 2')
  assert.equal(limits[again], 2 * limits[requests.indexOf('PUT a.mov parts 2')])
})

test('cancelling stops everything at once and frees the space', async () => {
  stuck = (request) => request.includes('parts')
  const cancel = new AbortController()
  const files = ['a', 'b', 'c', 'd', 'e'].map((name) => file(`${name}.mov`, '0123456789'))
  const uploading = uploadAll(queueUp(files, null, []), nothing, cancel.signal)
  await sleep(5)
  cancel.abort()
  assert.deepEqual(await uploading, { unsent: [], refused: [], duplicates: 0 })
  assert.deepEqual(pauses, [], 'no waiting around to retry')
  const deleted = requests.filter((request) => request.startsWith('DELETE')).sort()
  assert.deepEqual(deleted, ['a', 'b', 'c', 'd'].map((name) => `DELETE ${name}.mov`))
  assert.equal(requests.filter((request) => request === 'POST').length, 4, "the fifth never started")
})

test('a request nobody answers fails like a lost connection', async () => {
  stuck = () => true
  const error = await api('me').then(() => null, (error: unknown) => error)
  assert.equal(messageOf(error), "Can't connect. Check your internet and try again.")
  assert.deepEqual(limits, [30_000])
})

test('being signed out partway keeps what was sent, ready to carry on', async () => {
  trouble = (request) =>
    request === 'PUT a.mov parts 3' ? Response.json({ error: 'Sign in first' }, { status: 401 }) : undefined
  const { unsent, refused } = await uploadAll(queueUp([file('a.mov', '0123456789')], null, []), nothing)
  assert.deepEqual(refused, [])
  assert.equal(requests.filter((request) => request === 'PUT a.mov parts 3').length, 1, "retrying won't sign anyone in")

  trouble = () => undefined
  requests = []
  assert.deepEqual((await uploadAll(unsent, nothing)).unsent, [])
  assert.deepEqual(requests.slice(0, 2), ['PUT a.mov parts 3', 'POST a.mov complete'])
})

test('an upload the site has lost starts again from the beginning', async () => {
  for (const [request, status] of [['PUT a.mov parts 2', 404], ['POST a.mov complete', 409]] as const) {
    trouble = (sent) => (sent === request ? Response.json({ error: 'Lost' }, { status }) : undefined)
    const { unsent, refused } = await uploadAll(queueUp([file('a.mov', '0123456789')], null, []), nothing)
    assert.deepEqual(refused, [], request)
    assert.equal(unsent[0].sent, 0)

    trouble = () => undefined
    requests = []
    assert.deepEqual((await uploadAll(unsent, nothing)).unsent, [])
    assert.deepEqual(requests, ['POST', ...[1, 2, 3].map((part) => `PUT a.mov parts ${part}`), 'POST a.mov complete'])
  }
})

test('an album deleted before its photo was sent is refused, not tried forever', async () => {
  trouble = (request) => (request === 'POST' ? Response.json({ error: 'That album was deleted' }, { status: 404 }) : undefined)
  const { unsent, refused } = await uploadAll(queueUp([file('a.jpg', 'x')], 'beach', []), nothing)
  assert.deepEqual(refused, ['a.jpg: That album was deleted'])
  assert.deepEqual(unsent, [])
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

test('different photos with the same name and size are all kept when picked together', () => {
  const pick = () => queueUp([file('image.jpg', 'aa'), file('image.jpg', 'bb'), file('image.jpg', 'cc')], null, [])
  assert.deepEqual(names(pick()), ['image.jpg', 'image (2).jpg', 'image (3).jpg'])
  assert.equal(pick()[1].file.type, 'image/jpeg')
  assert.deepEqual(names(queueUp([file('clip', 'a'), file('clip', 'b')], null, [])), ['clip', 'clip (2)'])

  const again = queueUp([file('image.jpg', 'aa'), file('image.jpg', 'bb'), file('image.jpg', 'cc')], null, pick())
  assert.deepEqual(names(again), ['image.jpg', 'image (2).jpg', 'image (3).jpg'], 'picking them again adds nothing')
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
