import { useState } from 'react'
import type { Media } from '../api/api.ts'
import { fileUrl } from '../utils/save.ts'

type Props = { item: Media; href: string; onOpen: () => void; selected?: boolean; onToggle: () => void }

export default function Tile({ item, href, onOpen, selected, onToggle }: Props) {
  const [missing, setMissing] = useState(false)
  const isVideo = item.type.startsWith('video/')
  const label = `${isVideo ? 'Video' : 'Photo'} from ${item.ownerName}`
  return (
    <li className={isVideo ? 'video' : undefined}>
      <a href={href} onClick={onOpen} aria-label={label} inert={selected !== undefined}>
        {missing ? (
          item.name
        ) : (
          <img src={fileUrl(item.id, 'thumb')} alt="" loading="lazy" onError={() => setMissing(true)} />
        )}
      </a>
      {selected !== undefined && (
        <>
          <input
            type="checkbox"
            aria-label={item.saved ? `${label}, saved` : label}
            checked={selected}
            onChange={onToggle}
          />
          {item.saved && <span className="saved" aria-hidden="true">Saved</span>}
        </>
      )}
    </li>
  )
}
