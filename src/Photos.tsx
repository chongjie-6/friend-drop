import { useEffect, useState, useTransition } from 'react'
import { api, messageOf, type Me } from './api.ts'

type UploadResult = { id?: string; error?: string }

async function uploadPhoto(file: File): Promise<UploadResult> {
  try {
    const res = await fetch('/api/photos', { method: 'POST', body: file, headers: { 'content-type': file.type } })
    return await res.json()
  } catch {
    return { error: 'Upload failed' }
  }
}

export default function Photos({ me }: { me: Me }) {
  const [ids, setIds] = useState<string[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [uploading, startTransition] = useTransition()

  useEffect(() => {
    api<string[]>('photos').then(setIds, (e) => setErrors([messageOf(e)]))
  }, [])

  function upload(files: File[]) {
    startTransition(async () => {
      const results = await Promise.all(files.map(uploadPhoto))
      setIds((ids) => [...results.flatMap((r) => (r.id ? [r.id] : [])), ...ids])
      setErrors(results.flatMap((r, i) => (r.error ? [`${files[i].name}: ${r.error}`] : [])))
    })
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
        <div className="grid">
          {ids.map((id) => (
            <img key={id} src={`/api/photos/${id}`} alt="Uploaded photo" loading="lazy" />
          ))}
        </div>
      </main>
      <label className="add">
        {uploading ? 'Uploading…' : 'Add photos'}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
          multiple
          disabled={uploading}
          onChange={(e) => {
            upload([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
      </label>
    </>
  )
}
