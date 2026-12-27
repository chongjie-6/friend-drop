import { useEffect, useState } from 'react'
import { api, messageOf } from '../api/api.ts'

export default function Storage({ isAdmin }: { isAdmin: boolean }) {
  const [storage, setStorage] = useState<{ used: number; limit: number; unlimited: boolean }>()
  const [error, setError] = useState('')
  useEffect(() => {
    api<{ used: number; limit: number; unlimited: boolean }>('storage').then(setStorage, () => {})
  }, [])
  if (!storage) return null

  const { used, limit, unlimited } = storage
  const gb = (bytes: number) => (bytes / 1e9).toFixed(1)

  async function setUnlimited(unlimited: boolean) {
    if (unlimited && !confirm('Turn off the limit? Cloudflare will charge you for anything over 10 GB.')) return
    try {
      await api('storage', 'PATCH', { unlimited })
      setStorage((storage) => storage && { ...storage, unlimited })
      setError('')
    } catch (e) {
      setError(messageOf(e))
    }
  }

  return (
    <section>
      <h2>Storage</h2>
      <p>{gb(used)}{unlimited ? '' : ` of ${gb(limit)}`} GB used by everyone</p>
      {!unlimited && <meter min={0} max={limit} high={limit * 0.9} value={used} aria-label="Storage used" />}
      {isAdmin && (
        <>
          <p>
            {unlimited
              ? 'The limit is off, so Cloudflare charges you for anything over 10 GB.'
              : `Uploads stop at ${gb(limit)} GB, so Cloudflare doesn't charge you for storage.`}
          </p>
          <button type="button" className="quiet" onClick={() => setUnlimited(!unlimited)}>
            {unlimited ? 'Turn the limit back on' : 'Turn off the limit'}
          </button>
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
    </section>
  )
}
