import { useEffect } from 'react'

/** Keeps the screen on, since a phone that goes to sleep stops uploading. */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on) return
    let lock: WakeLockSentinel | undefined
    let asking = false
    let done = false
    async function hold() {
      if (asking || lock?.released === false || document.visibilityState !== 'visible') return
      asking = true
      lock = await navigator.wakeLock?.request('screen').catch(() => undefined)
      asking = false
      if (done) lock?.release()
    }
    hold()
    // Switching apps lets the screen sleep again, and a phone may want a tap before keeping it on.
    document.addEventListener('visibilitychange', hold)
    document.addEventListener('click', hold)
    return () => {
      done = true
      document.removeEventListener('visibilitychange', hold)
      document.removeEventListener('click', hold)
      lock?.release()
    }
  }, [on])
}
