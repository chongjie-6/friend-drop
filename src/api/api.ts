export type Me = {
  id: string
  name: string
  email: string
  isAdmin: boolean
  approved: boolean
  waiting: number
  hasPassword: boolean
  /** False once a sign-in is a day old. */
  canSetPassword: boolean
}

/** Someone who's neither approved nor removed is still waiting. */
export type Person = { id: string; name: string; email: string; approved: boolean; removed: boolean }

export type Media = {
  id: string
  name: string
  type: string
  size: number
  createdAt: number
  ownerId: string
  ownerName: string
  albumId: string | null
  saved: boolean
}

/** `coverId` is what the album shows: the one someone chose, or else its newest. */
export type Album = { id: string; name: string; ownerId: string; coverId: string | null; chosenId: string | null }

export type Page = { items: Media[]; next: string | null }

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** How long the site has to answer, in milliseconds. Files take as long as they take, so they set their own limit. */
export const REPLY_TIME = 30_000

export async function api<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal = AbortSignal.timeout(REPLY_TIME),
): Promise<T> {
  const res = await fetch(`/api/${path}`, { method, body: body instanceof Blob ? body : JSON.stringify(body), signal })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(data?.error ?? 'Something went wrong. Try again.', res.status)
  return data as T
}

export const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Can't connect. Check your internet and try again."
