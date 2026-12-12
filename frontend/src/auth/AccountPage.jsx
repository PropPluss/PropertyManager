import { useState } from 'react'
import { AccountIcon } from './AccountIcon'
import { PasswordChangeForm } from './PasswordChangeForm'
import './account.css'

export function AccountPage({ user, onPasswordChanged }) {
  const [changingPassword, setChangingPassword] = useState(false)
  const roleLabel = user.role === 'admin' ? 'Administrator' : 'Inspector'
  const displayName = user.displayName?.trim()
  const initials = (displayName || user.email || roleLabel).split(/\s+/).slice(0, 2)
    .map(part => Array.from(part)[0]).join('').toLocaleUpperCase('ro-RO')

  return (
    <section className="account-page" aria-labelledby="account-title">
      <header className="account-page-heading">
        <p className="account-eyebrow">Setări personale</p>
        <h1 id="account-title">Contul tău</h1>
        <p>Informațiile profilului și securitatea contului, într-un singur loc.</p>
      </header>

      <div className="account-grid">
        <section className="account-panel" aria-labelledby="profile-title">
          <div className="account-profile-header">
            <div className="account-avatar" aria-hidden="true">{initials}</div>
            <div className="account-profile-name">
              <p className="account-caption">Profilul tău</p>
              <h2 id="profile-title">{displayName || 'Cont personal'}</h2>
              <span className="account-role-badge"><AccountIcon name="shield" />{roleLabel}</span>
            </div>
          </div>

          <dl className="account-info">
            <div>
              <dt>Adresă de email</dt>
              <dd>{user.email || 'Nespecificată'}</dd>
            </div>
          </dl>
          <p className="account-profile-note">
            {user.role === 'admin'
              ? 'Ai acces la administrarea proprietăților și a conturilor de inspectori.'
              : 'Pentru actualizarea datelor contului, contactează administratorul.'}
          </p>
        </section>

        <section className="account-panel account-security" aria-labelledby="security-title">
          <div className="account-security-heading">
            <span className="account-icon-tile"><AccountIcon name="key" /></span>
            <div>
              <h2 id="security-title">{changingPassword ? 'Schimbă parola' : 'Securitate'}</h2>
              <p>{changingPassword ? 'Alege o parolă nouă pentru contul tău.' : 'Păstrează accesul la cont în siguranță.'}</p>
            </div>
          </div>

          {changingPassword ? (
            <PasswordChangeForm autoFocus onSuccess={onPasswordChanged} onCancel={() => setChangingPassword(false)} />
          ) : (
            <>
              <div className="account-password-summary">
                <span>Parola contului</span>
                <span className="account-password-dots" aria-label="Parolă ascunsă">••••••••••</span>
              </div>
              <button className="primary-button account-password-button" onClick={() => setChangingPassword(true)}>
                Schimbă parola <AccountIcon name="arrow" />
              </button>
            </>
          )}
          <p className="account-security-note">
            După schimbarea parolei, te vei autentifica din nou cu parola nouă.
          </p>
        </section>
      </div>
    </section>
  )
}
