import type { Media } from './api.ts'

const isApple =
  /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

/** iPhones only add files to Photos through the share sheet; everything else can simply download. */
export const usesShareSheet = isApple && 'canShare' in navigator

export const originalOf = (item: Media) => `/api/media/${item.id}/original`

/** Resolves to null if someone deleted the item in the meantime. */
export async function fetchFile(item: Media, signal?: AbortSignal) {
  const res = await fetch(originalOf(item), { signal })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`Couldn't fetch ${item.name}`)
  return new File([await res.blob()], item.name, { type: item.type })
}

export function download(item: Media) {
  const link = document.createElement('a')
  link.href = `${originalOf(item)}?download`
  link.download = item.name
  link.click()
}
