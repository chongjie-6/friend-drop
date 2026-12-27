import { betterAuth } from 'better-auth'
import { handleAlbums } from './albums.ts'
import { error, readBody } from './http.ts'
import { handleMedia, STORAGE_BYTES } from './media.ts'
import { hash, isStretched, verify } from './password.ts'

const DAY = 24 * 60 * 60 * 1000

const createAuth = (env: Env, origin: string) =>
  betterAuth({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: origin,
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        prompt: 'select_account',
      },
    },
    user: {
      additionalFields: { approved: { type: 'boolean', input: false, defaultValue: false } },
    },
    // Migrations run before every deploy, so inspecting the database on each cold start is wasted CPU.
    advanced: {
      database: { validateSchema: false },
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    },
    session: { expiresIn: (180 * DAY) / 1000 },
    emailAndPassword: { enabled: true, disableSignUp: true, password: { hash, verify } },
    rateLimit: { enabled: true, storage: 'database', customRules: { '/sign-in/email': { window: 60, max: 5 } } },
  })

let cached: { origin: string; auth: ReturnType<typeof createAuth> } | undefined

/** Reuses one auth instance per origin, since building it eats into the free plan's 10 ms of CPU. */
function getAuth(env: Env, origin: string) {
  if (cached?.origin !== origin) cached = { origin, auth: createAuth(env, origin) }
  return cached.auth
}

/** Setting a password takes a recent sign-in, so finding someone's phone unlocked isn't enough. */
const canSetPassword = (session: { createdAt: Date }) => Date.now() - session.createdAt.getTime() <= DAY

/** Adds or replaces a password, and signs the person out everywhere else. */
async function setPassword(request: Request, env: Env, session: { id: string; userId: string; createdAt: Date }) {
  const body = await readBody<{ password?: unknown }>(request)
  if (!isStretched(body?.password)) return error('That password could not be read. Try again.', 400)
  if (!canSetPassword(session)) {
    return error('To keep your account safe, sign out and back in before setting a password.', 403)
  }
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare("delete from account where userId = ? and providerId = 'credential'").bind(session.userId),
    env.DB.prepare(
      `insert into account (id, accountId, providerId, userId, password, createdAt, updatedAt)
       values (?, ?, 'credential', ?, ?, ?, ?)`,
    ).bind(crypto.randomUUID(), session.userId, session.userId, await hash(body.password), now, now),
    env.DB.prepare('delete from session where userId = ? and id <> ?').bind(session.userId, session.id),
  ])
  return Response.json({ hasPassword: true })
}

/** Everyone the admin decides about, so the waiting count always matches the list. Bind the admin's email. */
const FRIENDS = 'emailVerified = 1 and lower(email) <> lower(?)'

type Me = { id: string; name: string; email: string; isAdmin: boolean; approved: boolean }

async function getMe(env: Env, me: Me, session: { createdAt: Date }) {
  const waiting = me.isAdmin
    ? await env.DB.prepare(`select count(*) as n from user where approved = 0 and removed = 0 and ${FRIENDS}`)
        .bind(env.ADMIN_EMAIL)
        .first<number>('n')
    : 0
  const hasPassword = Boolean(
    await env.DB.prepare("select 1 from account where userId = ? and providerId = 'credential'").bind(me.id).first(),
  )
  return Response.json({ ...me, waiting, hasPassword, canSetPassword: canSetPassword(session) })
}

async function getStorage(env: Env) {
  const storage = await env.DB.prepare('select bytes, unlimited from storage').first<{ bytes: number; unlimited: number }>()
  return Response.json({ used: storage?.bytes, limit: STORAGE_BYTES, unlimited: storage?.unlimited === 1 })
}

async function setUnlimited(request: Request, env: Env) {
  const body = await readBody<{ unlimited?: unknown }>(request)
  if (typeof body?.unlimited !== 'boolean') return error('Send unlimited as true or false', 400)
  await env.DB.prepare('update storage set unlimited = ?').bind(body.unlimited ? 1 : 0).run()
  return Response.json({ unlimited: body.unlimited })
}

async function handlePeople(request: Request, path: string, env: Env) {
  const id = path.match(/^\/api\/people\/([\w-]+)$/)?.[1]
  switch (request.method) {
    case 'GET':
      return path === '/api/people' ? listPeople(env) : error('Not found', 404)
    case 'PATCH':
      return id ? setApproved(request, env, id) : error('Not found', 404)
    default:
      return error('Not found', 404)
  }
}

async function listPeople(env: Env) {
  const { results } = await env.DB.prepare(
    `select id, name, email, approved, removed from user where ${FRIENDS} order by createdAt desc`,
  )
    .bind(env.ADMIN_EMAIL)
    .all<{ approved: number; removed: number }>()
  return Response.json(
    results.map((person) => ({ ...person, approved: person.approved === 1, removed: person.removed === 1 })),
  )
}

async function setApproved(request: Request, env: Env, id: string) {
  const body = await readBody<{ approved?: unknown }>(request)
  if (typeof body?.approved !== 'boolean') return error('Send approved as true or false', 400)
  const { meta } = await env.DB.prepare('update user set approved = ?1, removed = 1 - ?1 where id = ?2 and emailVerified = 1')
    .bind(body.approved ? 1 : 0, id)
    .run()
  return meta.changes ? Response.json({ approved: body.approved }) : error('Not found', 404)
}

type Session = ReturnType<typeof createAuth>['$Infer']['Session']

async function respond(request: Request, url: URL, env: Env, ctx: ExecutionContext, session: Session | null) {
  const path = url.pathname
  if (path === '/api/me' && !session) return Response.json(null)
  if (!session) return error('Sign in first', 401)

  const { user } = session
  const isAdmin = user.emailVerified && user.email.toLowerCase() === env.ADMIN_EMAIL.toLowerCase()
  const approved = isAdmin || Boolean(user.approved)
  const me = { id: user.id, name: user.name, email: user.email, isAdmin, approved }
  if (path === '/api/me') return getMe(env, me, session.session)

  if (!approved) return error('Waiting for approval', 403)
  switch (`${request.method} ${path}`) {
    case 'POST /api/password':
      return setPassword(request, env, session.session)
    case 'GET /api/storage':
      return getStorage(env)
    case 'PATCH /api/storage':
      return isAdmin ? setUnlimited(request, env) : error('Not found', 404)
  }
  switch (path.match(/^\/api\/([^/]+)/)?.[1]) {
    case 'people':
      return isAdmin ? handlePeople(request, path, env) : error('Not found', 404)
    case 'albums':
      return handleAlbums(request, url, env, me)
    case 'media':
      return handleMedia(request, url, env, ctx, me)
    default:
      return error('Not found', 404)
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const path = url.pathname

    if (path === '/api/health') {
      const db = await env.DB.prepare('select 1 as ok').first()
      return Response.json({ db })
    }

    const auth = getAuth(env, url.origin)
    if (path.startsWith('/api/auth/')) return auth.handler(request)

    const { response: session, headers } = await auth.api.getSession({ headers: request.headers, returnHeaders: true })
    const response = await respond(request, url, env, ctx, session)
    // Once a day this renews the sign-in, but only if the browser gets the new cookie.
    for (const cookie of headers.getSetCookie()) response.headers.append('set-cookie', cookie)
    return response
  },
} satisfies ExportedHandler<Env>
