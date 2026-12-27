import { createAuthClient } from 'better-auth/client'
import { REPLY_TIME } from './api.ts'

export const auth = createAuthClient({ fetchOptions: { timeout: REPLY_TIME } })

export const signInWithGoogle = () =>
  auth.signIn.social({ provider: 'google', callbackURL: '/', errorCallbackURL: '/' })
