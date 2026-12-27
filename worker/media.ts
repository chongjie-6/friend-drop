import { mayEdit } from '../src/utils/access.ts'
import { CONVERTIBLE, hasView, isHeic, sendsView, THUMB_PIXELS, VIEW_PIXELS } from '../src/utils/view.ts'
import { albumExists } from './albums.ts'
import { error, readBody, type Viewer } from './http.ts'

const TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/heic',
  'image/heif',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/3gpp',
]
const PART_BYTES = 5 * 1024 * 1024
/** Cloudflare can't take a still from anything bigger. */
const MAX_VIDEO_BYTES = 100e6
const PAGE = 60
const HOUR = 60 * 60 * 1000
const WEEK = 7 * 24 * HOUR

/** Copies kept beside each original: square thumbnails, and lighter versions to open full screen. */
const COPIES = {
  thumb: {
    maxBytes: 1024 * 1024,
    transform: { width: THUMB_PIXELS, height: THUMB_PIXELS, fit: 'cover' },
    format: 'image/jpeg',
  },
  view: {
    maxBytes: 10 * 1024 * 1024,
    transform: { width: VIEW_PIXELS, height: VIEW_PIXELS, fit: 'scale-down' },
    format: 'image/webp',
  },
} satisfies Record<string, { maxBytes: number; transform: ImageTransform; format: ImageOutputOptions['format'] }>

type Copy = keyof typeof COPIES

/** Kept under R2's free 10 GB so a full library never becomes a bill, unless the admin turns the limit off. */
export const STORAGE_BYTES = 9.5e9

type Media = {
  id: string
  ownerId: string
  name: string
  type: string
  size: number
  uploadId: string | null
  /** While it's still uploading, when its last chunk was sent. */
  createdAt: number
}

const originalKey = (id: string) => `original/${id}`
const copyKey = (id: string, copy: Copy) => `${copy}/${id}`
const isCopy = (action: string): action is Copy => Object.hasOwn(COPIES, action)

export async function handleMedia(request: Request, url: URL, env: Env, ctx: ExecutionContext, viewer: Viewer) {
  const [id, action, part] = url.pathname.split('/').slice(3)
  const route = `${request.method} ${action ?? ''}`

  if (!id) {
    switch (request.method) {
      case 'GET':
        return list(url, env, viewer)
      case 'POST':
        return startUpload(request, env, viewer)
      default:
        return error('Not found', 404)
    }
  }
  if (id === 'saved' && request.method === 'POST') return receiveSaved(request, env, viewer)
  if (route === 'GET original') return serveOriginal(request, url, env, ctx, viewer, id)
  if (request.method === 'GET' && isCopy(action)) return serveCopy(request, url, env, id, action)

  const media = await env.DB.prepare('select * from media where id = ?').bind(id).first<Media>()
  if (!media || !mayEdit(viewer, media)) return error('Not found', 404)

  if (request.method === 'PUT' && isCopy(action)) return receiveCopy(request, env, media, action)
  switch (route) {
    case 'PUT parts':
      return uploadPart(request, env, media, Number(part))
    case 'POST complete':
      return completeUpload(request, env, ctx, media)
    case 'DELETE ':
      return remove(env, media)
    default:
      return error('Not found', 404)
  }
}

/** Ignores anything that has been deleted since. */
const markSaved = (env: Env, viewer: Viewer, ids: unknown[]) =>
  env.DB.prepare(
    'insert or ignore into saved (userId, mediaId) select ?, id from media where id in (select value from json_each(?))',
  )
    .bind(viewer.id, JSON.stringify(ids))
    .run()

async function receiveSaved(request: Request, env: Env, viewer: Viewer) {
  const ids = await readBody(request)
  if (!Array.isArray(ids)) return error('Send the list of saved items', 400)
  await markSaved(env, viewer, ids)
  return Response.json({ saved: true })
}

