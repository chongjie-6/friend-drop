export type Viewer = { id: string; isAdmin: boolean }

export const error = (message: string, status: number) => Response.json({ error: message }, { status })
