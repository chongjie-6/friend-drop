import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasView, sendsView } from '../src/utils/view.ts'

test('phone photos open as a lighter copy, unless that would lose something', () => {
  assert.ok(hasView({ type: 'image/jpeg', size: 5e6 }))
  assert.ok(hasView({ type: 'image/heic', size: 1e5 }), 'most phones and browsers need a JPEG of these')
  assert.ok(!hasView({ type: 'image/jpeg', size: 3e5 }), 'already light')
  assert.ok(!hasView({ type: 'image/gif', size: 5e6 }), 'a JPEG would stop it moving')
  assert.ok(!hasView({ type: 'image/png', size: 5e6 }), 'a JPEG would blur text in a screenshot')
  assert.ok(!hasView({ type: 'video/mp4', size: 5e6 }))
})

test("phones only send the lighter copies Cloudflare can't be left to make", () => {
  assert.ok(!sendsView({ type: 'image/jpeg', size: 5e6 }))
  assert.ok(sendsView({ type: 'image/jpeg', size: 25e6 }), 'too big for Cloudflare to convert')
  assert.ok(sendsView({ type: 'image/heic', size: 5e6 }), 'nobody else may be able to open these without one')
  assert.ok(!sendsView({ type: 'image/jpeg', size: 3e5 }), 'light enough already')
  assert.ok(!sendsView({ type: 'video/mp4', size: 25e6 }))
})
