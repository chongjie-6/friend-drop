import { error, type Viewer } from './http.ts'

export async function handleAlbums(request: Request, url: URL, env: Env, viewer: Viewer) {
  const id = url.pathname.split('/')[3]

  if (!id && request.method === 'GET') {
    const { results } = await env.DB.prepare(
      `select id, name, ownerId, coverId as chosenId, coalesce(
         (select media.id from media where media.id = album.coverId and media.albumId = album.id),
         (select media.id from media where media.albumId = album.id and media.uploadId is null
          order by media.createdAt desc, media.id desc limit 1)
       ) as coverId
       from album order by createdAt desc`,
    ).all()
    return Response.json(results)
  }

  if (!id && request.method === 'POST') {
    const name = nameIn(await readBody(request))
    if (!name) return error('Give the album a name under 80 characters', 400)
    const album = { id: crypto.randomUUID(), name, ownerId: viewer.id, coverId: null, chosenId: null }
    await env.DB.prepare('insert into album (id, name, ownerId, createdAt) values (?, ?, ?, ?)')
      .bind(album.id, name, viewer.id, Date.now())
      .run()
    return Response.json(album, { status: 201 })
  }

  const album = id && (await env.DB.prepare('select ownerId from album where id = ?').bind(id).first<{ ownerId: string }>())
  if (!album || !(album.ownerId === viewer.id || viewer.isAdmin)) return error('Not found', 404)

  if (request.method === 'PATCH') {
    const body = await readBody(request)
    if (body?.coverId !== undefined) return chooseCover(env, id, body.coverId)
    const name = nameIn(body)
    if (!name) return error('Give the album a name under 80 characters', 400)
    await env.DB.prepare('update album set name = ? where id = ?').bind(name, id).run()
    return Response.json({ id, name })
  }
  if (request.method === 'DELETE') {
    if (!viewer.isAdmin) return error('Only the admin can delete albums', 403)
    await env.DB.prepare('delete from album where id = ?').bind(id).run()
    return Response.json({ id })
  }
  return error('Not found', 404)
}

async function chooseCover(env: Env, id: string, coverId: unknown) {
  const { meta } = await env.DB.prepare(
    `update album set coverId = ?1 where id = ?2
       and exists (select 1 from media where id = ?1 and albumId = ?2 and uploadId is null)`,
  )
    .bind(String(coverId), id)
    .run()
  return meta.changes ? Response.json({ id, coverId }) : error("That isn't in this album any more", 404)
}

type Body = { name?: unknown; coverId?: unknown } | null

const readBody = (request: Request) => request.json<Body>().catch(() => null)

function nameIn(body: Body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  return name.length <= 80 ? name : ''
}

export const albumExists = async (env: Env, id: string) =>
  (await env.DB.prepare('select 1 from album where id = ?').bind(id).first()) !== null
