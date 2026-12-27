import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { handleMedia } from '../worker/media.ts'
import { startApp } from './helpers.ts'

const PHOTOS = 1000
const FRIENDS = 5
const MONTH = 30 * 24 * 60 * 60 * 1000

let app: Awaited<ReturnType<typeof startApp>>
let maya: Awaited<ReturnType<typeof app.signIn>>
before(async () => {
  app = await startApp()
  maya = await app.signIn('maya@example.com', { approved: true })
  for (let i = 0; i < FRIENDS; i++) await app.signIn(`friend${i}@example.com`, { approved: true })
  await app.env.DB.prepare(
    `with recursive n(i) as (select 1 union all select i + 1 from n where i < ?)
     insert into media (id, ownerId, name, type, size, createdAt)
     select 'photo-' || i, ?, i || '.jpg', 'image/jpeg', 1000, ? + i from n`,
  )
    .bind(PHOTOS, maya.id, Date.now() - MONTH)
    .run()
  await app.env.DB.prepare('insert into saved select user.id, media.id from user, media').run()
})
after(() => app.close())

// D1's free plan stops the whole site for the day after five million rows read.
test("deleting a photo doesn't read what everyone has saved", async () => {
  const { meta } = await app.env.DB.prepare('delete from media where id = ?').bind('photo-5').run()
  assert.ok(meta.rows_read < 100, `read ${meta.rows_read} rows`)
})

test("starting an upload doesn't read every older photo", async () => {
  let read = 0
  const DB = {
    prepare: (sql: string) => app.env.DB.prepare(sql),
    async batch(statements: D1PreparedStatement[]) {
      const results = await app.env.DB.batch(statements)
      for (const { meta } of results) read += meta.rows_read
      return results
    },
  }
  const url = new URL('https://example.com/api/media')
  const body = JSON.stringify({ name: 'new.jpg', type: 'image/jpeg', size: 10 })
  const res = await handleMedia(
    new Request(url, { method: 'POST', body }),
    url,
    { ...app.env, DB } as unknown as Env,
    {} as ExecutionContext,
    { id: maya.id, isAdmin: false },
  )
  assert.equal(res.status, 201)
  assert.ok(read < 100, `read ${read} rows`)
})
