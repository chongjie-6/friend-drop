import { betterAuth } from 'better-auth'

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
const MAX_BYTES = 20 * 1024 * 1024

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
  })

let cached: { origin: string; auth: ReturnType<typeof createAuth> } | undefined

/** Reuses one auth instance per origin, since building it eats into the free plan's 10 ms of CPU. */
function getAuth(env: Env, origin: string) {
  if (cached?.origin !== origin) cached = { origin, auth: createAuth(env, origin) }
  return cached.auth
}

const error = (message: string, status: number) => Response.json({ error: message }, { status })

async function handlePeople(request: Request, path: string, env: Env) {
  if (path === '/api/people' && request.method === 'GET') {
    const { results } = await env.DB.prepare(
      'select id, name, email, approved from user where emailVerified = 1 and lower(email) <> lower(?) order by createdAt desc',
    )
      .bind(env.ADMIN_EMAIL)
      .all<{ approved: number }>()
    return Response.json(results.map((person) => ({ ...person, approved: person.approved === 1 })))
  }

  const id = path.match(/^\/api\/people\/([\w-]+)$/)?.[1]
  if (id && request.method === 'PATCH') {
    const body = await request.json<{ approved?: unknown }>().catch(() => null)
    if (typeof body?.approved !== 'boolean') return error('Send approved as true or false', 400)
    const { meta } = await env.DB.prepare('update user set approved = ? where id = ? and emailVerified = 1')
      .bind(body.approved ? 1 : 0, id)
      .run()
    return meta.changes ? Response.json({ approved: body.approved }) : error('Not found', 404)
  }

  return error('Not found', 404)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const path = url.pathname

    if (path === '/api/health') {
      const db = await env.DB.prepare('select 1 as ok').first()
      return Response.json({ db })
    }

    const auth = getAuth(env, url.origin)
    if (path.startsWith('/api/auth/')) return auth.handler(request)

    const session = await auth.api.getSession({ headers: request.headers })
    if (path === '/api/me' && !session) return Response.json(null)
    if (!session) return error('Sign in first', 401)

    const { user } = session
    const isAdmin = user.emailVerified && user.email.toLowerCase() === env.ADMIN_EMAIL.toLowerCase()
    const approved = isAdmin || Boolean(user.approved)

    if (path === '/api/me') {
      const waiting = isAdmin
        ? await env.DB.prepare(
            'select count(*) as n from user where approved = 0 and emailVerified = 1 and lower(email) <> lower(?)',
          )
            .bind(env.ADMIN_EMAIL)
            .first<number>('n')
        : 0
      return Response.json({ id: user.id, name: user.name, email: user.email, isAdmin, approved, waiting })
    }

    if (!approved) return error('Waiting for approval', 403)
    if (path === '/api/people' || path.startsWith('/api/people/')) {
      return isAdmin ? handlePeople(request, path, env) : error('Not found', 404)
    }

    const prefix = `${user.id}/`

    if (path === '/api/photos' && request.method === 'GET') {
      const { objects } = await env.BUCKET.list({ prefix })
      const ids = objects
        .sort((a, b) => b.uploaded.getTime() - a.uploaded.getTime())
        .map((o) => o.key.slice(prefix.length))
      return Response.json(ids)
    }

    if (path === '/api/photos' && request.method === 'POST') {
      const type = request.headers.get('content-type') ?? ''
      const size = Number(request.headers.get('content-length'))
      if (!IMAGE_TYPES.includes(type)) return error('Only JPEG, PNG, WebP, GIF or AVIF images', 415)
      if (!(size > 0 && size <= MAX_BYTES)) return error('Images must be under 20 MB', 413)

      const id = crypto.randomUUID()
      await env.BUCKET.put(prefix + id, request.body, { httpMetadata: { contentType: type } })
      return Response.json({ id }, { status: 201 })
    }

    const id = path.match(/^\/api\/photos\/([\w-]+)$/)?.[1]
    if (id && request.method === 'GET') {
      const object = await env.BUCKET.get(prefix + id)
      if (!object) return error('Not found', 404)

      const headers = new Headers({
        etag: object.httpEtag,
        'cache-control': 'private, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      })
      object.writeHttpMetadata(headers)
      return new Response(object.body, { headers })
    }

    return error('Not found', 404)
  },
} satisfies ExportedHandler<Env>
