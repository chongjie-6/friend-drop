import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/**
 * What the browser sends in place of a password: 256 bits it already hashed 600,000 times.
 * That slow step can't run here on the free plan, and a fast hash is safe for a key this long.
 */
export const isStretched = (key: unknown): key is string => typeof key === 'string' && /^[0-9a-f]{64}$/.test(key)

function digest(salt: string, key: string) {
  if (!isStretched(key)) throw new Error('Passwords must be hashed by the browser first')
  return createHash('sha256').update(`${salt}:${key}`).digest()
}

export async function hash(key: string) {
  const salt = randomBytes(16).toString('hex')
  return `${salt}:${digest(salt, key).toString('hex')}`
}

export async function verify({ hash, password }: { hash: string; password: string }) {
  const [salt, expected] = hash.split(':')
  return timingSafeEqual(digest(salt, password), Buffer.from(expected, 'hex'))
}
