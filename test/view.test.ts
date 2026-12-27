import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasView } from '../src/view.ts'

test('phone photos open as a lighter copy, unless that would lose something', () => {
  assert.ok(hasView({ type: 'image/jpeg', size: 5e6 }))
  assert.ok(hasView({ type: 'image/heic', size: 1e5 }), 'most phones and browsers need a JPEG of these')
  assert.ok(!hasView({ type: 'image/jpeg', size: 3e5 }), 'already light')
  assert.ok(!hasView({ type: 'image/gif', size: 5e6 }), 'a JPEG would stop it moving')
  assert.ok(!hasView({ type: 'image/png', size: 5e6 }), 'a JPEG would blur text in a screenshot')
  assert.ok(!hasView({ type: 'video/mp4', size: 5e6 }))
})
