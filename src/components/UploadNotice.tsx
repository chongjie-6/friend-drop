import type { Uploads } from '../hooks/useUploads.ts'
import { countOf } from '../utils/format.ts'

/** What became of the last batch, above the button so it's seen however far down someone has scrolled. */
export default function UploadNotice({ uploads: { result, tryAgain, dismiss } }: { uploads: Uploads }) {
  const { unsent, refused, duplicates } = result
  if (!unsent.length && !refused.length && !duplicates) return null
  return (
    <section className="notice" aria-label="Uploads">
      {unsent.length > 0 && (
        <p role="alert">{countOf(unsent.length)} still to add. Check your connection, then try again.</p>
      )}
      {refused.map((message, i) => <p className="error" role="alert" key={i}>{message}</p>)}
      {duplicates > 0 && <p role="status">Skipped {countOf(duplicates)} you'd already added.</p>}
      <div>
        {unsent.length > 0 && <button type="button" onClick={tryAgain}>Try again</button>}
        <button type="button" className="quiet" onClick={dismiss}>{unsent.length ? 'Cancel' : 'OK'}</button>
      </div>
    </section>
  )
}
