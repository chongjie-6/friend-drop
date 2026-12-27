import { api, ApiError, messageOf, REPLY_TIME } from './api.ts'
import { sendsView, THUMB_PIXELS, VIEW_PIXELS } from '../utils/view.ts'

const TYPE_BY_EXTENSION: Record<string, string> = {
  mov: 'video/quicktime',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  '3gp': 'video/3gpp',
  heic: 'image/heic',
  heif: 'image/heif',
}

/** Some phones leave the type blank or use a synonym, so fall back to the file extension. */
function typeOf(file: File) {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
  return TYPE_BY_EXTENSION[extension] ?? file.type
}

/** One picked file. It keeps track of what has arrived, so trying again carries on instead of starting over. */
export type Upload = {
  file: File
  albumId: string | null
  id?: string
  partBytes: number
  /** What the site replied to each chunk, with gaps for the ones it doesn't have yet. */
  parts: unknown[]
  sent: number
}

const keyOf = (file: File, albumId: string | null) => `${albumId} ${file.size} ${file.name}`

const renamed = (file: File, copy: number) =>
  new File([file], file.name.replace(/(\.[^.]*)?$/, ` (${copy})$1`), { type: file.type })

/** Lines up picked files with any still unsent. Picking an unsent one again carries on with it. */
export function queueUp(files: File[], albumId: string | null, unsent: Upload[]) {
  const uploads = new Map(unsent.map((upload) => [keyOf(upload.file, upload.albumId), upload]))
  const picked = new Set<string>()
  for (const original of files) {
    // The site tells files apart by name and size, so a different photo that matches on both needs a new name.
    let file = original
    for (let copy = 2; picked.has(keyOf(file, albumId)); copy++) file = renamed(original, copy)
    const key = keyOf(file, albumId)
    picked.add(key)
    uploads.set(key, { albumId, partBytes: 0, parts: [], sent: 0, ...uploads.get(key), file })
  }
  return [...uploads.values()]
}

/** Uploads four files at a time, and sorts out which ones to try again from the ones the site won't take. */
export async function uploadAll(uploads: Upload[], onProgress: () => void, cancelled = new AbortController().signal) {
  const queue = [...uploads]
  const unsent: Upload[] = []
  const refused: string[] = []
  let duplicates = 0
  async function work() {
    for (let upload = queue.shift(); upload; upload = queue.shift()) {
      try {
        if (!(await uploadOne(upload, onProgress, cancelled))) duplicates++
      } catch (error) {
        if (cancelled.aborted) {
          discard(upload)
          continue
        }
        if (isRefusal(error, upload)) {
          refused.push(`${upload.file.name}: ${messageOf(error)}`)
          discard(upload)
        } else {
          if (isLost(error, upload)) startOver(upload)
          unsent.push(upload)
          // Without a connection the rest would only fail too, a minute at a time.
          if (!(error instanceof ApiError)) unsent.unshift(...queue.splice(0))
          continue
        }
      }
      upload.sent = upload.file.size
      onProgress()
    }
  }

  const awake = await navigator.wakeLock?.request('screen').catch(() => undefined)
  await Promise.all([work(), work(), work(), work()])
  await awake?.release()
  return { unsent, refused, duplicates }
}

/** Frees the space a half-finished upload was holding. */
export function discard({ id }: Upload) {
  if (id) api(`media/${id}`, 'DELETE').catch(() => {})
}

function startOver(upload: Upload) {
  discard(upload)
  Object.assign(upload, { id: undefined, parts: [], sent: 0 })
}

/** Resolves to false if this person had already added the file. */
async function uploadOne(upload: Upload, onProgress: () => void, cancelled: AbortSignal) {
  const { file, albumId, parts } = upload
  const type = typeOf(file)
  if (!upload.id) {
    const about = { name: file.name, type, size: file.size, albumId }
    const started = await retry(cancelled, () =>
      send<{ id: string; partBytes?: number }>(cancelled, 'media', 'POST', about),
    )
    if (!started.partBytes) return false
    Object.assign(upload, started)
  }
  const count = Math.ceil(file.size / upload.partBytes)
  const missing = Array.from({ length: count }, (_, index) => index).filter((index) => !parts[index])
  async function sendMissing() {
    for (let index = missing.shift(); index !== undefined; index = missing.shift()) {
      const start = index * upload.partBytes
      const chunk = file.slice(start, start + upload.partBytes)
      try {
        parts[index] = await retry(cancelled, () =>
          inTurn(() => send(cancelled, `media/${upload.id}/parts/${index + 1}`, 'PUT', chunk)),
        )
      } catch (error) {
        missing.length = 0
        throw error
      }
      upload.sent += chunk.size
      onProgress()
    }
  }
  // Waits for every chunk to settle, so none is still on its way when the file is tried again or thrown away.
  const lanes = await Promise.allSettled(Array.from({ length: CHUNKS_AT_ONCE }, sendMissing))
  const failed = lanes.find((lane) => lane.status === 'rejected')
  if (failed) throw failed.reason
  await retry(cancelled, () => send(cancelled, `media/${upload.id}/complete`, 'POST', parts))
  await sendCopies(upload.id!, file, type, cancelled).catch(() => {})
  return true
}

