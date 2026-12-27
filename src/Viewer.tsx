import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, isHeic, messageOf, type Album, type Media } from './api.ts'

const isApple =
  /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const SHARE_LIMIT = 200 * 1024 * 1024

type Props = {
  items: Media[]
  albums: Album[]
  startId: string
  hrefOf: (id: string) => string
  canEdit: (item: Media) => boolean
  onClose: () => void
  onMoved: (id: string, albumId: string | null) => void
  onDeleted: (id: string) => void
  onNearEnd: () => void
}

export default function Viewer(props: Props) {
  const { items, albums, startId, hrefOf, canEdit, onClose, onMoved, onDeleted, onNearEnd } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const strip = useRef<HTMLUListElement>(null)
  const [currentId, setCurrentId] = useState(startId)
  const [error, setError] = useState('')
  const index = Math.max(0, items.findIndex((item) => item.id === currentId))
  const item = items[index]

  useLayoutEffect(() => {
    dialog.current?.showModal()
    strip.current?.focus()
  }, [])

  // New arrivals and deletions shift the strip, so put the open item back in view.
  useLayoutEffect(() => {
    if (strip.current) strip.current.scrollLeft = index * strip.current.clientWidth
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  useEffect(() => {
    if (index >= items.length - 3) onNearEnd()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index])

  function onScroll() {
    const { scrollLeft, clientWidth } = strip.current!
    const next = items[Math.round(scrollLeft / clientWidth)]
    if (!next || next.id === currentId) return
    strip.current!.querySelectorAll('video').forEach((video) => video.pause())
    setCurrentId(next.id)
    setError('')
  }

  /** Shows the next item, for when the open one is about to leave this list. */
  function stepAside() {
    const neighbour = items[index + 1] ?? items[index - 1]
    if (!neighbour) return onClose()
    history.replaceState(null, '', hrefOf(neighbour.id))
    setCurrentId(neighbour.id)
  }

  async function move(albumId: string | null) {
    try {
      await api(`media/${item.id}`, 'PATCH', { albumId })
      if (hrefOf('').includes('album=')) stepAside()
      onMoved(item.id, albumId)
    } catch (e) {
      setError(messageOf(e))
    }
  }

  async function remove() {
    if (!confirm("Delete this for everyone? This can't be undone.")) return
    try {
      await api(`media/${item.id}`, 'DELETE')
      stepAside()
      onDeleted(item.id)
    } catch (e) {
      setError(messageOf(e))
    }
  }

  return (
    <dialog
      ref={dialog}
      className="viewer"
      aria-label="Photo viewer"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <div className="bar">
        <button type="button" onClick={onClose}>Close</button>
        <p>
          {item.ownerName}
          <time dateTime={new Date(item.createdAt).toISOString()}>
            {new Date(item.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
          </time>
        </p>
      </div>
      <ul className="strip" ref={strip} tabIndex={0} aria-label="Swipe to see more" onScroll={onScroll}>
        {items.map((item, i) => (
          <li key={item.id}>{Math.abs(i - index) <= 1 && <Slide item={item} />}</li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="bar">
        <Save key={item.id} item={item} onError={setError} />
        {canEdit(item) && (
          <>
            <select aria-label="Album" value={item.albumId ?? ''} onChange={(e) => move(e.target.value || null)}>
              <option value="">No album</option>
              {albums.map((album) => <option key={album.id} value={album.id}>{album.name}</option>)}
            </select>
            <button type="button" className="danger" onClick={remove}>Delete</button>
          </>
        )}
      </div>
    </dialog>
  )
}

function Slide({ item }: { item: Media }) {
  const [failed, setFailed] = useState(false)
  const src = `/api/media/${item.id}/${isHeic(item.type) ? 'view' : 'original'}`
  if (failed) return <p>This phone can't show {item.name}. Save it to open it in another app.</p>
  if (item.type.startsWith('video/')) {
    return (
      <video
        src={src}
        poster={`/api/media/${item.id}/thumb`}
        controls
        playsInline
        preload="metadata"
        onError={() => setFailed(true)}
      />
    )
  }
  return <img src={src} alt={`Photo from ${item.ownerName}`} onError={() => setFailed(true)} />
}

/** iPhones only add files to Photos through the share sheet; everything else can simply download. */
function Save({ item, onError }: { item: Media; onError: (message: string) => void }) {
  const [state, setState] = useState<'idle' | 'loading' | File>('idle')
  const original = `/api/media/${item.id}/original`

  if (!isApple || item.size > SHARE_LIMIT) {
    return <a className="button" href={`${original}?download`} download={item.name}>Save</a>
  }

  async function save() {
    let file = state instanceof File ? state : undefined
    try {
      if (!file) {
        setState('loading')
        const res = await fetch(original)
        if (!res.ok) throw new Error()
        file = new File([await res.blob()], item.name, { type: item.type })
      }
      await navigator.share({ files: [file] })
      setState('idle')
    } catch (e) {
      const name = e instanceof DOMException ? e.name : ''
      // iOS forgets the tap if loading takes too long, so keep the file ready for a second one.
      if (name === 'NotAllowedError' && file) return setState(file)
      setState('idle')
      if (name !== 'AbortError') onError("Couldn't save this one. Check your connection and try again.")
    }
  }

  return (
    <button type="button" disabled={state === 'loading'} onClick={save}>
      {state === 'loading' ? 'Getting it ready…' : state instanceof File ? 'Ready, tap to save' : 'Save'}
    </button>
  )
}
