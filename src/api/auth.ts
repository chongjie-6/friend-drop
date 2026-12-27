import { createAuthClient } from 'better-auth/client'
import { REPLY_TIME } from './api.ts'

export const auth = createAuthClient({ fetchOptions: { timeout: REPLY_TIME } })

/** Resolves with an error if it can't get as far as Google. */
export const signInWithGoogle = () =>
  auth.signIn.social({ provider: 'google', callbackURL: '/', errorCallbackURL: '/' }).catch((error) => ({ error }))
