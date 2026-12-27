import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextBatch, SHARE_LIMIT } from '../src/batch.ts'

const items = (...sizes: number[]) => sizes.map((size) => ({ size }))

test('photos are shared in batches an iPhone can hold, and none are skipped', () => {
  assert.equal(nextBatch(items(1, 2, 3)).length, 3)
  assert.equal(nextBatch(items(SHARE_LIMIT - 1, 1, 1)).length, 2)
  assert.equal(nextBatch(items(SHARE_LIMIT + 1, 1)).length, 1, 'a huge video goes alone')
  assert.equal(nextBatch(items(1, SHARE_LIMIT + 1)).length, 1)
  assert.equal(nextBatch(items(...Array(250).fill(1))).length, 100)
  assert.equal(nextBatch([]).length, 0)
})