async function list(url: URL, env: Env, viewer: Viewer) {
  const [createdAt, id] = (url.searchParams.get('before') ?? `${Number.MAX_SAFE_INTEGER}_`).split('_')
  const album = url.searchParams.get('album')
  const { results } = await env.DB.prepare(
    `select media.id, media.name, media.type, media.size, media.createdAt, media.ownerId, media.albumId,
       user.name as ownerName,
       exists (select 1 from saved where saved.userId = ? and saved.mediaId = media.id) as saved
     from media join user on user.id = media.ownerId
     where media.uploadId is null and (media.createdAt, media.id) < (?, ?) ${album ? 'and media.albumId = ?' : ''}
     order by media.createdAt desc, media.id desc limit ?`,
  )
    .bind(viewer.id, Number(createdAt), id ?? '', ...(album ? [album] : []), PAGE)
    .all<Media & { saved: number }>()
  const last = results.length === PAGE ? results[PAGE - 1] : null
  const items = results.map((item) => ({ ...item, saved: Boolean(item.saved) }))
  return Response.json({ items, next: last && `${last.createdAt}_${last.id}` })
}

async function startUpload(request: Request, env: Env, viewer: Viewer) {
  const body = await readBody<Partial<Record<'name' | 'type' | 'size' | 'albumId', unknown>>>(request)
  const { name, type, size, albumId = null } = body ?? {}
  if (typeof name !== 'string' || !name || name.length > 255) return error('That file needs a shorter name', 400)
  if (typeof type !== 'string' || !TYPES.includes(type)) return error("That kind of file isn't supported", 415)
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) return error('That file is empty', 400)
  if (!(await isAlbum(env, albumId))) return error('That album was deleted', 404)

  // An album can't be missing a file its owner just picked for it, so a loose one moves in.
  const existing = await env.DB.prepare(
    `update media set albumId = coalesce(?1, albumId) where id = (
       select id from media where ownerId = ?2 and name = ?3 and size = ?4 and uploadId is null
         and (?1 is null or albumId is null or albumId = ?1)
       order by albumId is null limit 1
     ) returning id`,
  )
    .bind(albumId, viewer.id, name, size)
    .first<string>('id')
  if (existing) return Response.json({ id: existing })

  const id = crypto.randomUUID()
  const now = Date.now()
  const upload = await env.BUCKET.createMultipartUpload(originalKey(id), {
    httpMetadata: { contentType: type, contentDisposition: `attachment; filename*=UTF-8''${encodeRfc8187(name)}` },
  })
  // Unfinished uploads can carry on until R2 drops them after a week, unless their owner starts over or an idle one
  // is taking up space that's needed now.
  const [{ results: abandoned }, { meta }] = await env.DB.batch<Media>([
    env.DB.prepare(
      `delete from media indexed by media_unfinished_idx where uploadId is not null
         and (createdAt < (select iif(bytes + ? > ? and not unlimited, ?, ?) from storage)
           or (ownerId = ? and name = ? and size = ? and albumId is ?)) returning id, uploadId`,
    ).bind(size, STORAGE_BYTES, now - HOUR, now - WEEK, viewer.id, name, size, albumId),
    env.DB.prepare(
      `insert into media (id, ownerId, name, type, size, uploadId, createdAt, albumId)
       select ?, ?, ?, ?, ?, ?, ?, ? where (select unlimited or bytes + ? <= ? from storage)`,
    ).bind(id, viewer.id, name, type, size, upload.uploadId, now, albumId, size, STORAGE_BYTES),
  ])
  await Promise.all(abandoned.map((media) => abort(env, media)))
  if (!meta.changes) {
    await upload.abort()
    return error('Storage is full. Delete something to make room.', 507)
  }
  return Response.json({ id, partBytes: PART_BYTES }, { status: 201 })
}

const partsIn = (media: Media) => Math.ceil(media.size / PART_BYTES)

