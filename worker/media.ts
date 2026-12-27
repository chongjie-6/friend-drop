import { error, type Viewer } from './http.ts'

const TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/3gpp',
]
const PART_BYTES = 5 * 1024 * 1024
const THUMB_BYTES = 1024 * 1024
const PAGE = 60
const WEEK = 7 * 24 * 60 * 60 * 1000

/** Kept under R2's free 10 GB so a full library never becomes a bill. */
export const STORAGE_BYTES = 9.5e9

type Media = {
  id: string
  ownerId: string
  name: string
  type: string
  size: number
  uploadId: string | null
  createdAt: number
}

const originalKey = (id: string) => `original/${id}`
const thumbKey = (id: string) => `thumb/${id}`

export async function handleMedia(request: Request, url: URL, env: Env, viewer: Viewer) {
  const [id, action, part] = url.pathname.split('/').slice(3)
  const route = `${request.method} ${action ?? ''}`

  if (!id) {
    if (request.method === 'GET') return list(url, env)
    if (request.method === 'POST') return startUpload(request, env, viewer)
    return error('Not found', 404)
  }
  if (route === 'GET original') return serve(request, url, env, originalKey(id))
  if (route === 'GET thumb') return serve(request, url, env, thumbKey(id))

  const media = await env.DB.prepare('select * from media where id = ?').bind(id).first<Media>()
  if (!media || !(media.ownerId === viewer.id || viewer.isAdmin)) return error('Not found', 404)

  if (route === 'PUT parts') return uploadPart(request, env, media, Number(part))
  if (route === 'POST complete') return completeUpload(request, env, media)
  if (route === 'PUT thumb') return saveThumb(request, env, media)
  if (route === 'DELETE ') return remove(env, media)
  return error('Not found', 404)
}

async function list(url: URL, env: Env) {
  const [createdAt, id] = (url.searchParams.get('before') ?? `${Number.MAX_SAFE_INTEGER}_`).split('_')
  const { results } = await env.DB.prepare(
    `select media.id, media.name, media.type, media.size, media.createdAt, media.ownerId, user.name as ownerName
     from media join user on user.id = media.ownerId
     where media.uploadId is null and (media.createdAt, media.id) < (?, ?)
     order by media.createdAt desc, media.id desc limit ?`,
  )
    .bind(Number(createdAt), id ?? '', PAGE)
    .all<Media>()
  const last = results.length === PAGE ? results[PAGE - 1] : null
  return Response.json({ items: results, next: last && `${last.createdAt}_${last.id}` })
}

async function startUpload(request: Request, env: Env, viewer: Viewer) {
  const body = await request.json<Partial<Record<'name' | 'type' | 'size', unknown>>>().catch(() => null)
  const { name, type, size } = body ?? {}
  if (typeof name !== 'string' || !name || name.length > 255) return error('That file needs a shorter name', 400)
  if (typeof type !== 'string' || !TYPES.includes(type)) return error("That kind of file isn't supported", 415)
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) return error('That file is empty', 400)

  const id = crypto.randomUUID()
  const now = Date.now()
  const upload = await env.BUCKET.createMultipartUpload(originalKey(id), {
    httpMetadata: { contentType: type, contentDisposition: `attachment; filename*=UTF-8''${encodeRfc8187(name)}` },
  })
  // R2 drops unfinished uploads after a week, so rows that old hold space for nothing.
  const [, { meta }] = await env.DB.batch([
    env.DB.prepare('delete from media where uploadId is not null and createdAt < ?').bind(now - WEEK),
    env.DB.prepare(
      `insert into media (id, ownerId, name, type, size, uploadId, createdAt)
       select ?, ?, ?, ?, ?, ?, ? where (select bytes from storage) + ? <= ?`,
    ).bind(id, viewer.id, name, type, size, upload.uploadId, now, size, STORAGE_BYTES),
  ])
  if (!meta.changes) {
    await upload.abort()
    return error('Storage is full. Delete something to make room.', 507)
  }
  return Response.json({ id, partBytes: PART_BYTES }, { status: 201 })
}

