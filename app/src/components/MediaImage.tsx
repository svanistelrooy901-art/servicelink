import { t } from '../i18n';
import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { isMediaReference } from '../lib/mediaReference';
import { getAccessToken } from '../lib/session';
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
export function MediaImage({
  src = '',
  access,
  ...props
}: ImgHTMLAttributes<HTMLImageElement> & { access?: { id: string; token: string } }) {
  const [loaded, setLoaded] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!isMediaReference(src)) return;
    let active = true,
      object = '';
    const controller = new AbortController();
    setLoaded('');
    setFailed(false);
    (async () => {
      let response: Response;
      if (access)
        response = await fetch('/api/media/read', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref: src, bookingId: access.id, token: access.token }),
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: controller.signal,
        });
      else {
        // Signed-in owners send their session first: their unpublished uploads are private,
        // so an anonymous first try would log a 404 before the retry. Anonymous visitors
        // never send a token. If the signed-in read fails for any reason (expired session,
        // a server hiccup), retry anonymously so a public image still loads.
        const token = await getAccessToken();
        const read = (headers?: HeadersInit) =>
          fetch(src, {
            ...(headers ? { headers } : {}),
            cache: 'no-store',
            referrerPolicy: 'no-referrer',
            signal: controller.signal,
          });
        response = token ? await read({ Authorization: `Bearer ${token}` }) : await read();
        if (token && !response.ok) response = await read();
      }
      if (!response.ok) throw new Error(t('Image unavailable.'));
      object = URL.createObjectURL(await response.blob());
      if (active) setLoaded(object);
      else URL.revokeObjectURL(object);
    })().catch(() => {
      if (active) {
        setLoaded('');
        setFailed(true);
      }
    });
    return () => {
      active = false;
      controller.abort();
      if (object) URL.revokeObjectURL(object);
    };
  }, [src, access?.id, access?.token]);
  if (isMediaReference(src) && !loaded)
    // Placeholder while loading or after a failure: a transparent pixel (CSP allows data:)
    // instead of an <img> without src, which some browsers draw as a broken image.
    return (
      <img
        {...props}
        src={BLANK}
        className={[props.className, 'media-loading', failed && 'media-failed']
          .filter(Boolean)
          .join(' ')}
      />
    );
  return <img {...props} src={isMediaReference(src) ? loaded : src} />;
}
