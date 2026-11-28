import { useEffect, useState, useTransition, type FormEvent } from 'react'
import { createAuthClient } from 'better-auth/react'
import './App.css'

const auth = createAuthClient()

export default function App() {
  const { data: session, isPending } = auth.useSession()
  if (isPending) return null
  return session ? <Photos email={session.user.email} /> : <SignIn />
}

function SignIn() {
  const [signingUp, setSigningUp] = useState(false)
  const [error, setError] = useState('')
  const [pending, startTransition] = useTransition()

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const email = String(form.get('email'))
    const password = String(form.get('password'))
    startTransition(async () => {
      const { error } = signingUp
        ? await auth.signUp.email({ email, password, name: String(form.get('name')) })
        : await auth.signIn.email({ email, password })
      setError(error?.message ?? '')
    })
  }

  return (
    <form className="auth" onSubmit={submit}>
      <h1>{signingUp ? 'Create account' : 'Sign in'}</h1>
      {signingUp && <input name="name" placeholder="Name" aria-label="Name" required />}
      <input name="email" type="email" placeholder="Email" aria-label="Email" autoComplete="email" required />
      <input
        name="password"
        type="password"
        placeholder="Password"
        aria-label="Password"
        minLength={8}
        autoComplete={signingUp ? 'new-password' : 'current-password'}
        required
      />
      <button disabled={pending}>{signingUp ? 'Sign up' : 'Sign in'}</button>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="link" onClick={() => setSigningUp(!signingUp)}>
        {signingUp ? 'Have an account? Sign in' : 'New here? Create an account'}
      </button>
    </form>
  )
}

type UploadResult = { id?: string; error?: string }

async function uploadPhoto(file: File): Promise<UploadResult> {
  try {
    const res = await fetch('/api/photos', { method: 'POST', body: file, headers: { 'content-type': file.type } })
    return await res.json()
  } catch {
    return { error: 'Upload failed' }
  }
}

function Photos({ email }: { email: string }) {
  const [ids, setIds] = useState<string[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [uploading, startTransition] = useTransition()

  useEffect(() => {
    fetch('/api/photos').then((res) => res.json()).then(setIds)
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
        <span>{email}</span>
        <button type="button" onClick={() => auth.signOut()}>Sign out</button>
      </header>
      <main>
        <label>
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
        {errors.map((message, i) => (
          <p className="error" role="alert" key={i}>{message}</p>
        ))}
        <div className="grid">
          {ids.map((id) => (
            <img key={id} src={`/api/photos/${id}`} alt="Uploaded photo" loading="lazy" />
          ))}
        </div>
      </main>
    </>
  )
}