async function uploadPart(request: Request, env: Env, media: Media, part: number) {
  const count = partsIn(media)
  if (!media.uploadId || !Number.isInteger(part) || part < 1 || part > count) return error('Not found', 404)
  const expected = part < count ? PART_BYTES : media.size - PART_BYTES * (count - 1)
  if (!request.body || Number(request.headers.get('content-length')) !== expected) {
    return error('Part of the file went missing. Try again.', 400)
  }
  const [{ etag }] = await Promise.all([
    env.BUCKET.resumeMultipartUpload(originalKey(media.id), media.uploadId).uploadPart(part, request.body),
    env.DB.prepare('update media set createdAt = ? where id = ?').bind(Date.now(), media.id).run(),
  ])
  return Response.json({ partNumber: part, etag })
}

async function completeUpload(request: Request, env: Env, ctx: ExecutionContext, media: Media) {
  if (!media.uploadId) return Response.json({ id: media.id })
  const parts = await readBody<R2UploadedPart[]>(request)
  if (!Array.isArray(parts)) return error('Send the list of parts', 400)
  if (parts.length !== partsIn(media)) return error("The upload didn't finish. Try again.", 409)

  const object = await env.BUCKET.resumeMultipartUpload(originalKey(media.id), media.uploadId)
    .complete(parts)
    .catch(async (e) => {
      // If an earlier try finished but its reply got lost, the file is already there.
      const finished = await env.BUCKET.head(originalKey(media.id))
      if (finished) return finished
      throw e
    })
  if (object.size !== media.size) return error("The upload didn't finish. Try again.", 409)

  await env.DB.prepare('update media set uploadId = null where id = ?').bind(media.id).run()
  if (hasView(media) && !sendsView(media)) ctx.waitUntil(makeCopy(env, media.id, 'view'))
  return Response.json({ id: media.id })
}

async function receiveCopy(request: Request, env: Env, media: Media, copy: Copy) {
  const size = Number(request.headers.get('content-length'))
  const type = request.headers.get('content-type')
  // iPhone browsers can't make WebP, so phones send JPEG.
  if (type !== 'image/jpeg') return error('Copies must be JPEG', 415)
  if (!(size > 0 && size <= COPIES[copy].maxBytes)) return error('That copy is too big', 413)
  await saveCopy(env, media.id, copy, await request.arrayBuffer(), type)
  return Response.json({ id: media.id })
}

async function saveCopy(env: Env, id: string, copy: Copy, image: ArrayBuffer, contentType: string) {
  const replaced = await env.BUCKET.head(copyKey(id, copy))
  await env.BUCKET.put(copyKey(id, copy), image, { httpMetadata: { contentType } })
  const { meta } = await env.DB.prepare('update media set extraBytes = extraBytes + ? where id = ?')
    .bind(image.byteLength - (replaced?.size ?? 0), id)
    .run()
  if (!meta.changes) await env.BUCKET.delete(copyKey(id, copy))
}

/** Marks a download as saved once its last byte has gone, since a dropped connection leaves nothing usable. */
async function serveOriginal(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext,
  viewer: Viewer,
  id: string,
) {
  const file = await serve(request, url, env, originalKey(id))
  const [, last, size] = file.headers.get('content-range')?.match(/-(\d+)\/(\d+)$/) ?? []
  const reachesEnd = !last || Number(last) === Number(size) - 1
  if (!file.ok || !file.body || !url.searchParams.has('download') || !reachesEnd) return file

  const { readable, writable } = new FixedLengthStream(Number(file.headers.get('content-length')))
  ctx.waitUntil(file.body.pipeTo(writable).then(() => markSaved(env, viewer, [id]), () => {}))
  return new Response(readable, file)
}

/** Serves a copy, first making it if that hasn't happened yet. */
async function serveCopy(request: Request, url: URL, env: Env, id: string, copy: Copy) {
  const saved = await serve(request, url, env, copyKey(id, copy))
  if (saved.status !== 404 || !(await makeCopy(env, id, copy))) return saved
  return serve(request, url, env, copyKey(id, copy))
}

