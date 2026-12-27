const LIGHT = 2e6

/** Photos opened as a smaller JPEG: HEIC, which many phones can't show, and big JPEGs, which are slow to load. */
export const hasView = ({ type, size }: { type: string; size: number }) =>
  /^image\/hei[cf]$/.test(type) || (type === 'image/jpeg' && size > LIGHT)
