import { useState, type FormEvent } from 'react'
import { api, messageOf, type Me } from '../api/api.ts'
import { MIN_PASSWORD, stretch } from '../utils/password.ts'

export default function PasswordForm({ me, onSaved }: { me: Me; onSaved: () => void }) {
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [error, setError] = useState('')

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    setState('saving')
    setError('')
    try {
      const password = await stretch(me.email, String(new FormData(form).get('password')))
      await api('password', 'POST', { password })
      form.reset()
      setState('saved')
      onSaved()
    } catch (e) {
      setState('idle')
      setError(messageOf(e))
    }
  }

  return (
    <>
      <form onSubmit={save}>
        <input type="email" name="username" value={me.email} autoComplete="username" readOnly hidden />
        <input
          name="password"
          type="password"
          aria-label="New password"
          placeholder={`New password, at least ${MIN_PASSWORD} characters`}
          minLength={MIN_PASSWORD}
          autoComplete="new-password"
          required
        />
        <button disabled={state === 'saving'}>
          {state === 'saving' ? 'Saving…' : me.hasPassword ? 'Change password' : 'Set password'}
        </button>
      </form>
      {state === 'saved' && <p role="status">Password saved.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  )
}
