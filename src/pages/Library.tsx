import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api, ApiError, messageOf, type Album, type Me, type Media, type Page } from '../api/api.ts'
import AddButton from '../components/AddButton.tsx'
import LoadMore from '../components/LoadMore.tsx'
import SelectionBar from '../components/SelectionBar.tsx'
import Tile from '../components/Tile.tsx'
import UploadNotice from '../components/UploadNotice.tsx'
import Viewer from '../components/Viewer.tsx'
import type { Uploads } from '../hooks/useUploads.ts'
import Dots from '../svg/Dots.tsx'
import Plus from '../svg/Plus.tsx'
import { mayEdit } from '../utils/access.ts'
import { fileUrl } from '../utils/save.ts'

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
  const canEdit = (thing: { ownerId: string }) => mayEdit(me, thing)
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
                  {album.coverId && <img src={fileUrl(album.coverId, 'thumb')} alt="" loading="lazy" />}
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
                  <Plus />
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
