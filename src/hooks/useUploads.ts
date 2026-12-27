import { useRef, useState } from 'react'
import { discard, queueUp, uploadAll, type Upload } from '../api/upload.ts'
import { useWakeLock } from './useWakeLock.ts'

const NOTHING = { unsent: [] as Upload[], refused: [] as string[], duplicates: 0 }

export type Uploads = ReturnType<typeof useUploads>

/** Belongs above the screens, so opening an album or your account doesn't lose track of an upload. */
export function useUploads() {
  const [progress, setProgress] = useState<{ files: number; percent: number }>()
  const [result, setResult] = useState(NOTHING)
  const running = useRef<AbortController>(null)
  useWakeLock(!!progress)

  async function run(uploads: Upload[]) {
    if (!uploads.length) return
    const size = uploads.reduce((sum, { file }) => sum + file.size, 0)
    const show = () => {
      const sent = uploads.reduce((sum, upload) => sum + upload.sent, 0)
      setProgress({ files: uploads.length, percent: Math.floor((sent / size) * 100) || 0 })
    }
    setResult(NOTHING)
    show()
    running.current = new AbortController()
    setResult(await uploadAll(uploads, show, running.current.signal))
    setProgress(undefined)
  }

  return {
    progress,
    result,
    add: (files: File[], albumId: string | null) => run(queueUp(files, albumId, result.unsent)),
    tryAgain: () => run(result.unsent),
    /** Drops whatever hasn't been added yet. */
    dismiss() {
      running.current?.abort()
      result.unsent.forEach(discard)
      setResult(NOTHING)
    },
  }
}
