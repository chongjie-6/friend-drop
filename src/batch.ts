export const SHARE_LIMIT = 200 * 1024 * 1024
const SHARE_FILES = 100

/** Takes as many items as one share sheet can hold. Anything over the limit comes back alone. */
export function nextBatch<T extends { size: number }>(items: T[]) {
  let bytes = 0
  const end = items.findIndex((item, i) => (bytes += item.size) > SHARE_LIMIT || i === SHARE_FILES)
  return end < 0 ? items : items.slice(0, Math.max(1, end))
}
