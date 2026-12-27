import type { Ref } from 'react'
import type { Uploads } from '../hooks/useUploads.ts'
import { countOf, fill } from '../utils/format.ts'

type Props = { uploads: Uploads; albumId: string | null; ref: Ref<HTMLInputElement> }

export default function AddButton({ uploads: { progress, add }, albumId, ref }: Props) {
  return (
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
  )
}
