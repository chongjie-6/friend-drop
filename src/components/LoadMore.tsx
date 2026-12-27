import { useEffect, useRef } from 'react'

/** Loads the next page as it scrolls into view. It watches once per page, so a failure can't loop. */
export default function LoadMore({ onClick }: { onClick: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && button.current?.click(), {
      rootMargin: '600px',
    })
    observer.observe(button.current!)
    return () => observer.disconnect()
  }, [])
  return (
    <button type="button" className="quiet more" ref={button} onClick={onClick}>
      Show older
    </button>
  )
}