const CHUNKS_AT_ONCE = 4
let sending = 0
const waiting: (() => void)[] = []

/** Holds a chunk back until fewer than four are on their way, across all files. */
async function inTurn<T>(send: () => Promise<T>) {
  if (sending === CHUNKS_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve))
  else sending++
  try {
    return await send()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else sending--
  }
}

const hasStatus = (error: unknown, ...statuses: number[]) => error instanceof ApiError && statuses.includes(error.status)

/** Sending the same thing again straight away would only get the same reply. */
const isFinal = (error: unknown) => error instanceof ApiError && (error.status < 500 || error.status === 507)

/** The site no longer has what was sent, or couldn't put it together. */
const isLost = (error: unknown, { id }: Upload) => id !== undefined && hasStatus(error, 404, 409)

/** The site won't take this file. Being signed out or losing the upload says nothing about the file itself. */
const isRefusal = (error: unknown, upload: Upload) =>
  isFinal(error) && !hasStatus(error, 401, 403) && !isLost(error, upload)

/** Rides out about a minute without signal, waiting 1, 2, 4 and up to 32 seconds between tries. */
async function retry<T>(cancelled: AbortSignal, run: () => Promise<T>): Promise<T> {
  for (let wait = 1000; ; wait *= 2) {
    cancelled.throwIfAborted()
    try {
      return await run()
    } catch (error) {
      if (cancelled.aborted || isFinal(error) || wait > 32_000) throw error
      await new Promise((resolve) => {
        setTimeout(resolve, wait)
        cancelled.addEventListener('abort', resolve, { once: true })
      })
    }
  }
}

/** Slow and stuck look the same from here, so files get twice as long whenever one runs out of time. */
let fileTime = 2 * 60_000
const MAX_FILE_TIME = 30 * 60_000

async function send<T>(cancelled: AbortSignal, path: string, method: string, body: unknown) {
  const limit = body instanceof Blob ? fileTime : REPLY_TIME
  const timeout = AbortSignal.timeout(limit)
  // Browsers from before 2024 can't combine signals, so cancelling there waits for what's already on its way.
  const signal = AbortSignal.any?.([cancelled, timeout]) ?? timeout
  try {
    return await api<T>(path, method, body, signal)
  } catch (error) {
    if (timeout.aborted) fileTime = Math.min(MAX_FILE_TIME, Math.max(fileTime, limit * 2))
    throw error
  }
}

/** Best effort: the Worker makes whatever this phone can't, except thumbnails of videos over 100 MB. */
async function sendCopies(id: string, file: File, type: string, cancelled: AbortSignal) {
  const url = URL.createObjectURL(file)
  try {
    const source = type.startsWith('video/') ? await loadFrame(url) : await loadImage(url)
    const [width, height] =
      source instanceof HTMLVideoElement
        ? [source.videoWidth, source.videoHeight]
        : [source.naturalWidth, source.naturalHeight]
    const side = Math.min(width, height)
    const thumb = await toJpeg(source, (width - side) / 2, (height - side) / 2, side, side, THUMB_PIXELS)
    await retry(cancelled, () => send(cancelled, `media/${id}/thumb`, 'PUT', thumb))
    if (sendsView({ type, size: file.size })) {
      const view = await toJpeg(source, 0, 0, width, height, VIEW_PIXELS)
      await retry(cancelled, () => send(cancelled, `media/${id}/view`, 'PUT', view))
    }
  } finally {
    URL.revokeObjectURL(url)
  }
}

function toJpeg(source: CanvasImageSource, x: number, y: number, width: number, height: number, longest: number) {
  const scale = Math.min(1, longest / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Canvas is empty'))), 'image/jpeg', 0.8),
  )
}

async function loadImage(url: string) {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

async function loadFrame(url: string) {
  const video = document.createElement('video')
  const signal = AbortSignal.timeout(10_000)
  const reached = (event: string) =>
    new Promise<void>((resolve, reject) => {
      video.addEventListener(event, () => resolve(), { once: true })
      video.addEventListener('error', reject, { once: true })
      signal.addEventListener('abort', reject, { once: true })
    })

  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  const loaded = reached('loadeddata')
  video.src = url
  // iPhones don't load any frames until the video is told to play.
  video.play().catch(() => {})
  await loaded
  video.pause()
  const sought = reached('seeked')
  video.currentTime = Math.min(1, video.duration / 2 || 0)
  await sought
  return video
}
