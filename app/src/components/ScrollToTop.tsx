import { useEffect } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
/**
 * New pages (links, redirects) start at the top. Back/forward (POP) is left alone so the
 * browser can restore the earlier scroll position.
 */
export function ScrollToTop() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    if (navigationType !== 'POP') window.scrollTo(0, 0);
  }, [pathname, navigationType]);
  return null;
}