/** Has Cloudflare make a copy from the original. Resolves to false if it can't. */
async function makeCopy(env: Env, id: string, copy: Copy) {
  const original = await env.BUCKET.get(originalKey(id))
  const type = original?.httpMetadata?.contentType ?? ''
  const isVideo = type.startsWith('video/')
  if (!original || original.size > (isVideo ? MAX_VIDEO_BYTES : CONVERTIBLE)) return false
  if (isVideo && copy === 'view') return false
  // Only HEIC photos need a view copy to be seen at all, so the rest go without once storage is full.
  if (copy === 'view' && !isHeic(type) && (await isFull(env))) return false
  try {
    const { transform, format } = COPIES[copy]
    const result = isVideo
      ? env.MEDIA.input(original.body).transform(transform).output({ mode: 'frame', time: '0s', format: 'jpg' })
      : await env.IMAGES.input(original.body).transform(transform).output({ format, quality: 80 })
    const response = await result.response()
    await saveCopy(env, id, copy, await response.arrayBuffer(), format)
    return true
  } catch (e) {
    console.error(`Couldn't make the ${copy} for ${id}`, e)
    return false
  }
}

const isFull = async (env: Env) =>
  (await env.DB.prepare('select bytes >= ? and not unlimited as full from storage').bind(STORAGE_BYTES).first('full')) === 1

/** Null counts, since it means "not in an album". */
const isAlbum = async (env: Env, id: unknown): Promise<boolean> =>
  id === null || (typeof id === 'string' && (await albumExists(env, id)))

async function abort(env: Env, { id, uploadId }: Pick<Media, 'id' | 'uploadId'>) {
  if (!uploadId) return
  await env.BUCKET.resumeMultipartUpload(originalKey(id), uploadId)
    .abort()
    .catch(() => {})
}

async function remove(env: Env, media: Media) {
  await abort(env, media)
  await env.BUCKET.delete(originalKey(media.id))
  await env.DB.prepare('delete from media where id = ?').bind(media.id).run()
  // Copies go last, since one may still have been on its way while the row was there.
  await env.BUCKET.delete([copyKey(media.id, 'thumb'), copyKey(media.id, 'view')])
  return Response.json({ id: media.id })
}

/** Serves a stored file, honouring the byte ranges iPhones insist on for video. */
async function serve(request: Request, url: URL, env: Env, key: string) {
  const [ranged, from, to] = request.headers.get('range')?.match(/^bytes=(?=.*\d)(\d*)-(\d*)$/) ?? []
  const range = from
    ? { offset: Number(from), length: to ? Number(to) - Number(from) + 1 : undefined }
    : { suffix: Number(to) }
  const startIn = (size: number) => (from ? Number(from) : Math.max(0, size - Number(to)))
  const isOutside = (size: number) =>
    ranged !== undefined && (startIn(size) >= size || (from !== '' && to !== '' && Number(to) < Number(from)))
  const object = await env.BUCKET.get(key, { range: ranged ? range : undefined, onlyIf: request.headers }).catch(
    async (e) => {
      // R2 fails the same way for a range outside the file as when it's having trouble.
      const file = await env.BUCKET.head(key)
      if (file && isOutside(file.size)) return file
      throw e
    },
  )
  if (!object) return error('Not found', 404)
  if (isOutside(object.size)) return error("That part of the file doesn't exist", 416)

  const isDownload = url.searchParams.has('download')
  const headers = new Headers({
    etag: object.httpEtag,
    'accept-ranges': 'bytes',
    // A download answered from the browser's cache would never be marked as saved.
    'cache-control': isDownload ? 'no-store' : 'private, max-age=31536000, immutable',
    'x-content-type-options': 'nosniff',
  })
  object.writeHttpMetadata(headers)
  if (!isDownload) headers.delete('content-disposition')
  if (!('body' in object)) return new Response(null, { status: 304, headers })
  const start = ranged ? startIn(object.size) : 0
  const end = from && to ? Math.min(Number(to), object.size - 1) : object.size - 1
  headers.set('content-length', String(end - start + 1))
  if (!ranged) return new Response(object.body, { headers })

  headers.set('content-range', `bytes ${start}-${end}/${object.size}`)
  return new Response(object.body, { status: 206, headers })
}

const encodeRfc8187 = (name: string) =>
  encodeURIComponent(name.toWellFormed()).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
