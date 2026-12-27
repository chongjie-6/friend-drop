import { useCallback, useEffect, useRef, useState, type CSSProperties, type Ref } from 'react'
import { flushSync } from 'react-dom'
import { api, ApiError, messageOf, type Album, type Me, type Media, type Page } from './api.ts'
import { deleteAll, nextBatch, SHARE_LIMIT } from './batch.ts'
import Dots from './Dots.tsx'
import { download, fetchFile, share, usesShareSheet } from './save.ts'
import type { Uploads } from './useUploads.ts'
import Viewer from './Viewer.tsx'

/** Adds new arrivals on top without dropping the older pages someone has already scrolled through. */
function merge(old: Page | undefined, fresh: Page): Page {
  const last = fresh.items.at(-1)
  const at = old?.items.findIndex((item) => item.id === last?.id) ?? -1
  if (!old || !fresh.next || at < 0) return fresh
  return { items: [...fresh.items, ...old.items.slice(at + 1)], next: old.next }
}

type Props = {
  me: Me
  /** Null on the home screen, which only lists albums. Empty for every photo, in an album or not. */
  albumId: string | null
  openId: string | null
  uploads: Uploads
  onSessionChange: () => void
}

export default function Library({ me, albumId, openId, uploads, onSessionChange }: Props) {
  const [albums, setAlbums] = useState<Album[]>()
  const [page, setPage] = useState<Page>()
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<Set<string>>()
  const [savingAll, setSavingAll] = useState(false)
  const [finding, setFinding] = useState(false)
  const options = useRef<HTMLButtonElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const openedHere = useRef(false)
  const isHome = albumId === null
  const inAlbum = isHome ? undefined : { album: albumId }
  const album = albums?.find((album) => album.id === albumId)
  const deleted = albums && albumId && !album
  const canEdit = (thing: { ownerId: string }) => me.isAdmin || thing.ownerId === me.id
  const editable = album && canEdit(album) ? album : undefined
  const hasItems = !isHome && Boolean(page?.items.length)
  /** Whoever added something most likely still has it. */
  const isNew = (item: Media) => !item.saved && item.ownerId !== me.id
  const nothingNew = page && !page.next && !page.items.some(isNew)
  const chosen = page?.items.filter((item) => selected?.has(item.id)) ?? []
  const older = (before: string) => api<Page>(`media?${new URLSearchParams({ ...inAlbum, before })}`)
  const hrefOf = (id: string) => `#${new URLSearchParams({ ...inAlbum, photo: id })}`

  const fail = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) onSessionChange()
      setError(messageOf(error))
    },
    [onSessionChange],
  )
  const refresh = useCallback(
    () =>
      Promise.all([
        api<Page>(albumId ? `media?album=${albumId}` : 'media').then((fresh) => setPage((old) => merge(old, fresh))),
        api<Album[]>('albums').then(setAlbums),
      ]).then(() => setError(''), fail),
    [albumId, fail],
  )

  const adding = !!uploads.progress
  useEffect(() => {
    refresh()
  }, [refresh, adding])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      refresh()
      onSessionChange()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh, onSessionChange])

  async function loadMore() {
    const before = page?.next
    if (!before) return
    try {
      const more = await older(before)
      setPage((page) => (page?.next === before ? { items: [...page.items, ...more.items], next: more.next } : page))
    } catch (e) {
      fail(e)
    }
  }

  async function selectAll(onlyNew: boolean) {
    if (!page) return
    let { items, next } = page
    const pick = (items: Media[]) => new Set(items.filter((item) => !onlyNew || isNew(item)).map((item) => item.id))
    setSelected(pick(items))
    setSavingAll(onlyNew)
    setFinding(true)
    try {
      while (next) {
        const more: Page = await older(next)
        items = [...items, ...more.items]
        next = more.next
      }
      setPage({ items, next })
      setSelected((selected) => selected && pick(items))
    } catch (e) {
      fail(e)
    }
    setFinding(false)
  }

  function toggle(id: string) {
    setSelected((selected) => {
      const next = new Set(selected)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  function startSelecting() {
    setSavingAll(false)
    setSelected(new Set())
  }

  function stopSelecting() {
    flushSync(() => setSelected(undefined))
    options.current?.focus()
  }

  function markSaved(saved: Media[]) {
    const ids = new Set(saved.map((item) => item.id))
    setPage((page) => page && { ...page, items: page.items.map((item) => (ids.has(item.id) ? { ...item, saved: true } : item)) })
  }

  function deselect(items: Media[]) {
    setSelected((selected) => {
      const left = new Set(selected)
      items.forEach((item) => left.delete(item.id))
      return left.size ? left : undefined
    })
  }

  function onSaved(saved: Media[]) {
    setError('')
    markSaved(saved)
    deselect(saved)
  }

  function onDeleted(deleted: Media[]) {
    const ids = new Set(deleted.map((item) => item.id))
    setError('')
    setPage((page) => page && { ...page, items: page.items.filter((item) => !ids.has(item.id)) })
    deselect(deleted)
  }

  async function changeAlbums(change: () => Promise<unknown>) {
    try {
      await change()
      await refresh()
    } catch (e) {
      fail(e)
    }
  }

  function newAlbum() {
    const name = prompt('Name the album')?.trim()
    if (!name) return
    changeAlbums(async () => {
      const { id } = await api<Album>('albums', 'POST', { name })
      location.hash = `album=${id}`
    })
  }

  function rename(album: Album) {
    const name = prompt('Rename the album', album.name)?.trim()
    if (name) changeAlbums(() => api(`albums/${album.id}`, 'PATCH', { name }))
  }

  function removeAlbum(album: Album) {
    if (!confirm(`Delete the album ${album.name}? Its photos and videos won't be deleted.`)) return
    changeAlbums(async () => {
      await api(`albums/${album.id}`, 'DELETE')
      location.replace('#')
    })
  }

  return (
    <>
      {selected ? (
        <header>
          <button type="button" autoFocus onClick={stopSelecting}>Cancel</button>
          <h1 className="title" role="status">{chosen.length} selected</h1>
          <button type="button" onClick={() => selectAll(false)}>Select all</button>
        </header>
      ) : (
        <header>
          {!isHome && <a href="#">Back</a>}
          <h1 className={isHome ? undefined : 'title'}>{isHome ? 'Photos' : albumId ? album?.name : 'All photos'}</h1>
          {isHome && <a href="#account">
            Account
            {me.waiting > 0 && <span className="badge" aria-label={`${me.waiting} waiting for approval`}>{me.waiting}</span>}
          </a>}
          {(hasItems || editable) && (
            <>
              <button type="button" className="quiet icon" aria-label="Options" popoverTarget="menu" ref={options}>
                <Dots />
              </button>
              <div className="menu" id="menu" popover="auto">
                {hasItems && (
                  <>
                    <button type="button" onClick={startSelecting}>Select photos</button>
                    <button type="button" onClick={() => selectAll(true)}>Save all</button>
                  </>
                )}
                {editable && (
                  <button type="button" popoverTarget="menu" onClick={() => rename(editable)}>Rename album</button>
                )}
                {editable && me.isAdmin && (
                  <button type="button" popoverTarget="menu" className="danger" onClick={() => removeAlbum(editable)}>
                    Delete album
                  </button>
                )}
              </div>
            </>
          )}
        </header>
      )}
      <main>
        {isHome && albums && (
          <ul className="albums">
            {[{ id: '', name: 'All photos', coverId: page?.items[0]?.id }, ...albums].map((album) => (
              <li key={album.id}>
                <a href={`#album=${album.id}`}>
                  {album.coverId && <img src={`/api/media/${album.coverId}/thumb`} alt="" loading="lazy" />}
                  <span>{album.name}</span>
                </a>
              </li>
            ))}
            <li><button type="button" className="quiet" onClick={newAlbum}>New album</button></li>
          </ul>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {page?.items.length === 0 && !page.next && (
          <p className="empty">
            {deleted
              ? 'This album was deleted. Its photos and videos are still in All photos.'
              : "Nothing here yet. Add the first photos or videos and everyone who's approved will see them."}
          </p>
        )}
        {!isHome && (
          <ul className="grid">
            {page && albumId && !deleted && (
              <li className="plus">
                <button
                  type="button"
                  aria-label="Add photos and videos"
                  disabled={adding || !!selected}
                  onClick={() => picker.current?.click()}
                >
                  <svg viewBox="0 0 28 28" width="28" height="28" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
                    <path d="M14 3v22M3 14h22" />
                  </svg>
                </button>
              </li>
            )}
            {page?.items.map((item) => (
              <Tile
                key={item.id}
                item={item}
                href={hrefOf(item.id)}
                onOpen={() => (openedHere.current = true)}
                selected={selected?.has(item.id)}
                onToggle={() => toggle(item.id)}
              />
            ))}
          </ul>
        )}
        {!isHome && page?.next && <LoadMore key={page.next} onClick={loadMore} />}
      </main>
      {page && openId && page.items.some((item) => item.id === openId) && (
        <Viewer
          items={page.items}
          albums={albums ?? []}
          startId={openId}
          hrefOf={hrefOf}
          canEdit={canEdit}
          onClose={() => (openedHere.current ? history.back() : location.replace(`#${new URLSearchParams(inAlbum)}`))}
          onCover={(id, to) =>
            setAlbums((albums) => albums?.map((album) => (album.id === to ? { ...album, coverId: id, chosenId: id } : album)))
          }
          onDeleted={onDeleted}
          onSaved={markSaved}
          onNearEnd={loadMore}
        />
      )}
      {selected && (
        <SelectionBar
          items={chosen}
          canEdit={canEdit}
          hint={savingAll && nothingNew ? 'Nothing new to save here' : 'Tap photos to select them'}
          finding={finding}
          onSaved={onSaved}
          onDeleted={onDeleted}
          onError={setError}
        />
      )}
      <div hidden={!!selected}>
        <UploadNotice uploads={uploads} />
        <AddButton uploads={uploads} albumId={albumId || null} ref={picker} />
      </div>
    </>
  )
}

type TileProps = { item: Media; href: string; onOpen: () => void; selected?: boolean; onToggle: () => void }

function Tile({ item, href, onOpen, selected, onToggle }: TileProps) {
  const [missing, setMissing] = useState(false)
  const isVideo = item.type.startsWith('video/')
  const label = `${isVideo ? 'Video' : 'Photo'} from ${item.ownerName}`
  return (
    <li className={isVideo ? 'video' : undefined}>
      <a href={href} onClick={onOpen} aria-label={label} inert={selected !== undefined}>
        {missing ? (
          item.name
        ) : (
          <img src={`/api/media/${item.id}/thumb`} alt="" loading="lazy" onError={() => setMissing(true)} />
        )}
      </a>
      {selected !== undefined && (
        <>
          <input
            type="checkbox"
            aria-label={item.saved ? `${label}, saved` : label}
            checked={selected}
            onChange={onToggle}
          />
          {item.saved && <span className="saved" aria-hidden="true">Saved</span>}
        </>
      )}
    </li>
  )
}

/** Loads the next page as it scrolls into view. It watches once per page, so a failure can't loop. */
function LoadMore({ onClick }: { onClick: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && button.current?.click(), {
      rootMargin: '600px',
    })
    observer.observe(button.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <button type="button" className="quiet more" ref={button} onClick={onClick}>
      Show older
    </button>
  )
}

const countOf = (n: number) => (n === 1 ? '1 item' : `${n} items`)
const sizeOf = (bytes: number) => (bytes < 1e9 ? `${Math.ceil(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`)
const fill = (percent: number) => ({ '--filled': `${percent}%` }) as CSSProperties
const idsOf = (items: Media[]) => items.map((item) => item.id).join()

/** Browsers drop downloads that start all at once. */
const DOWNLOAD_GAP = 300

type SelectionProps = {
  items: Media[]
  canEdit: (item: Media) => boolean
  hint: string
  finding: boolean
  onSaved: (items: Media[]) => void
  onDeleted: (items: Media[]) => void
  onError: (message: string) => void
}

function SelectionBar({ items, canEdit, hint, finding, onSaved, onDeleted, onError }: SelectionProps) {
  const [progress, setProgress] = useState<{ done: number; of: number; deleting?: boolean }>()
  const [ready, setReady] = useState<{ ids: string; files: File[] }>()
  const stop = useRef<AbortController>(null)
  useEffect(() => () => stop.current?.abort(), [])

  const batch = usesShareSheet ? nextBatch(items) : items
  const files = ready?.ids === idsOf(batch) ? ready.files : undefined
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
    let loaded = files
    for (let left = items; left.length; ) {
      const batch = nextBatch(left)
      if (batch[0].size > SHARE_LIMIT) {
        download(batch[0])
      } else {
        if (!loaded) {
          loaded = []
          for (const [done, item] of batch.entries()) {
            setProgress({ done, of: batch.length })
            const file = await fetchFile(item, signal)
            if (file) loaded.push(file)
          }
        }
        try {
          if (loaded.length) await share(batch, loaded)
        } catch (e) {
          if (!(e instanceof DOMException && /^(NotAllowed|Abort)Error$/.test(e.name))) throw e
          return setReady({ ids: idsOf(batch), files: loaded })
        }
        loaded = undefined
      }
      if (signal.aborted) return
      onSaved(batch)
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
  if (files) label = batch.length < items.length ? `Tap to save ${batch.length} of ${items.length}` : 'Ready, tap to save'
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
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
          </svg>
        </button>
      )}
    </div>
  )
}

/** What became of the last batch, above the button so it's seen however far down someone has scrolled. */
function UploadNotice({ uploads: { result, tryAgain, dismiss } }: { uploads: Uploads }) {
  const { unsent, refused, duplicates } = result
  if (!unsent.length && !refused.length && !duplicates) return null
  return (
    <section className="notice" aria-label="Uploads">
      {unsent.length > 0 && (
        <p role="alert">{countOf(unsent.length)} still to add. Check your connection, then try again.</p>
      )}
      {refused.map((message, i) => (
        <p className="error" role="alert" key={i}>{message}</p>
      ))}
      {duplicates > 0 && <p role="status">Skipped {countOf(duplicates)} you'd already added.</p>}
      <div>
        {unsent.length > 0 && <button type="button" onClick={tryAgain}>Try again</button>}
        <button type="button" className="quiet" onClick={dismiss}>{unsent.length ? 'Cancel' : 'OK'}</button>
      </div>
    </section>
  )
}

type AddProps = { uploads: Uploads; albumId: string | null; ref: Ref<HTMLInputElement> }

function AddButton({ uploads: { progress, add }, albumId, ref }: AddProps) {
  return (
    <label className="add" style={fill(progress?.percent ?? 100)} aria-busy={!!progress}>
      <span role="status">
        {progress ? `Adding ${countOf(progress.files)}, ${progress.percent}%` : 'Add photos and videos'}
      </span>
      <input
        type="file"
        ref={ref}
        accept="image/*,video/*"
        multiple
        disabled={!!progress}
        onChange={(e) => {
          add([...(e.target.files ?? [])], albumId)
          e.target.value = ''
        }}
      />
    </label>
  )
}
