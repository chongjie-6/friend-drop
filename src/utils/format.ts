import type { CSSProperties } from 'react'

export const countOf = (n: number) => (n === 1 ? '1 item' : `${n} items`)
export const sizeOf = (bytes: number) => (bytes < 1e9 ? `${Math.ceil(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`)
export const fill = (percent: number) => ({ '--filled': `${percent}%` }) as CSSProperties
