export function getAuthErrorMessage(error, fallback) {
  if (error?.code === 'invalid_credentials') {
    return 'Emailul sau parola sunt incorecte.'
  }
  if (error?.code === 'email_not_confirmed') {
    return 'Adresa de email trebuie confirmată înainte de autentificare. Contactează administratorul.'
  }
  if (error?.status === 429) {
    return 'Prea multe încercări. Așteaptă puțin și încearcă din nou.'
  }
  if (error?.name === 'AuthRetryableFetchError' || error instanceof TypeError) {
    return 'Conexiunea nu a reușit. Verifică accesul la internet și încearcă din nou.'
  }
  return fallback
}
