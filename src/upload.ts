import { api, ApiError, messageOf } from './api.ts'
import { hasView } from './view.ts'

const THUMB_PIXELS = 480
const VIEW_PIXELS = 2560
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

/** Uploads two files at a time and returns a message for each one that failed. */
export async function uploadAll(files: File[], albumId: string | null, onProgress: (bytes: number) => void) {
  const failures: string[] = []
  const queue = [...files]
  async function work() {
    for (let file = queue.shift(); file; file = queue.shift()) {
      let sent = 0
      const size = file.size
      try {
        await uploadOne(file, albumId, (bytes) => {
          sent += bytes
          onProgress(bytes)
        })
      } catch (error) {
        failures.push(`${file.name}: ${messageOf(error)}`)
        onProgress(size - sent)
      }
    }
  }

  const awake = await navigator.wakeLock?.request('screen').catch(() => undefined)
  await Promise.all([work(), work()])
  await awake?.release()
  return failures
}

async function uploadOne(file: File, albumId: string | null, onProgress: (bytes: number) => void) {
  const type = typeOf(file)
  const { id, partBytes } = await retry(() =>
    api<{ id: string; partBytes: number }>('media', 'POST', { name: file.name, type, size: file.size, albumId }),
  )
  try {
    const parts: unknown[] = []
    for (let start = 0; start < file.size; start += partBytes) {
      const chunk = file.slice(start, start + partBytes)
      parts.push(await retry(() => api(`media/${id}/parts/${parts.length + 1}`, 'PUT', chunk)))
      onProgress(chunk.size)
    }
    await retry(() => api(`media/${id}/complete`, 'POST', parts))
  } catch (error) {
    api(`media/${id}`, 'DELETE').catch(() => {})
    throw error
  }
  await sendCopies(id, file, type).catch(() => {})
}

/** Rides out dropped signal with waits of 1, 2 and 4 seconds, but not refusals like a full library. */
async function retry<T>(run: () => Promise<T>): Promise<T> {
  for (let wait = 1000; ; wait *= 2) {
    try {
      return await run()
    } catch (error) {
      const refused = error instanceof ApiError && error.status < 500
      if (refused || (error instanceof ApiError && error.status === 507) || wait > 4000) throw error
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
  }
}

/** Best effort: the Worker makes whatever this phone can't, except video thumbnails. */
async function sendCopies(id: string, file: File, type: string) {
  const url = URL.createObjectURL(file)
  try {
    const source = type.startsWith('video/') ? await loadFrame(url) : await loadImage(url)
    const [width, height] =
      source instanceof HTMLVideoElement
        ? [source.videoWidth, source.videoHeight]
        : [source.naturalWidth, source.naturalHeight]
    const side = Math.min(width, height)
    const thumb = await toJpeg(source, (width - side) / 2, (height - side) / 2, side, side, THUMB_PIXELS)
    await retry(() => api(`media/${id}/thumb`, 'PUT', thumb))
    if (hasView({ type, size: file.size })) {
      const view = await toJpeg(source, 0, 0, width, height, VIEW_PIXELS)
      await retry(() => api(`media/${id}/view`, 'PUT', view))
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
