// Fictional provider profiles shared by the D1 profile tests and the Postgres parity test.
// Not a test file (tests/*.test.ts is the glob).
export const ref = (id: string) => `/api/media/${id}.webp`;
export const webp = (n: number) => 'data:image/webp;base64,' + 'A'.repeat(n);

export function makeupProfile(slug = 'kak-solek-test'): Record<string, any> {
  return {
    name: 'Kak Solek Test',
    slug,
    headline: 'Bridal and event makeup',
    category: 'makeup',
    bio: 'Fictional makeup profile for tests.',
    base: 'George Town',
    experienceYears: 4,
    languages: 'BM, EN',
    whatsapp: '60123456789',
    showWhatsapp: true,
    photo: '',
    banner: '',
    bannerPosition: 50,
    social: { facebook: 'https://www.facebook.com/solek', instagram: '', threads: 'https://threads.net/@solek' },
    gallery: [],
    accent: 'plum',
    coverage: [
      { stateId: 'my-07', wholeState: false, subdivisionIds: ['my-07-04', 'my-07-05'] },
      { stateId: 'my-02', wholeState: true, subdivisionIds: [] },
    ],
    services: [
      { id: 'bridal', name: 'Bridal makeup', description: 'Full look.', price: 450, priceBasis: 'package', durationMinutes: 180, delivery: 'in-person' },
      { id: 'quote', name: 'Group booking', description: '', price: null, priceBasis: 'quote', durationMinutes: null, delivery: 'both' },
    ],
  };
}

export function photographyProfile(slug = 'lensa-test', pictures: string[] = ['', '']): Record<string, any> {
  return {
    ...makeupProfile(slug),
    name: 'Lensa Test Studio',
    category: 'photography',
    accent: 'ocean',
    services: [
      { id: 'wedding', name: 'Wedding coverage', description: '', price: 1500, priceBasis: 'day', durationMinutes: null, delivery: 'in-person' },
    ],
    gallery: [],
    portfolio: [
      {
        id: 'p1',
        title: 'Garden wedding',
        description: 'Fictional project.',
        serviceId: 'wedding',
        pictures: pictures.map((src, i) => ({ id: `g${i}`, src: src || webp(100), caption: '' })),
      },
      { id: 'p2', title: 'Portraits', description: '', serviceId: '', pictures: [] },
    ],
  };
}

