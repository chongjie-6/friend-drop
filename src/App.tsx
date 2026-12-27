import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createAuthClient } from 'better-auth/client'
import Account, { PasswordForm } from './Account.tsx'
import Library from './Library.tsx'
import { api, messageOf, useRoute, type Me } from './api.ts'
import { stretch } from './password.ts'
import { useUploads } from './useUploads.ts'
import './App.css'

const auth = createAuthClient()

const signInWithGoogle = () =>
  auth.signIn.social({ provider: 'google', callbackURL: '/', errorCallbackURL: '/' })

const WEEK = 7 * 24 * 60 * 60 * 1000
const ASKED = 'askedForPassword'

export default function App() {
  const [me, setMe] = useState<Me | null>()
  const [error, setError] = useState('')
  const [askLater, setAskLater] = useState(() => Date.now() - Number(localStorage.getItem(ASKED)) < WEEK)
  const route = useRoute()
  const uploads = useUploads()

  const load = useCallback(
    () =>
      api<Me | null>('me').then(
        (me) => {
          setMe(me)
          setError('')
        },
        (e) => setError(messageOf(e)),
      ),
    [],
  )
  useEffect(() => {
    load()
  }, [load])

  async function signOut() {
    uploads.dismiss()
    await auth.signOut()
    location.hash = ''
    setMe(null)
  }

  if (error && !me) {
    return (
      <Envelope title="Shared photos" text={error}>
        <button type="button" onClick={load}>Try again</button>
      </Envelope>
    )
  }
  if (me === undefined) return null
  if (!me) return <SignIn onSignedIn={load} />
  if (!me.approved) {
    return (
      <Envelope
        title="Almost in"
        text={`You're signed in as ${me.email}. Ask whoever sent you here to approve you, then check again.`}
      >
        <button type="button" onClick={load}>Check again</button>
        <button type="button" className="quiet" onClick={signOut}>Sign out</button>
      </Envelope>
    )
  }
  if (route.has('account')) return <Account me={me} onSignOut={signOut} onChange={load} />
  const albumId = route.get('album')
  return (
    <>
      <Library
        key={albumId}
        albumId={albumId}
        openId={route.get('photo')}
        me={me}
        uploads={uploads}
        onSessionChange={load}
      />
      {!me.hasPassword && !askLater && !route.has('photo') && (
        <PasswordPrompt
          me={me}
          onSaved={() => setMe({ ...me, hasPassword: true })}
          onLater={() => {
            localStorage.setItem(ASKED, String(Date.now()))
            setAskLater(true)
          }}
        />
      )}
    </>
  )
}

function PasswordPrompt({ me, onSaved, onLater }: { me: Me; onSaved: () => void; onLater: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  useLayoutEffect(() => dialog.current?.showModal(), [])

  /** Keeps the current sign-in until Google confirms, or someone in China would be locked out. */
  async function confirmWithGoogle() {
    const { error } = await signInWithGoogle()
    if (error) setError("Can't reach Google. You're still signed in, so you can try again another time.")
  }

  return (
    <dialog ref={dialog} className="prompt" aria-labelledby="prompt" onClose={onLater}>
      <h2 id="prompt">Set a password</h2>
      <p>
        You can then sign in with your email where Google doesn't work, like China. It signs you out on your other
        devices.
      </p>
      {me.canSetPassword ? (
        <PasswordForm me={me} onSaved={onSaved} />
      ) : (
        <>
          <p>It's been a while, so sign in with Google again first.</p>
          <button type="button" onClick={confirmWithGoogle}>
            <GoogleLogo />
            Continue with Google
          </button>
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
      <button type="button" className="quiet" onClick={onLater}>Not now</button>
    </dialog>
  )
}

function SignIn({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
  const [error, setError] = useState(
    new URLSearchParams(location.search).has('error') ? "Google sign-in didn't finish. Try again." : '',
  )
  const [pending, setPending] = useState(false)
  const [withPassword, setWithPassword] = useState(false)

  async function signInWithPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const email = String(form.get('email')).trim()
    setPending(true)
    try {
      const { error } = await auth.signIn.email({ email, password: await stretch(email, String(form.get('password'))) })
      if (!error) return await onSignedIn()
      setError(
        error.status === 429
          ? 'Too many tries. Wait a minute, then try again.'
          : error.status === 401
            ? "That email and password don't match. You can only use a password after setting one on your Account page."
            : "Couldn't sign in. Try again.",
      )
    } catch {
      setError("Can't connect. Check your internet and try again.")
    } finally {
      setPending(false)
    }
  }

  async function signIn() {
    setPending(true)
    const { error } = await signInWithGoogle()
    if (!error) return
    setPending(false)
    setError("Can't reach Google sign-in. Try again.")
  }

  return (
    <Envelope title="Shared photos" text="One place for everyone's photos and videos, whatever phone they're on.">
      {error && <p className="error" role="alert">{error}</p>}
      {withPassword ? (
        <form onSubmit={signInWithPassword}>
          <input name="email" type="email" aria-label="Email" placeholder="Email" autoComplete="username" required />
          <input
            name="password"
            type="password"
            aria-label="Password"
            placeholder="Password"
            autoComplete="current-password"
            required
          />
          <button disabled={pending}>{pending ? 'Signing in…' : 'Sign in'}</button>
        </form>
      ) : (
        <button type="button" disabled={pending} onClick={signIn}>
          <GoogleLogo />
          Continue with Google
        </button>
      )}
      <button
        type="button"
        className="quiet"
        onClick={() => {
          setWithPassword(!withPassword)
          setError('')
        }}
      >
        {withPassword ? 'Use Google instead' : 'Use a password instead'}
      </button>
    </Envelope>
  )
}

function Envelope({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <main className="envelope">
      <h1>{title}</h1>
      <p>{text}</p>
      <div className="actions">{children}</div>
    </main>
  )
}

const GoogleLogo = () => (
  <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
  </svg>
)