async function uploadPart(request: Request, env: Env, media: Media, part: number) {
  const count = Math.ceil(media.size / PART_BYTES)
  if (!media.uploadId || !Number.isInteger(part) || part < 1 || part > count) return error('Not found', 404)
  const expected = part < count ? PART_BYTES : media.size - PART_BYTES * (count - 1)
  if (!request.body || Number(request.headers.get('content-length')) !== expected) {
    return error('Part of the file went missing. Try again.', 400)
  }
  const { etag } = await env.BUCKET.resumeMultipartUpload(originalKey(media.id), media.uploadId).uploadPart(
    part,
    request.body,
  )
  return Response.json({ partNumber: part, etag })
}

async function completeUpload(request: Request, env: Env, media: Media) {
  if (!media.uploadId) return Response.json({ id: media.id })
  const parts = await request.json<R2UploadedPart[]>().catch(() => null)
  if (!Array.isArray(parts)) return error('Send the list of parts', 400)

  // If an earlier try finished but its reply got lost, the file is already there.
  const object = await env.BUCKET.resumeMultipartUpload(originalKey(media.id), media.uploadId)
    .complete(parts)
    .catch(() => env.BUCKET.head(originalKey(media.id)))
  if (object?.size !== media.size) return error("The upload didn't finish. Try again.", 409)

  await env.DB.prepare('update media set uploadId = null where id = ?').bind(media.id).run()
  return Response.json({ id: media.id })
}

async function saveThumb(request: Request, env: Env, media: Media) {
  const size = Number(request.headers.get('content-length'))
  if (request.headers.get('content-type') !== 'image/jpeg') return error('Thumbnails must be JPEG', 415)
  if (!request.body || !(size > 0 && size <= THUMB_BYTES)) return error('That thumbnail is too big', 413)
  await env.BUCKET.put(thumbKey(media.id), request.body, { httpMetadata: { contentType: 'image/jpeg' } })
  await env.DB.prepare('update media set extraBytes = ? where id = ?').bind(size, media.id).run()
  return Response.json({ id: media.id })
}

async function remove(env: Env, media: Media) {
  if (media.uploadId) {
    await env.BUCKET.resumeMultipartUpload(originalKey(media.id), media.uploadId)
      .abort()
      .catch(() => {})
  }
  await env.BUCKET.delete([originalKey(media.id), thumbKey(media.id)])
  await env.DB.prepare('delete from media where id = ?').bind(media.id).run()
  return Response.json({ id: media.id })
}

/** Serves a stored file, honouring the byte ranges iPhones insist on for video. */
async function serve(request: Request, url: URL, env: Env, key: string) {
  const [ranged, from, to] = request.headers.get('range')?.match(/^bytes=(?=.*\d)(\d*)-(\d*)$/) ?? []
  const range = from
    ? { offset: Number(from), length: to ? Number(to) - Number(from) + 1 : undefined }
    : { suffix: Number(to) }
  const object = await env.BUCKET.get(key, { range: ranged ? range : undefined, onlyIf: request.headers }).catch(
    () => null,
  )
  const start = from ? Number(from) : Math.max(0, (object?.size ?? 0) - Number(to))
  if (!object || (ranged && start >= object.size)) {
    const exists = object ?? (ranged && (await env.BUCKET.head(key)))
    return exists ? error("That part of the file doesn't exist", 416) : error('Not found', 404)
  }

  const headers = new Headers({
    etag: object.httpEtag,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  })
  object.writeHttpMetadata(headers)
  if (!url.searchParams.has('download')) headers.delete('content-disposition')
  if (!('body' in object)) return new Response(null, { status: 304, headers })
  if (!ranged) return new Response(object.body, { headers })

  const end = from && to ? Math.min(Number(to), object.size - 1) : object.size - 1
  headers.set('content-range', `bytes ${start}-${end}/${object.size}`)
  return new Response(object.body, { status: 206, headers })
}

const encodeRfc8187 = (name: string) =>
  encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
