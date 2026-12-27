/// <reference types="node" />
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { deleteAll, nextBatch, SHARE_LIMIT } from '../src/batch.ts'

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
