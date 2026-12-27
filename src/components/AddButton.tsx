import type { Ref } from 'react'
import type { Uploads } from '../hooks/useUploads.ts'
import Cross from '../svg/Cross.tsx'
import { countOf, fill } from '../utils/format.ts'

type Props = { uploads: Uploads; albumId: string | null; ref: Ref<HTMLInputElement> }

export default function AddButton({ uploads: { progress, add, dismiss }, albumId, ref }: Props) {
  function cancel() {
    if (confirm("Stop adding these? Anything that's already finished will stay.")) dismiss()
  }

  return (
    <div className="selection">
      <label className="add" style={fill(progress?.percent ?? 100)} aria-busy={!!progress}>
        <span role="status">
          {progress ? `Adding ${countOf(progress.files)}, ${progress.percent}%` : 'Add photos and videos'}
        </span>
        <input
          type="file"
          ref={ref}
          accept="image/*,video/*"
          multiple
          disabled={!!progress}
          onChange={(e) => {
            add([...(e.target.files ?? [])], albumId)
            e.target.value = ''
          }}
        />
      </label>
      {progress && (
        <button type="button" className="danger" aria-label="Stop adding" onClick={cancel}>
          <Cross />
        </button>
      )}
    </div>
  )
}
