import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'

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
