import { useEffect, useState } from 'react'
import { supabase, configurationError } from '../lib/supabase'
import { AuthContext } from './auth-context'
import { getAuthErrorMessage } from './auth-errors'

export function AuthProvider({ children }) {
  const [signOutError, setSignOutError] = useState('')
  const [notice, setNotice] = useState('')
  const [authState, setAuthState] = useState({
    session: null,
    initializing: true,
    initializationError: null,
  })

  useEffect(() => {
    if (!supabase) return

    let active = true
    let receivedAuthEvent = false

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        if (!active) return
        receivedAuthEvent = true
        setAuthState({ session, initializing: false, initializationError: null })
      },
    )

    // A late session read must never overwrite a newer authentication event.
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active || receivedAuthEvent) return
      if (error) throw error
      setAuthState({
        session: data.session,
        initializing: false,
        initializationError: null,
      })
    }).catch(() => {
      if (!active || receivedAuthEvent) return
      setAuthState({
        session: null,
        initializing: false,
        initializationError: 'Sesiunea nu a putut fi încărcată. Încearcă din nou.',
      })
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  const user = authState.session?.user ?? null
  const storedRole = user?.app_metadata?.role
  const role = ['admin', 'inspector'].includes(storedRole) ? storedRole : null

  async function signIn(email, password) {
    setNotice('')
    setSignOutError('')
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    })
    if (error) throw error
  }

  async function signOut() {
    setSignOutError('')
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' })
      if (error) throw error
    } catch (error) {
      // Local logout may finish before server revocation fails. Keep feedback
      // above the account view so it survives the transition to the login form.
      setSignOutError(getAuthErrorMessage(error, 'Deconectarea nu a reușit. Încearcă din nou.'))
    }
  }

  async function passwordChanged() {
    setNotice('Parola a fost schimbată. Autentifică-te folosind parola nouă.')
    await signOut()
  }

  return (
    <AuthContext.Provider value={{
      ...authState,
      configurationError,
      signOutError,
      notice,
      passwordChanged,
      user,
      role,
      signIn,
      signOut,
    }}>
      {children}
    </AuthContext.Provider>
  )
}
