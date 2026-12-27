/// <reference types="node" />
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import type { Media } from '../src/api/api.ts'
import { deleteAll, deleteItem, nextBatch, SHARE_LIMIT } from '../src/utils/batch.ts'
import { share } from '../src/utils/save.ts'

const items = (...sizes: number[]) => sizes.map((size) => ({ size }))

test('photos are shared in batches an iPhone can hold, and none are skipped', () => {
  assert.equal(nextBatch(items(1, 2, 3)).length, 3)
  assert.equal(nextBatch(items(SHARE_LIMIT - 1, 1, 1)).length, 2)
  assert.equal(nextBatch(items(SHARE_LIMIT + 1, 1)).length, 1, 'a huge video goes alone')
  assert.equal(nextBatch(items(1, SHARE_LIMIT + 1)).length, 1)
  assert.equal(nextBatch(items(...Array(250).fill(1))).length, 100)
  assert.equal(nextBatch([]).length, 0)
})

test('deleting a selection skips what is already gone, and stops when the connection drops', async () => {
  const online = new Set(['gone', ...Array.from({ length: 12 }, (_, i) => `${i}`)])
  const asked: string[] = []
  mock.method(globalThis, 'fetch', async (url: string, { method }: { method: string }) => {
    const id = url.split('/').at(-1)!
    asked.push(`${method} ${id}`)
    if (!online.has(id)) throw new TypeError('Failed to fetch')
    return id === 'gone' ? Response.json({ error: 'Not found' }, { status: 404 }) : Response.json({ id })
  })
  const run = async (ids: string[], signal = new AbortController().signal) => {
    const deleted: string[] = []
    const error = await deleteAll(ids.map((id) => ({ id })), signal, (items) => {
      deleted.push(...items.map((item) => item.id))
    }).catch((error) => error)
    return { deleted, error }
  }

  const all = [...online]
  assert.deepEqual(await run(all), { deleted: all, error: undefined })
  assert.deepEqual(asked, all.map((id) => `DELETE ${id}`))

  online.delete('3')
  const { deleted, error } = await run(all)
  assert.deepEqual(deleted, all.slice(0, 10).filter((id) => id !== '3'), 'only what really went')
  assert.ok(error instanceof TypeError)

  assert.deepEqual(await run(all, AbortSignal.abort()), { deleted: [], error: undefined }, 'cancelled')
})

test('deleting one photo that someone else already deleted is not an error', async () => {
  let status = 404
  mock.method(globalThis, 'fetch', async () => Response.json({ error: 'Not found' }, { status }))
  await deleteItem({ id: 'gone' })
  status = 500
  await assert.rejects(deleteItem({ id: 'a' }))
})

test('photos only count as saved once the share sheet takes them', async () => {
  const marked: string[] = []
  mock.method(globalThis, 'fetch', async (_url: string, { body }: { body: string }) => {
    marked.push(...JSON.parse(body))
    return Response.json({ saved: true })
  })
  const shareWith = (sheet: () => Promise<void>) => {
    Object.defineProperty(navigator, 'share', { value: sheet, configurable: true })
    return share([{ id: 'a' } as Media], [])
  }
  const refuse = (name: string) => () => Promise.reject(new DOMException('', name))

  assert.equal(await shareWith(refuse('AbortError')), false, 'closed without saving')
  assert.equal(await shareWith(refuse('NotAllowedError')), false, 'needs another tap')
  await assert.rejects(shareWith(refuse('DataError')))
  assert.deepEqual(marked, [])

  assert.equal(await shareWith(() => Promise.resolve()), true)
  assert.deepEqual(marked, ['a'])
})
