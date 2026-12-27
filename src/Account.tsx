import { useEffect, useState } from 'react'
import { api, messageOf, type Me, type Person } from './api.ts'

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
        {me.isAdmin && <People onChange={onChange} />}
      </main>
    </>
  )
}

function People({ onChange }: { onChange: () => void }) {
  const [people, setPeople] = useState<Person[]>()
  const [error, setError] = useState('')

  useEffect(() => {
    api<Person[]>('people').then(setPeople, (e) => setError(messageOf(e)))
  }, [])

  async function setApproved(person: Person, approved: boolean) {
    if (!approved && !confirm(`Remove ${person.name}? They won't see anything until you approve them again.`)) return
    try {
      await api(`people/${person.id}`, 'PATCH', { approved })
      setPeople((people) => people?.map((p) => (p.id === person.id ? { ...p, approved } : p)))
      setError('')
      onChange()
    } catch (e) {
      setError(messageOf(e))
    }
  }

  const list = (approved: boolean) =>
    people
      ?.filter((person) => person.approved === approved)
      .map((person) => (
        <li key={person.id}>
          <div>
            <p className="name">{person.name}</p>
            <p>{person.email}</p>
          </div>
          <button type="button" className={approved ? 'quiet' : ''} onClick={() => setApproved(person, !approved)}>
            {approved ? 'Remove' : 'Approve'}
          </button>
        </li>
      ))

  const waiting = list(false)
  const approved = list(true)

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {people && (
        <>
          <section>
            <h2>Waiting for you</h2>
            {waiting?.length ? (
              <ul>{waiting}</ul>
            ) : (
              <p>Nobody right now. Send friends this site's link and they'll show up here once they sign in.</p>
            )}
          </section>
          {approved?.length ? (
            <section>
              <h2>Approved</h2>
              <ul>{approved}</ul>
            </section>
          ) : null}
        </>
      )}
    </>
  )
}
