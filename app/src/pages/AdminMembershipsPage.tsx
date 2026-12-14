import { t } from '../i18n';
import { formatDateMY } from '../i18n/format';
import { useCallback, useEffect, useState } from 'react';
import { membershipBadge } from '../components/MembershipPanel';
import {
  grantMembershipMonths,
  loadAdminMemberships,
  MembershipAccessError,
  MembershipChangedError,
  toRulesState,
  type AdminMembershipRow,
} from '../lib/membershipClient';
import { grantMembership } from '../lib/membershipRules';

/**
 * Mamu's page for granting membership by hand after a WhatsApp payment. The server checks
 * admin rights on every call (401/403); this page only reflects that answer.
 */
export function AdminMembershipsPage() {
  const [rows, setRows] = useState<AdminMembershipRow[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const refresh = useCallback(async () => {
    try {
      setRows(await loadAdminMemberships());
      setError('');
    } catch (e) {
      if (e instanceof MembershipAccessError) setDenied(true);
      else setError('Unable to complete this request. Refresh and try again.');
    }
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  async function grant(row: AdminMembershipRow, months: 3 | 12) {
    if (busy) return;
    const preview = grantMembership(toRulesState(row), months, Date.now());
    if (
      !window.confirm(
        t('Grant {months} months to {name}? New access until: {date}.', {
          months,
          name: row.displayName,
          date: formatDateMY(new Date(preview.newUntil).toISOString()),
        }),
      )
    )
      return;
    setBusy(row.id);
    setError('');
    try {
      await grantMembershipMonths(row.id, months, row.paidUntil);
    } catch (e) {
      if (e instanceof MembershipAccessError) setDenied(true);
      // 409: someone (or another tab) granted first; the reload below shows the result.
      else if (!(e instanceof MembershipChangedError))
        setError('Unable to complete this request. Refresh and try again.');
    } finally {
      await refresh();
      setBusy('');
    }
  }

  if (denied)
    return (
      <section className="panel admin-memberships">
        <p role="alert">{t("You don't have access to this page.")}</p>
      </section>
    );
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>{t('Provider memberships')}</h1>
        </div>
      </div>
      {error && (
        <div className="error-box" role="alert">
          {t(error)}
        </div>
      )}
      {rows === null ? null : (
        <section className="panel admin-memberships">
          <div className="admin-table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th scope="col">{t('Provider')}</th>
                  <th scope="col">{t('Status')}</th>
                  <th scope="col">{t('Access until')}</th>
                  <th scope="col">{t('Reference')}</th>
                  <th scope="col" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td data-label={t('Provider')}>
                      <strong>{row.displayName}</strong>
                      {row.displayName !== row.email && <small>{row.email}</small>}
                    </td>
                    <td data-label={t('Status')}>
                      <span className={`membership-badge status-${row.status}`}>
                        {membershipBadge(row.status)}
                      </span>
                    </td>
                    <td data-label={t('Access until')}>
                      {row.accessUntil ? formatDateMY(row.accessUntil) : '—'}
                    </td>
                    <td data-label={t('Reference')} className="membership-reference">
                      {row.reference}
                    </td>
                    <td>
                      <div className="admin-grant">
                        <button
                          className="btn-secondary"
                          disabled={!!busy}
                          onClick={() => grant(row, 3)}
                        >
                          {t('+3 months')}
                        </button>
                        <button
                          className="btn-secondary"
                          disabled={!!busy}
                          onClick={() => grant(row, 12)}
                        >
                          {t('+12 months')}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
