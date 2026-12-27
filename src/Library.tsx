import { useCallback, useEffect, useState, type CSSProperties } from 'react'
import { api, ApiError, messageOf, type Me, type Media, type Page } from './api.ts'
import { uploadAll } from './upload.ts'

export default function Library({ me, onSessionChange }: { me: Me; onSessionChange: () => void }) {
  const [page, setPage] = useState<Page>()
  const [errors, setErrors] = useState<string[]>([])

  const fail = useCallback(
    (error: unknown) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) onSessionChange()
      setErrors([messageOf(error)])
    },
    [onSessionChange],
  )
  const refresh = useCallback(() => api<Page>('media').then(setPage, fail), [fail])

  useEffect(() => {
    refresh()
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  async function loadMore() {
    if (!page?.next) return
    try {
      const more = await api<Page>(`media?before=${page.next}`)
      setPage((page) => page && { items: [...page.items, ...more.items], next: more.next })
    } catch (e) {
      fail(e)
    }
  }

  return (
    <>
      <header>
        <h1>Friend Drop</h1>
        <a href="#account">
          Account
          {me.waiting > 0 && <span className="badge" aria-label={`${me.waiting} waiting for approval`}>{me.waiting}</span>}
        </a>
      </header>
      <main>
        {errors.map((message, i) => (
          <p className="error" role="alert" key={i}>{message}</p>
        ))}
        {page?.items.length === 0 && (
          <p className="empty">Nothing here yet. Add the first photos or videos and everyone who's approved will see them.</p>
        )}
        <ul className="grid">
          {page?.items.map((item) => <Tile key={item.id} item={item} />)}
        </ul>
        {page?.next && <LoadMore key={page.next} onVisible={loadMore} />}
      </main>
      <AddButton
        onDone={(failures) => {
          refresh().then(() => failures.length && setErrors(failures))
          setErrors([])
        }}
      />
    </>
  )
}

function Tile({ item }: { item: Media }) {
  const [missing, setMissing] = useState(false)
  const isVideo = item.type.startsWith('video/')
  return (
    <li className={isVideo ? 'video' : undefined}>
      {missing ? (
        <span>{item.name}</span>
      ) : (
        <img
          src={`/api/media/${item.id}/thumb`}
          alt={`${isVideo ? 'Video' : 'Photo'} from ${item.ownerName}`}
          loading="lazy"
          onError={() => setMissing(true)}
        />
      )}
    </li>
  )
}

function LoadMore({ onVisible }: { onVisible: () => void }) {
  return (
    <button
      type="button"
      className="quiet more"
      onClick={onVisible}
      ref={(button) => {
        const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && onVisible(), {
          rootMargin: '600px',
        })
        if (button) observer.observe(button)
        return () => observer.disconnect()
      }}
    >
      Show older
    </button>
  )
}

function AddButton({ onDone }: { onDone: (failures: string[]) => void }) {
  const [progress, setProgress] = useState<{ files: number; bytes: number; sent: number }>()

  async function add(files: File[]) {
    if (!files.length) return
    setProgress({ files: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0), sent: 0 })
    const failures = await uploadAll(files, (bytes) =>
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
