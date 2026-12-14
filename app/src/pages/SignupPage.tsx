import { t } from '../i18n';
import { useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { ServiceLinkBrand } from '../components/ServiceLinkBrand';
import { signUp } from '../lib/authClient';
import { usingD1 } from '../lib/config';
import { useAuth } from '../hooks/useAuth';
export function SignupPage() {
  const { user } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await signUp(email.trim(), usingD1 ? undefined : password);
      setSent(true);
    } catch {
      setError(t('Unable to create your account. Please try again.'));
    } finally {
      setBusy(false);
    }
  }
  if (user) return <Navigate to="/dashboard" replace />;
  return (
    <main className="access-page">
      <section className="access-card">
        <ServiceLinkBrand />
        <h1>{t('Make your services easy to find.')}</h1>
        <p>{t('One plan. All MVP features. 45-day free trial for new providers.')}</p>
        <div className="price-note">
          {t('RM49 for your first year')}
          <br />
          <strong>
            {t('Renew at RM29.70 every 3 months, or RM99 a year — whichever suits you.')}
          </strong>
          <small>
            {t('Pay us directly by bank transfer or QR — no card needed to start your trial.')}
          </small>
        </div>
        {sent ? (
          <p role="status">
            {t(
              'Check your email to confirm your account. If it already exists, sign in or reset your password.',
            )}
          </p>
        ) : (
          <form onSubmit={submit}>
            <label>
              {t('Email')}
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                aria-describedby={usingD1 ? 'signup-email-help' : undefined}
              />
            </label>
            {usingD1 ? (
              <p className="tiny" id="signup-email-help">
                {t("We'll email you a link. Open it to confirm your email and set your password.")}
              </p>
            ) : (
              <label>
                {t('Password')}
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
            <button className="btn-primary" disabled={busy}>
              {busy ? t('Creating account…') : t('Create account')}
            </button>
          </form>
        )}
        {error && <p role="alert">{t(error)}</p>}
        <Link to="/login">{t('Already have an account? Sign in')}</Link>
        <p className="tiny">{t('Your 45-day trial starts once you confirm your email.')}</p>
      </section>
    </main>
  );
}
