import type { ReactNode } from 'react'

export default function Envelope({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <main className="envelope">
      <h1>{title}</h1>
      <p>{text}</p>
      <div className="actions">{children}</div>
    </main>
  )
}
