import { useEffect, useRef, useState } from 'react'
import { messageOf, type Media } from '../api/api.ts'
import Bin from '../svg/Bin.tsx'
import { deleteAll, nextBatch, SHARE_LIMIT } from '../utils/batch.ts'
import { countOf, fill, sizeOf } from '../utils/format.ts'
import { download, fetchFile, share, usesShareSheet } from '../utils/save.ts'

type Loaded = { item: Media; file: File }[]

const idsOf = (items: Media[]) => items.map((item) => item.id).join()

/** Browsers drop downloads that start all at once. */
const DOWNLOAD_GAP = 300

type Props = {
  items: Media[]
  canEdit: (item: Media) => boolean
  hint: string
  finding: boolean
  onSaved: (items: Media[]) => void
  onDeleted: (items: Media[]) => void
  onError: (message: string) => void
}

export default function SelectionBar({ items, canEdit, hint, finding, onSaved, onDeleted, onError }: Props) {
  const [progress, setProgress] = useState<{ done: number; of: number; deleting?: boolean }>()
  const [ready, setReady] = useState<{ ids: string; loaded: Loaded }>()
  const stop = useRef<AbortController>(null)
  useEffect(() => () => stop.current?.abort(), [])

  const batch = usesShareSheet ? nextBatch(items) : items
  const waiting = ready?.ids === idsOf(batch) ? ready.loaded : undefined
  const deletable = items.filter(canEdit)

  async function downloadAll(signal: AbortSignal) {
    for (const [done, item] of items.entries()) {
      if (signal.aborted) return
      setProgress({ done, of: items.length })
      download(item)
      await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_GAP))
    }
    if (!signal.aborted) onSaved(items)
  }

  /** Each share sheet needs its own tap, so files that are refused one stay ready for the next. */
  async function shareAll(signal: AbortSignal) {
    let loaded = waiting
    for (let left = items; left.length; ) {
      const batch = nextBatch(left)
      let saved = batch
      if (batch[0].size > SHARE_LIMIT) {
        download(batch[0])
      } else {
        if (!loaded) {
          loaded = []
          for (const [done, item] of batch.entries()) {
            setProgress({ done, of: batch.length })
            const file = await fetchFile(item, signal)
            if (file) loaded.push({ item, file })
          }
        }
        saved = loaded.map(({ item }) => item)
        if (loaded.length && !(await share(saved, loaded.map(({ file }) => file)))) {
          return setReady({ ids: idsOf(batch), loaded })
        }
        loaded = undefined
      }
      if (signal.aborted) return
      onSaved(saved)
      const gone = batch.filter((item) => !saved.includes(item))
      if (gone.length) onDeleted(gone)
      left = left.slice(batch.length)
    }
  }

  async function save() {
    if (progress) return
    stop.current = new AbortController()
    const { signal } = stop.current
    setProgress({ done: 0, of: batch.length })
    setReady(undefined)
    try {
      await (usesShareSheet ? shareAll(signal) : downloadAll(signal))
    } catch {
      if (!signal.aborted) onError("Couldn't save them. Check your connection and try again.")
    }
    setProgress(undefined)
  }

  async function remove() {
    const of = deletable.length
    const rest = of < items.length ? ' Anything other people added will stay.' : ''
    if (!confirm(`Delete ${countOf(of)} for everyone? This can't be undone.${rest}`)) return
    stop.current = new AbortController()
    const { signal } = stop.current
    let done = 0
    setProgress({ done, of, deleting: true })
    try {
      await deleteAll(deletable, signal, (deleted) => {
        done += deleted.length
        setProgress({ done, of, deleting: true })
        onDeleted(deleted)
      })
    } catch (e) {
      if (!signal.aborted) onError(messageOf(e))
    }
    setProgress(undefined)
  }

  let label = `Save ${countOf(items.length)}, ${sizeOf(items.reduce((sum, item) => sum + item.size, 0))}`
  if (!items.length) label = hint
  if (waiting) label = batch.length < items.length ? `Tap to save ${batch.length} of ${items.length}` : 'Ready, tap to save'
  if (finding) label = 'Finding everything…'
  if (progress) label = `${usesShareSheet ? 'Getting ready' : 'Saving'}, ${progress.done + 1} of ${progress.of}`
  if (progress?.deleting) label = `Deleting ${countOf(progress.of)}`

  return (
    <div className="selection">
      <button
        type="button"
        className="add"
        style={fill(progress ? (progress.done / progress.of) * 100 : 100)}
        aria-busy={!!progress}
        disabled={!items.length || finding}
        onClick={save}
      >
        <span role="status">{label}</span>
      </button>
      {deletable.length > 0 && (
        <button
          type="button"
          className="danger"
          aria-label={`Delete ${countOf(deletable.length)}`}
          disabled={finding || !!progress}
          onClick={remove}
        >
          <Bin />
        </button>
      )}
    </div>
  )
}
