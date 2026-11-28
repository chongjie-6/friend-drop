import { betterAuth } from 'better-auth'

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
const MAX_BYTES = 20 * 1024 * 1024

const createAuth = (env: Env, url: URL) =>
  betterAuth({
    database: env.DB,
    secret: env.BETTER_AUTH_SECRET,
    baseURL: url.origin,
    emailAndPassword: { enabled: true },
  })

const error = (message: string, status: number) => Response.json({ error: message }, { status })

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === '/api/health') {
      const db = await env.DB.prepare('select 1 as ok').first()
      return Response.json({ db })
    }

    const auth = createAuth(env, url)
    if (url.pathname.startsWith('/api/auth/')) return auth.handler(request)

    const session = await auth.api.getSession({ headers: request.headers })
    if (!session) return error('Unauthorized', 401)
    const prefix = `${session.user.id}/`

    if (url.pathname === '/api/photos' && request.method === 'GET') {
      const { objects } = await env.BUCKET.list({ prefix })
      const ids = objects
        .sort((a, b) => b.uploaded.getTime() - a.uploaded.getTime())
        .map((o) => o.key.slice(prefix.length))
      return Response.json(ids)
    }

    if (url.pathname === '/api/photos' && request.method === 'POST') {
      const type = request.headers.get('content-type') ?? ''
      const size = Number(request.headers.get('content-length'))
      if (!IMAGE_TYPES.includes(type)) return error('Only JPEG, PNG, WebP, GIF or AVIF images', 415)
      if (!(size > 0 && size <= MAX_BYTES)) return error('Images must be under 20 MB', 413)

      const id = crypto.randomUUID()
      await env.BUCKET.put(prefix + id, request.body, { httpMetadata: { contentType: type } })
      return Response.json({ id }, { status: 201 })
    }

    const id = url.pathname.match(/^\/api\/photos\/([\w-]+)$/)?.[1]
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
