import { useEffect, useState } from 'react'
import { api } from '../api/api.ts'

export default function Storage() {
  const [storage, setStorage] = useState<{ used: number; limit: number }>()
  useEffect(() => {
    api<{ used: number; limit: number }>('storage').then(setStorage, () => {})
  }, [])
  if (!storage) return null

  const gb = (bytes: number) => (bytes / 1e9).toFixed(1)
  return (
    <section>
      <h2>Storage</h2>
      <p>{gb(storage.used)} of {gb(storage.limit)} GB used by everyone</p>
      <meter min={0} max={storage.limit} high={storage.limit * 0.9} value={storage.used} aria-label="Storage used" />
    </section>
  )
}
