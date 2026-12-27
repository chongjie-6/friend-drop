import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { api, ApiError, messageOf, type Album, type Me, type Media, type Page } from './api.ts'
import { uploadAll } from './upload.ts'
import Viewer from './Viewer.tsx'

/** Adds new arrivals on top without dropping the older pages someone has already scrolled through. */
function merge(old: Page | undefined, fresh: Page): Page {
  const last = fresh.items.at(-1)
  const at = old?.items.findIndex((item) => item.id === last?.id) ?? -1
  if (!old || !fresh.next || at < 0) return fresh
  return { items: [...fresh.items, ...old.items.slice(at + 1)], next: old.next }
}

type Props = { me: Me; albumId: string | null; openId: string | null; onSessionChange: () => void }

export default function Library({ me, albumId, openId, onSessionChange }: Props) {
  const [albums, setAlbums] = useState<Album[]>()
  const [page, setPage] = useState<Page>()
  const [errors, setErrors] = useState<string[]>([])
  const openedHere = useRef(false)
  const inAlbum = albumId ? { album: albumId } : undefined
  const album = albums?.find((album) => album.id === albumId)
  const canEdit = (thing: { ownerId: string }) => me.isAdmin || thing.ownerId === me.id
  const hrefOf = (id: string) => `#${new URLSearchParams({ ...inAlbum, photo: id })}`

  const fail = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) onSessionChange()
      setErrors([messageOf(error)])
    },
    [onSessionChange],
  )
  const refresh = useCallback(
    () =>
      Promise.all([
        api<Page>(albumId ? `media?album=${albumId}` : 'media').then((fresh) => setPage((old) => merge(old, fresh))),
        api<Album[]>('albums').then(setAlbums),
      ]).then(() => setErrors([]), fail),
    [albumId, fail],
  )

  useEffect(() => {
    refresh()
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
      const more = await api<Page>(`media?${new URLSearchParams({ ...inAlbum, before })}`)
      setPage((page) => (page?.next === before ? { items: [...page.items, ...more.items], next: more.next } : page))
    } catch (e) {
      fail(e)
    }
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
      <header>
        {albumId && <a href="#">Back</a>}
        <h1 className={albumId ? 'title' : undefined}>{albumId ? album?.name : 'Photos'}</h1>
        {album && canEdit(album) && (
          <>
            <button type="button" className="quiet icon" aria-label="Album options" popoverTarget="album-menu">
              <svg viewBox="0 0 20 4" width="20" height="4" fill="currentColor" aria-hidden="true">
                <circle cx="2" cy="2" r="2" />
                <circle cx="10" cy="2" r="2" />
                <circle cx="18" cy="2" r="2" />
              </svg>
            </button>
            <div className="menu" id="album-menu" popover="auto">
              <button type="button" popoverTarget="album-menu" onClick={() => rename(album)}>Rename album</button>
              {me.isAdmin && (
                <button type="button" popoverTarget="album-menu" className="danger" onClick={() => removeAlbum(album)}>
                  Delete album
                </button>
              )}
            </div>
          </>
        )}
        {!albumId && <a href="#account">
          Account
          {me.waiting > 0 && <span className="badge" aria-label={`${me.waiting} waiting for approval`}>{me.waiting}</span>}
        </a>}
      </header>
      <main>
        {!albumId && albums && (
          <ul className="albums">
            {albums.map((album) => (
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
        {errors.map((message, i) => (
          <p className="error" role="alert" key={i}>{message}</p>
        ))}
        {page?.items.length === 0 && (
          <p className="empty">
            {albums && albumId && !album
              ? 'This album was deleted. Its photos and videos are still on the front page.'
              : "Nothing here yet. Add the first photos or videos and everyone who's approved will see them."}
          </p>
        )}
        <ul className="grid">
          {page?.items.map((item) => (
            <Tile key={item.id} item={item} href={hrefOf(item.id)} onOpen={() => (openedHere.current = true)} />
          ))}
        </ul>
        {page?.next && <LoadMore key={page.next} onClick={loadMore} />}
      </main>
      {page && openId && page.items.some((item) => item.id === openId) && (
        <Viewer
          items={page.items}
          albums={albums ?? []}
          startId={openId}
          hrefOf={hrefOf}
          canEdit={canEdit}
          canDelete={me.isAdmin}
          onClose={() => (openedHere.current ? history.back() : location.replace(`#${new URLSearchParams(inAlbum)}`))}
          onMoved={(id, to) =>
            setPage(
              (page) =>
                page && {
                  ...page,
                  items: page.items
                    .map((item) => (item.id === id ? { ...item, albumId: to } : item))
                    .filter((item) => !albumId || item.albumId === albumId),
                },
            )
          }
          onDeleted={(id) => setPage((page) => page && { ...page, items: page.items.filter((item) => item.id !== id) })}
          onNearEnd={loadMore}
        />
      )}
      <AddButton
        albumId={albumId}
        onDone={async (failures) => {
          await refresh()
          if (failures.length) setErrors(failures)
        }}
      />
    </>
  )
}

function Tile({ item, href, onOpen }: { item: Media; href: string; onOpen: () => void }) {
  const [missing, setMissing] = useState(false)
  const isVideo = item.type.startsWith('video/')
  const label = `${isVideo ? 'Video' : 'Photo'} from ${item.ownerName}`
  return (
    <li className={isVideo ? 'video' : undefined}>
      <a href={href} onClick={onOpen} aria-label={label}>
        {missing ? (
          item.name
        ) : (
          <img src={`/api/media/${item.id}/thumb`} alt="" loading="lazy" onError={() => setMissing(true)} />
        )}
      </a>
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

function AddButton({ albumId, onDone }: { albumId: string | null; onDone: (failures: string[]) => void }) {
  const [progress, setProgress] = useState<{ files: number; bytes: number; sent: number }>()

  async function add(files: File[]) {
    if (!files.length) return
    setProgress({ files: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0), sent: 0 })
    const failures = await uploadAll(files, albumId, (bytes) =>
      setProgress((progress) => progress && { ...progress, sent: progress.sent + bytes }),
    )
    setProgress(undefined)
    onDone(failures)
  }

  const percent = progress ? Math.floor((progress.sent / progress.bytes) * 100) : 100
  return (
    <label className="add" style={{ '--filled': `${percent}%` } as CSSProperties} aria-busy={!!progress}>
      <span role="status">
        {progress
          ? `Adding ${progress.files === 1 ? '1 item' : `${progress.files} items`}, ${percent}%`
          : 'Add photos and videos'}
      </span>
      <input
        type="file"
        accept="image/*,video/*"
        multiple
        disabled={!!progress}
        onChange={(e) => {
          add([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
    </label>
  )
}