/** Each variant breaks exactly one sl_valid_profile rule (plus a few that stay valid). */
export function variants(): [string, Record<string, any>][] {
  const m = makeupProfile;
  const p = photographyProfile;
  const set = (base: Record<string, any>, f: (x: Record<string, any>) => void) => {
    const x = structuredClone(base);
    f(x);
    return x;
  };
  return [
    ['unknown key', set(m(), (x) => (x.extra = 1))],
    ['missing key', set(m(), (x) => delete x.accent)],
    ['slug uppercase', set(m(), (x) => (x.slug = 'Kak-solek'))],
    ['slug double hyphen', set(m(), (x) => (x.slug = 'kak--solek'))],
    ['slug too short', set(m(), (x) => (x.slug = 'ab'))],
    ['name only spaces', set(m(), (x) => (x.name = '   '))],
    ['name only tabs (valid: trim strips spaces only)', set(m(), (x) => (x.name = '\t\t'))],
    ['name 80 emoji (valid)', set(m(), (x) => (x.name = '😀'.repeat(80)))],
    ['name 81 emoji', set(m(), (x) => (x.name = '😀'.repeat(81)))],
    ['name 80 chars plus spaces (valid)', set(m(), (x) => (x.name = '  ' + 'a'.repeat(80) + '  '))],
    ['bio 1500 emoji (valid)', set(m(), (x) => (x.bio = '🌸'.repeat(1500)))],
    ['languages 121 chars', set(m(), (x) => (x.languages = 'a'.repeat(121)))],
    ['whatsapp hidden but set', set(m(), (x) => (x.showWhatsapp = false))],
    ['whatsapp bad format', set(m(), (x) => (x.whatsapp = '0123456789'))],
    ['experience fractional', set(m(), (x) => (x.experienceYears = 2.5))],
    ['experience as string', set(m(), (x) => (x.experienceYears = '4'))],
    ['bad social host', set(m(), (x) => (x.social.instagram = 'https://instagram.com.evil.example/x'))],
    ['social with <', set(m(), (x) => (x.social.facebook = 'https://facebook.com/<x>'))],
    ['social with backslash', set(m(), (x) => (x.social.facebook = 'https://facebook.com/a\\b'))],
    ['social uppercase host (valid)', set(m(), (x) => (x.social.instagram = 'HTTPS://WWW.INSTAGRAM.COM/Solek'))],
    ['social line separator (valid)', set(m(), (x) => (x.social.threads = 'https://threads.com/a b'))],
    ['social 501 chars', set(m(), (x) => (x.social.facebook = 'https://facebook.com/' + 'a'.repeat(480)))],
    ['photo data URI too long', set(m(), (x) => (x.photo = webp(180000)))],
    ['photo data URI (valid shape)', set(m(), (x) => (x.photo = webp(1000)))],
    ['photo png data URI', set(m(), (x) => (x.photo = 'data:image/png;base64,AAAA'))],
    ['banner position 101', set(m(), (x) => (x.bannerPosition = 101))],
    ['banner null', set(m(), (x) => (x.banner = null))],
    ['9 gallery items', set(m(), (x) => (x.gallery = Array.from({ length: 9 }, (_, i) => ({ id: `g${i}`, src: webp(10), caption: '' }))))],
    ['8 gallery items (valid)', set(m(), (x) => (x.gallery = Array.from({ length: 8 }, (_, i) => ({ id: `g${i}`, src: webp(10), caption: '' }))))],
    ['duplicate gallery ids', set(m(), (x) => (x.gallery = [{ id: 'a', src: webp(10), caption: '' }, { id: 'a', src: webp(10), caption: '' }]))],
    ['gallery empty src', set(m(), (x) => (x.gallery = [{ id: 'a', src: '', caption: '' }]))],
    ['duplicate service ids', set(m(), (x) => (x.services[1].id = 'bridal'))],
    ['price null without quote', set(m(), (x) => (x.services[0].price = null))],
    ['price over limit', set(m(), (x) => (x.services[0].price = 100001))],
    ['durationMinutes 14', set(m(), (x) => (x.services[0].durationMinutes = 14))],
    ['durationMinutes 15 (valid)', set(m(), (x) => (x.services[0].durationMinutes = 15))],
    ['service name spaces', set(m(), (x) => (x.services[0].name = '  '))],
    ['unknown state', set(m(), (x) => (x.coverage[0].stateId = 'my-99'))],
    ['unknown subdivision', set(m(), (x) => (x.coverage[0].subdivisionIds = ['my-07-99']))],
    ['subdivision of another state', set(m(), (x) => (x.coverage[0].subdivisionIds = ['my-02-01']))],
    ['whole state with districts', set(m(), (x) => (x.coverage[1].subdivisionIds = ['my-02-01']))],
    ['duplicate coverage state', set(m(), (x) => (x.coverage[1].stateId = 'my-07'))],
    ['no services', set(m(), (x) => (x.services = []))],
    ['gallery and portfolio both filled', set(p(), (x) => (x.gallery = [{ id: 'a', src: webp(10), caption: '' }]))],
    ['portfolio serviceId missing', set(p(), (x) => (x.portfolio[0].serviceId = 'nope'))],
    ['portfolio 7 projects', set(p(), (x) => (x.portfolio = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, title: 'T', description: '', serviceId: '', pictures: [] }))))],
    [
      'portfolio 25 pictures',
      set(p(), (x) => {
        x.portfolio[0].pictures = Array.from({ length: 13 }, (_, i) => ({ id: `a${i}`, src: webp(10), caption: '' }));
        x.portfolio[1].pictures = Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, src: webp(10), caption: '' }));
      }),
    ],
    [
      'portfolio 24 pictures (valid)',
      set(p(), (x) => {
        x.portfolio[0].pictures = Array.from({ length: 12 }, (_, i) => ({ id: `a${i}`, src: webp(10), caption: '' }));
        x.portfolio[1].pictures = Array.from({ length: 12 }, (_, i) => ({ id: `b${i}`, src: webp(10), caption: '' }));
      }),
    ],
    ['duplicate project ids', set(p(), (x) => (x.portfolio[1].id = 'p1'))],
    ['project title spaces', set(p(), (x) => (x.portfolio[0].title = '   '))],
    ['picture with extra key', set(p(), (x) => (x.portfolio[0].pictures[0].alt = ''))],
    ['not an object', [] as any],
  ];
}
