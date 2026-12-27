import { useEffect, useRef, useState } from 'react'
import type { Media } from '../api/api.ts'
import { SHARE_LIMIT } from '../utils/batch.ts'
import { fetchFile, fileUrl, share, usesShareSheet } from '../utils/save.ts'

type Props = { item: Media; onSaved: () => void; onError: (message: string) => void }

export default function Save({ item, onSaved, onError }: Props) {
  const [state, setState] = useState<'idle' | 'loading' | File>('idle')
  const stop = useRef<AbortController>(null)
  useEffect(() => () => stop.current?.abort(), [])

  const label = item.saved ? 'Save again' : 'Save'
  if (!usesShareSheet || item.size > SHARE_LIMIT) {
    return <a className="button" href={fileUrl(item.id, 'original?download')} download={item.name} onClick={onSaved}>{label}</a>
  }

  async function save() {
    stop.current = new AbortController()
    const { signal } = stop.current
    let file = state instanceof File ? state : null
    try {
      if (!file) {
        setState('loading')
        file = await fetchFile(item, signal)
        if (!file) throw new Error('Deleted')
      }
      // iOS forgets the tap if loading takes too long, so the file waits for a second one.
      if (!(await share([item], [file]))) return setState(file)
      onSaved()
      setState('idle')
    } catch {
      if (signal.aborted) return
      setState('idle')
      onError("Couldn't save this one. Check your connection and try again.")
    }
  }

  return (
    <button type="button" disabled={state === 'loading'} onClick={save}>
      {state === 'loading' ? 'Getting it ready…' : state instanceof File ? 'Ready, tap to save' : label}
    </button>
  )
}
