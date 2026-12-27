import { useEffect, useState } from 'react'
import { api, messageOf, type Person } from '../api/api.ts'

export default function People({ onChange }: { onChange: () => void }) {
  const [people, setPeople] = useState<Person[]>()
  const [error, setError] = useState('')

  useEffect(() => {
    api<Person[]>('people').then(setPeople, (e) => setError(messageOf(e)))
  }, [])

  async function setApproved(person: Person, approved: boolean) {
    if (!approved && !confirm(`Remove ${person.name}? They won't see anything until you approve them again.`)) return
    try {
      await api(`people/${person.id}`, 'PATCH', { approved })
      setPeople((people) => people?.map((p) => (p.id === person.id ? { ...p, approved, removed: !approved } : p)))
      setError('')
      onChange()
    } catch (e) {
      setError(messageOf(e))
    }
  }

  const list = (isListed: (person: Person) => boolean) =>
    people?.filter(isListed).map((person) => (
      <li key={person.id}>
        <div>
          <p className="name">{person.name}</p>
          <p>{person.email}</p>
        </div>
        <button
          type="button"
          className={person.approved ? 'quiet' : ''}
          onClick={() => setApproved(person, !person.approved)}
        >
          {person.approved ? 'Remove' : 'Approve'}
        </button>
      </li>
    ))

  const waiting = list((person) => !person.approved && !person.removed)
  const approved = list((person) => person.approved)
  const removed = list((person) => person.removed)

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
          {removed?.length ? (
            <section>
              <h2>Removed</h2>
              <ul>{removed}</ul>
            </section>
          ) : null}
        </>
      )}
    </>
  )
}
