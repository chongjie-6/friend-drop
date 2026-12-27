import { api, type Media } from '../api/api.ts'

const isApple =
  /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** iPhones only add files to Photos through the share sheet; everything else can simply download. */
export const usesShareSheet = isApple && 'canShare' in navigator

export const fileUrl = (id: string, version: string) => `/api/media/${id}/${version}`

/** Resolves to null if someone deleted the item in the meantime. */
export async function fetchFile(item: Media, signal: AbortSignal) {
  const res = await fetch(fileUrl(item.id, 'original'), { signal })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Couldn't fetch ${item.name}`)
  return new File([await res.blob()], item.name, { type: item.type })
}

/** Resolves to false if the sheet was closed or needs a fresh tap, so keep the files ready for another try. */
export async function share(items: Media[], files: File[]) {
  try {
    await navigator.share({ files })
  } catch (e) {
    if (e instanceof DOMException && /^(NotAllowed|Abort)Error$/.test(e.name)) return false
    throw e
  }
  // The server marks downloads as saved when it sends them, but it can't see what the share sheet does.
  api('media/saved', 'POST', items.map((item) => item.id)).catch(() => {})
  return true
}

export function download(item: Media) {
  const link = document.createElement('a')
  link.href = fileUrl(item.id, 'original?download')
  link.download = item.name
  link.click()
}
