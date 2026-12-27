import { createAuthClient } from 'better-auth/client'

export const auth = createAuthClient()

export const signInWithGoogle = () =>
  auth.signIn.social({ provider: 'google', callbackURL: '/', errorCallbackURL: '/' })
