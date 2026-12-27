import { useState } from 'react'
import type { Media } from '../api/api.ts'
import { fileUrl } from '../utils/save.ts'
import { hasView } from '../utils/view.ts'

export default function Slide({ item }: { item: Media }) {
  const [failures, setFailures] = useState(0)
  const version = [...(hasView(item) ? ['view'] : []), 'original'][failures]
  const onError = () => setFailures(failures + 1)
  // Browsers don't say whether the connection or the file was the problem.
  if (!version) {
    return (
      <div>
        <p>
          {item.name} didn't load. Check your connection and try again. If it still won't open, save it to open it in
          another app.
        </p>
        <button type="button" onClick={() => setFailures(0)}>Try again</button>
      </div>
    )
  }
  const src = fileUrl(item.id, version)
  if (item.type.startsWith('video/')) {
    return (
      <video
        src={src}
        poster={fileUrl(item.id, 'thumb')}
        controls
        playsInline
        preload="metadata"
        onError={onError}
      />
    )
  }
  return <img src={src} alt={`Photo from ${item.ownerName}`} onError={onError} />
}
