import { useState, type FormEvent } from 'react'
import { messageOf } from '../api/api.ts'
import { auth, signInWithGoogle } from '../api/auth.ts'
import Envelope from '../components/Envelope.tsx'
import GoogleLogo from '../svg/GoogleLogo.tsx'
import { stretch } from '../utils/password.ts'

/** Google refuses to sign anyone in from the browsers built into chat apps. WeChat calls its own MicroMessenger. */
const isInsideApp = /FBA[NV]|Instagram|MicroMessenger|\bLine\/|; wv\)/.test(navigator.userAgent)

export default function SignIn({ onSignedIn }: { onSignedIn: () => Promise<void> }) {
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
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setPending(false)
    }
  }

  async function signIn() {
    setPending(true)
    const { error } = await signInWithGoogle()
    // Google may never load, as in China, so leave the buttons working while the browser tries.
    setPending(false)
    if (error) setError("Can't reach Google sign-in. Try again.")
  }

  return (
    <Envelope
      title="Shared photos"
      text={
        isInsideApp
          ? "You've opened this inside another app, where Google won't let you sign in. Open it in Safari or Chrome, or use a password."
          : "One place for everyone's photos and videos, whatever phone they're on."
      }
    >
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
          // Otherwise a Google page that's still loading could replace this one while they type. Safari ignores it.
          window.stop()
          setWithPassword(!withPassword)
          setError('')
        }}
      >
        {withPassword ? 'Use Google instead' : 'Use a password instead'}
      </button>
    </Envelope>
  )
}
