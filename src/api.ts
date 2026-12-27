import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'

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

export type Person = { id: string; name: string; email: string; approved: boolean }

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

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, { method, body: body instanceof Blob ? body : JSON.stringify(body) })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(data?.error ?? 'Something went wrong. Try again.', res.status)
  return data as T
}

export const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Can't connect. Check your internet and try again."

/** Fades between screens, unless the browser already animated the change, like iPhone's swipe back. */
const onNavigate = (notify: () => void) => {
  const update = (e: PopStateEvent) => {
    if (e.hasUAVisualTransition || !document.startViewTransition) return notify()
    document.startViewTransition(() => flushSync(notify)).ready.catch(() => {})
  }
  addEventListener('popstate', update)
  addEventListener('routereplaced', notify)
  return () => {
    removeEventListener('popstate', update)
    removeEventListener('routereplaced', notify)
  }
}

/** Swaps the current history entry without a fade. Browsers don't announce these, so `useRoute` has to be told. */
export function replaceRoute(hash: string) {
  history.replaceState(null, '', hash)
  dispatchEvent(new Event('routereplaced'))
}

/** The current screen lives in the URL hash, so the phone's back button works. Call it once: each call fades. */
export const useRoute = () => new URLSearchParams(useSyncExternalStore(onNavigate, () => location.hash.slice(1)))
