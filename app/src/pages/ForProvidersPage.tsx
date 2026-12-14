import { t } from '../i18n';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Check } from 'lucide-react';
import marketHeroPhoto from '../assets/marketplace-hero.jpg';
import { ServiceLinkBrand } from '../components/ServiceLinkBrand';
import { useAuth } from '../hooks/useAuth';
export function ForProvidersPage() {
  const { user } = useAuth();
  const steps = [
    t('Sign up and complete your profile'),
    t('Customers find you on Service Link'),
    t('Get booking requests in your dashboard'),
    t('You handle the booking and payment directly with your customer'),
  ];
  const ticks = [
    t('One simple profile — no hassle'),
    t('Visible to customers across Malaysia'),
    t('No commission cut — you keep 100% of what you charge'),
    t('Start free for 45 days'),
  ];
  return (
    <div className="marketplace-page">
      <header className="public-header">
        <Link to="/marketplace">
          <ServiceLinkBrand />
        </Link>
        {user ? (
          <Link className="btn-secondary" to="/dashboard">
            {t('Provider workspace')}
            <ArrowUpRight size={15} />
          </Link>
        ) : (
          <Link className="btn-secondary" to="/login">
            {t('Sign In')}
          </Link>
        )}
      </header>
      <main className="marketplace-main">
        <section
          className="market-hero provider-sales-hero"
          style={{ backgroundImage: `url(${marketHeroPhoto})` }}
        >
          <h1>{t('List your services. Let customers find you.')}</h1>
          <p>{t('45 days free trial, no credit card needed.')}</p>
          <Link className="btn-primary" to="/signup">
            {t('Create your free account')}
          </Link>
        </section>
        <h2 className="provider-sales-heading">{t('How it works')}</h2>
        <ol className="provider-sales-steps">
          {steps.map((step, i) => (
            <li className="provider-sales-step" key={step}>
              <span className="provider-sales-step-number">{i + 1}</span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <h2 className="provider-sales-heading">{t('Why join Service Link')}</h2>
        <ul className="provider-sales-ticks">
          {ticks.map((tick) => (
            <li key={tick}>
              <Check size={17} />
              <span>{tick}</span>
            </li>
          ))}
        </ul>
        <section className="access-card provider-sales-price">
          <h2>{t('Make your services easy to find.')}</h2>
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
          <p className="tiny">{t('Your 45-day trial starts once you confirm your email.')}</p>
        </section>
        <div className="provider-sales-cta">
          <Link className="btn-primary" to="/signup">
            {t('Create your free account')}
          </Link>
        </div>
        <p className="market-footer">{t('Service Link · A Digital Sambal product')}</p>
      </main>
    </div>
  );
}
