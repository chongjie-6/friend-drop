export type Viewer = { id: string; isAdmin: boolean }

export const error = (message: string, status: number) => Response.json({ error: message }, { status })

/** Null when it isn't JSON. What it holds still needs checking. */
export const readBody = <T = unknown>(request: Request) => request.json<T>().catch(() => null)
