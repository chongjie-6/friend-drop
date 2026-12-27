import { useCallback, useEffect, useState } from 'react'
import { api, messageOf, type Me } from './api/api.ts'
import { auth } from './api/auth.ts'
import Envelope from './components/Envelope.tsx'
import PasswordPrompt from './components/PasswordPrompt.tsx'
import { useRoute } from './hooks/useRoute.ts'
import { useUploads } from './hooks/useUploads.ts'
import Account from './pages/Account.tsx'
import Library from './pages/Library.tsx'
import SignIn from './pages/SignIn.tsx'
import './css/App.css'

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
    const { error } = await auth.signOut().catch((error) => ({ error }))
    if (error) return alert("Couldn't sign out, so you're still signed in. Check your connection and try again.")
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
  if (me === undefined) return <p className="empty late" role="status">Loading…</p>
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
