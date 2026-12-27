import { useSyncExternalStore } from 'react'

export type Me = {
  id: string
  name: string
  email: string
  isAdmin: boolean
  approved: boolean
  waiting: number
}

export type Person = { id: string; name: string; email: string; approved: boolean }

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error ?? 'Something went wrong. Try again.')
  return data as T
}

export const messageOf = (error: unknown) =>
  error instanceof TypeError ? "Can't reach Friend Drop. Check your connection." : (error as Error).message

const onHashChange = (notify: () => void) => {
  addEventListener('hashchange', notify)
  return () => removeEventListener('hashchange', notify)
}

/** The current screen lives in the URL hash, so the phone's back button works. */
export const useRoute = () => new URLSearchParams(useSyncExternalStore(onHashChange, () => location.hash.slice(1)))
