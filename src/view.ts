type Photo = { type: string; size: number }

/** How big the copies are, whether a phone or Cloudflare makes them. */
export const THUMB_PIXELS = 480
export const VIEW_PIXELS = 2048

const LIGHT = 2e6
/** Cloudflare can't convert anything bigger. */
export const CONVERTIBLE = 20 * 1024 * 1024

export const isHeic = (type: string) => type === 'image/heic' || type === 'image/heif'

/** Photos opened as a smaller copy: HEIC, which many phones can't show, and big JPEGs, which are slow to load. */
export const hasView = ({ type, size }: Photo) => isHeic(type) || (type === 'image/jpeg' && size > LIGHT)

/** The uploader's phone sends the copies that matter most or that Cloudflare can't make. Cloudflare makes the rest. */
export const sendsView = (photo: Photo) => hasView(photo) && (isHeic(photo.type) || photo.size > CONVERTIBLE)
