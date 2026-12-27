import { useLayoutEffect, useRef, useState } from 'react'
import type { Me } from '../api/api.ts'
import { signInWithGoogle } from '../api/auth.ts'
import GoogleLogo from '../svg/GoogleLogo.tsx'
import PasswordForm from './PasswordForm.tsx'

export default function PasswordPrompt({ me, onSaved, onLater }: { me: Me; onSaved: () => void; onLater: () => void }) {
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
