import { t } from '../i18n';
import { Link, useNavigate } from 'react-router-dom';
import { ServiceLinkBrand } from '../components/ServiceLinkBrand';
import { DEMO_ACCESS_KEY } from '../lib/config';
import { ArrowRight, Check, Sparkles } from 'lucide-react';
export function DemoAccess() {
  const navigate = useNavigate();
  return (
    <main className="access-page">
      <section className="access-card">
        <ServiceLinkBrand />
        <span className="access-spark" aria-hidden="true">
          <Sparkles size={28} />
        </span>
        <span className="eyebrow">{t('LOCAL DEMONSTRATION')}</span>
        <h1>
          {t('Your skills.')}
          <br />
          {t('Your own little corner.')}
        </h1>
        <p>
          {t(
            'Build a service profile that feels like you. Start with a fictional provider and make it your own.',
          )}
        </p>
        <div className="demo-features">
          <span>
            <Check size={16} /> {t('Profile & service catalogue')}
          </span>
          <span>
            <Check size={16} /> {t('Nationwide service areas')}
          </span>
          <span>
            <Check size={16} /> {t('Live preview & publication')}
          </span>
        </div>
        <button
          className="btn-primary"
          onClick={() => {
            sessionStorage.setItem(DEMO_ACCESS_KEY, 'active');
            navigate('/dashboard');
          }}
        >
          {t('Explore the demo')}
          <ArrowRight size={17} />
        </button>
        <p className="tiny">
          {t(
            'Saved on this browser only. Demo publication is visible on this device; it does not create a shareable live website.',
          )}
        </p>
        <Link to="/marketplace">{t('Explore published profiles')}</Link>
        <div className="price-note">
          {t('One plan. All MVP features. 45-day free trial for new providers.')}
          <br />
          <strong>{t('RM49 for your first year')}</strong>
          <small>
            {t('Renew at RM29.70 every 3 months, or RM99 a year — whichever suits you.')}
          </small>
          <small>
            {t('Pay us directly by bank transfer or QR — no card needed to start your trial.')}
          </small>
        </div>
      </section>
    </main>
  );
}
