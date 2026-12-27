import { createHmac, randomUUID } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { createTestHarness, experimental_readRawConfig, unstable_splitSqlQuery } from 'wrangler'

// Without this, the real values in .env win over the test ones below.
process.env.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = 'false'

const secrets = {
  BETTER_AUTH_SECRET: 'test-secret-that-is-long-enough-for-better-auth',
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_CLIENT_SECRET: 'test-secret',
  ADMIN_EMAIL: 'Owner@example.com',
}

export const read = async <T>(res: { json(): Promise<unknown> }) => (await res.json()) as T

/** Starts the real Worker on local storage, with every migration applied. */
export async function startApp() {
  const { rawConfig } = experimental_readRawConfig({ config: './wrangler.jsonc' })
  const config = {
    ...rawConfig,
    name: 'friend-drop',
    assets: undefined,
    secrets: undefined,
    vars: secrets,
    media: undefined,
    services: [{ binding: 'MEDIA', service: 'fake-media' }],
  }
  const fakeMedia = { name: 'fake-media', main: 'test/fake-media.ts', compatibility_date: rawConfig.compatibility_date }
  const server = createTestHarness({ workers: [{ config }, { config: fakeMedia }] })
  await server.listen()
  const env = await server.getWorker<Env>().getEnv()
  for (const file of readdirSync('migrations').sort()) {
    const statements = unstable_splitSqlQuery(readFileSync(`migrations/${file}`, 'utf8'))
    await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)))
  }

  /** Signs someone in the way Google would leave them, and returns their fetch. */
  async function signIn(email: string, { approved = false, verified = true } = {}) {
    const id = randomUUID()
    const token = randomUUID()
    const now = new Date().toISOString()
    const expires = new Date(Date.now() + 86_400_000).toISOString()
    await env.DB.batch([
      env.DB.prepare(
        'insert into user (id, name, email, emailVerified, createdAt, updatedAt, approved) values (?, ?, ?, ?, ?, ?, ?)',
      ).bind(id, email.split('@')[0], email, verified ? 1 : 0, now, now, approved ? 1 : 0),
      env.DB.prepare(
        'insert into session (id, expiresAt, token, createdAt, updatedAt, userId) values (?, ?, ?, ?, ?, ?)',
      ).bind(randomUUID(), expires, token, now, now, id),
    ])
    const signature = createHmac('sha256', secrets.BETTER_AUTH_SECRET).update(token).digest('base64')
    const cookie = `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`

    const send = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
      server.fetch(`/api/${path}`, {
        method,
        headers: { cookie, ...headers },
        body: body === undefined || body instanceof Uint8Array ? body : JSON.stringify(body),
      })
    return { id, cookie, send }
  }

  return { env, server, signIn, close: () => server.close() }
}
