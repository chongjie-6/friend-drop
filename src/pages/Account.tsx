import type { Me } from '../api/api.ts'
import PasswordForm from '../components/PasswordForm.tsx'
import People from '../components/People.tsx'
import Storage from '../components/Storage.tsx'

export default function Account({ me, onSignOut, onChange }: { me: Me; onSignOut: () => void; onChange: () => void }) {
  return (
    <>
      <header>
        <a href="#">Back</a>
        <h1>Account</h1>
      </header>
      <main className="page">
        <section>
          <p className="name">{me.name}</p>
          <p>{me.email}</p>
          <button type="button" className="quiet" onClick={onSignOut}>Sign out</button>
        </section>
        <section>
          <h2>Password</h2>
          <p>
            {me.hasPassword
              ? 'You can sign in with your email and password. Changing it signs you out on your other devices.'
              : "Set one before going anywhere Google doesn't work, like China. You can then sign in with your email."}
          </p>
          <PasswordForm me={me} onSaved={onChange} />
        </section>
        <Storage isAdmin={me.isAdmin} />
        {me.isAdmin && <People onChange={onChange} />}
      </main>
    </>
  )
}
