import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { api, messageOf, type Album, type Media } from './api.ts'
import { SHARE_LIMIT } from './batch.ts'
import Dots from './Dots.tsx'
import { fetchFile, originalOf, share, usesShareSheet } from './save.ts'
import { hasView } from './view.ts'

/** How far a finger has to travel, in pixels, before it counts as a drag and then as a swipe. */
const DRAG = 8
const SWIPE = 50

type Props = {
  items: Media[]
  albums: Album[]
  startId: string
  hrefOf: (id: string) => string
  canEdit: (thing: { ownerId: string }) => boolean
  onClose: () => void
  onMoved: (id: string, albumId: string | null) => void
  onCover: (id: string, albumId: string) => void
  onDeleted: (id: string) => void
  onSaved: (items: Media[]) => void
  onNearEnd: () => void
}

export default function Viewer(props: Props) {
  const { items, albums, startId, hrefOf, canEdit, onClose, onMoved, onCover, onDeleted, onSaved, onNearEnd } = props
  const dialog = useRef<HTMLDialogElement>(null)
  const strip = useRef<HTMLUListElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const press = useRef<{ x: number; y: number; dragging?: boolean }>(null)
  const land = useRef<() => void>(null)
  const [currentId, setCurrentId] = useState(startId)
  const [error, setError] = useState('')
  const index = Math.max(0, items.findIndex((item) => item.id === currentId))
  const item = items[index]
  const album = albums.find((album) => album.id === item.albumId)
  const isCover = album?.chosenId === item.id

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

  /** Moves the open item by `y`, neighbours above and below. Moving the list items would shift Chrome's snap points. */
  function shift(y: number, duration = 0) {
    const { children, clientWidth, clientHeight } = strip.current!
    return [0, -1, 1].map((step) =>
      children[index + step]?.firstElementChild?.animate(
        { translate: `${-step * clientWidth}px ${y + step * clientHeight}px` },
        { duration, easing: 'ease-out', fill: 'forwards' },
      ),
    )
  }

  function unshift() {
    strip.current?.getAnimations({ subtree: true }).forEach((move) => move.cancel())
  }

  function onPointerDown(e: PointerEvent) {
    if (e.pointerType === 'mouse' || !e.isPrimary) return
    land.current?.()
    press.current = { x: e.clientX, y: e.clientY }
  }

  function onPointerMove(e: PointerEvent) {
    const from = press.current
    if (!from || !e.isPrimary) return
    const x = e.clientX - from.x
    const y = e.clientY - from.y
    if (!from.dragging) {
      if (Math.hypot(x, y) < DRAG) return
      if (Math.abs(x) > Math.abs(y)) {
        press.current = null
        return
      }
      from.dragging = true
    }
    shift(y)
  }

  function onPointerUp(e: PointerEvent) {
    const from = press.current
    if (!from || !e.isPrimary) return
    press.current = null
    if (!from.dragging) return
    const { children, clientHeight } = strip.current!
    const y = e.clientY - from.y
    const step = Math.abs(y) < SWIPE || !items[index - Math.sign(y)] ? 0 : -Math.sign(y)
    const target = children[index + step] as HTMLElement
    land.current = () => {
      land.current = null
      if (!strip.current) return
      unshift()
      strip.current.scrollLeft = target.offsetLeft
      onScroll()
    }
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    shift(-step * clientHeight, still ? 0 : 200)[0]!.onfinish = () => land.current?.()
  }

  /** The browser took over, for example to scroll sideways. */
  function onPointerCancel(e: PointerEvent) {
    if (!e.isPrimary) return
    press.current = null
    unshift()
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
      if (/album=[^&]/.test(hrefOf(''))) stepAside()
      onMoved(item.id, albumId)
    } catch (e) {
      setError(messageOf(e))
    }
  }

  function onSave() {
    onSaved([item])
    menu.current?.hidePopover()
  }

  async function makeCover(album: Album) {
    try {
      await api(`albums/${album.id}`, 'PATCH', { coverId: item.id })
      onCover(item.id, album.id)
      setError('')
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
    <dialog ref={dialog} className="viewer" aria-label="Photo viewer" onClose={onClose}>
      <div className="bar">
        <button type="button" onClick={onClose}>Close</button>
        <p>
          {item.ownerName}
          <time dateTime={new Date(item.createdAt).toISOString()}>
            {new Date(item.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
          </time>
        </p>
        <button type="button" className="icon" aria-label="Options" popoverTarget="actions">
          <Dots />
        </button>
        {/* The key closes it when another item opens, so Delete can't be left over the wrong one. */}
        <div key={item.id} className="menu" id="actions" popover="auto" ref={menu}>
          <Save item={item} onSaved={onSave} onError={setError} />
          {album && canEdit(album) && (
            <button type="button" disabled={isCover} onClick={() => makeCover(album)}>
              {isCover ? 'Album cover' : 'Set as cover'}
            </button>
          )}
          {canEdit(item) && (
            <>
              <label>
                Album
                <select value={item.albumId ?? ''} onChange={(e) => move(e.target.value || null)}>
                  <option value="">No album</option>
                  {albums.map((album) => <option key={album.id} value={album.id}>{album.name}</option>)}
                </select>
              </label>
              <button type="button" className="danger" onClick={remove}>Delete</button>
            </>
          )}
        </div>
      </div>
      <ul
        className="strip"
        ref={strip}
        tabIndex={0}
        aria-label="Swipe to see more"
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
      >
        {items.map((item, i) => (
          <li key={item.id}>{Math.abs(i - index) <= 1 && <Slide item={item} />}</li>
        ))}
      </ul>
      {error && <p className="error" role="alert">{error}</p>}
    </dialog>
  )
}

function Slide({ item }: { item: Media }) {
  const [failures, setFailures] = useState(0)
  const version = [...(hasView(item) ? ['view'] : []), 'original'][failures]
  const src = `/api/media/${item.id}/${version}`
  const onError = () => setFailures(failures + 1)
  if (!version) return <p>This phone can't show {item.name}. Save it to open it in another app.</p>
  if (item.type.startsWith('video/')) {
    return (
      <video
        src={src}
        poster={`/api/media/${item.id}/thumb`}
        controls
        playsInline
        preload="metadata"
        onError={onError}
      />
    )
  }
  return <img src={src} alt={`Photo from ${item.ownerName}`} onError={onError} />
}

type SaveProps = { item: Media; onSaved: () => void; onError: (message: string) => void }

function Save({ item, onSaved, onError }: SaveProps) {
  const [state, setState] = useState<'idle' | 'loading' | File>('idle')

  const label = item.saved ? 'Save again' : 'Save'
  if (!usesShareSheet || item.size > SHARE_LIMIT) {
    return <a className="button" href={`${originalOf(item)}?download`} download={item.name} onClick={onSaved}>{label}</a>
  }

  async function save() {
    let file = state instanceof File ? state : undefined
    try {
      if (!file) {
        setState('loading')
        file = (await fetchFile(item)) ?? undefined
        if (!file) throw new Error('Deleted')
      }
      await share([item], [file])
      onSaved()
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
      {state === 'loading' ? 'Getting it ready…' : state instanceof File ? 'Ready, tap to save' : label}
    </button>
  )
}
