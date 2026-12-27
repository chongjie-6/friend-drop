import { api, ApiError } from './api.ts'

export const SHARE_LIMIT = 200 * 1024 * 1024
const SHARE_FILES = 100
const DELETES = 10

/** Takes as many items as one share sheet can hold. Anything over the limit comes back alone. */
export function nextBatch<T extends { size: number }>(items: T[]) {
  let bytes = 0
  const end = items.findIndex((item, i) => (bytes += item.size) > SHARE_LIMIT || i === SHARE_FILES)
  return end < 0 ? items : items.slice(0, Math.max(1, end))
}

/** Deletes ten at a time and stops at the first ten with a failure. Items that were already gone count as deleted. */
export async function deleteAll<T extends { id: string }>(
  items: T[],
  signal: AbortSignal,
  onDeleted: (items: T[]) => void,
) {
  for (let start = 0; start < items.length && !signal.aborted; start += DELETES) {
    const batch = items.slice(start, start + DELETES)
    const errors = await Promise.all(
      batch.map((item) => api(`media/${item.id}`, 'DELETE').then(() => null, (error) => (isGone(error) ? null : error))),
    )
    onDeleted(batch.filter((_, i) => !errors[i]))
    const error = errors.find(Boolean)
    if (error) throw error
  }
}

const isGone = (error: unknown) => error instanceof ApiError && error.status === 404
