// Every public URL the site publishes, with its SEO facts, from one function. The sitemap, llms.txt,
// IndexNow, the SEO health check and each page's own <head> all read this list, so they can never
// disagree about what is public. A new service, guide or product is in here the moment its data
// entry is published.
import { store as defaultStore, type StoreFacts } from '../data/store';
import { SERVICES, CATEGORY_NAMES } from '../data/services';
import { GUIDES } from '../data/guides';
import { PRODUCTS, CATEGORIES, productPath, lowPrice } from '../data/catalog';
import { pathOf, guidePath, forMode, isOnlineShippingPath, type SeoOverrides, type Status } from '../data/content-types';
import { canonicalPath, pageTitle, isPrivatePath, type Crumb } from './seo';
import { storeTokens, plainText, linksIn } from './richtext';
import redirectsJson from '../data/redirects.json';

export type RouteKind = 'page' | 'service' | 'service-hub' | 'guide' | 'guide-index' | 'product' | 'category' | 'shop' | 'translation';
export interface RouteMeta {
  path: string;
  kind: RouteKind;
  title: string;          // full <title>, brand included
  rawTitle: string;       // before the brand is added (for the SERP preview and checks)
  description: string;
  h1: string;
  indexable: boolean;     // in the sitemap and without noindex
  status: Status;
  lastmod?: string;       // YYYY-MM-DD
  lang: 'en' | 'vi';
  alternates?: { lang: string; path: string }[]; // hreflang partners, this page included
  canonical?: string;     // only when it points somewhere else
  ogImage?: string; ogImageAlt?: string;
  links: string[];        // internal links in the content, for the broken-link check
  images: { src: string; alt: string }[];
  crumbs: Crumb[];
  showCrumbs?: boolean;
  blurb?: string;        // short card text (services' `blurb`), used by Related links   // false: the page draws its own trail (Peter's pages); the BreadcrumbList JSON-LD is still added
  section?: string;
}

/** Build drafts too (noindexed, out of the sitemap) for review: SEO_PREVIEW_DRAFTS=1 npm run build. */
export const previewDrafts = (): boolean => {
  try { return (globalThis as any).process?.env?.SEO_PREVIEW_DRAFTS === '1'; } catch { return false; }
};
const built = (status: Status) => status === 'published' || previewDrafts();

/** The plain pages, by hand. Their .astro files read their title and description from here. */
export const STATIC_PAGES: { path: string; title: string; h1: string; description: string; indexable: boolean; lastmod: string; section?: string; ogImage?: string; trail?: Crumb[]; showCrumbs?: boolean }[] = [
  { path: '/', title: '{name}: Shipping, Mailboxes & Printing in Monroe, LA', h1: 'Shipping, mailboxes and printing in Monroe', description: 'UPS, FedEx, USPS and DHL shipping, packing, mailboxes, notary and printing at {street}, Monroe, LA. Open 7 days, weekdays until {weekdayClose}.', indexable: true, lastmod: '2026-11-28' },
  { path: '/about', title: 'About {name}', h1: 'About {name}', description: 'Independently owned shipping and business service center at {street}, Monroe, LA, serving Monroe, West Monroe and Northeast Louisiana.', indexable: true, lastmod: '2026-11-28' },
  { path: '/contact', title: 'Contact Us & Directions', h1: 'Contact {name}', description: 'Call {phone}, get directions to {street}, Monroe, or ask for a shipping quote. Open 7 days a week, weekdays until {weekdayClose}.', indexable: true, lastmod: '2026-11-28' },
  { path: '/ship', title: 'Ship a Package Online: Compare USPS, UPS, FedEx & DHL', h1: 'Ship a package', description: 'Compare USPS, UPS, FedEx and DHL rates for U.S. addresses and buy a label online. Print at home or show the QR code at our Monroe counter.', indexable: true, lastmod: '2026-11-28', section: 'Shipping' },
  { path: '/track', title: 'Track a Package', h1: 'Track a package', description: 'Track a package shipped from {name} with your pickup code or tracking number.', indexable: true, lastmod: '2026-11-28', section: 'Shipping' },
  { path: '/petership', title: 'PeterShip: Our Online Shipping Counter', h1: 'PeterShip', description: 'PeterShip is our own shipping software: compare USPS, UPS, FedEx and DHL, buy labels online, business accounts, batch shipping, returns and pickups.', indexable: true, lastmod: '2026-11-28' },
  { path: '/developers', title: 'Shipping API for Developers', h1: 'API for developers', description: 'The PeterShip public API: rates, labels, tracking, batches and pickups for business accounts, with an OpenAPI description.', indexable: true, lastmod: '2026-11-28' },
  { path: '/guides', title: 'Shipping, Mailbox & Business Guides', h1: 'Guides', description: 'Plain answers about shipping, packing, mailboxes, returns and business services from the counter at {name} in Monroe, LA.', indexable: true, lastmod: '2026-11-28' },
  { path: '/privacy', title: 'Website Privacy & Cookies', h1: 'Website privacy and cookies', description: 'How the {name} website uses cookies and analytics, what is never collected, and how to change your choice.', indexable: true, lastmod: '2026-11-28' },
  { path: '/terms', title: 'Terms and Conditions', h1: 'Terms and Conditions', description: 'The terms for the {name} website, online services and text messages, including how to stop texts.', indexable: true, lastmod: '2026-12-07' },
  // Peter's pages (v1.94-v1.95). Their own markup and wording stay as they are; these entries only give them
  // their search title and description, sitemap entry and breadcrumbs data. They draw their own trail.
  { path: '/printing', title: 'Custom Printing in Monroe, LA: Cards, Banners & T-Shirts', h1: 'Printing', description: 'Business cards, banners, yard signs, custom t-shirts, pens and promo items, printed for you and picked up at {name} on Forsythe Ave in Monroe.', indexable: true, lastmod: '2026-11-28', showCrumbs: false },
  { path: '/printing/banners', title: 'Banners & Yard Signs in Monroe, LA', h1: 'Banners & Yard Signs', description: 'Vinyl banners and yard signs in the size you need, printed with your design and ready to hang or stake. Order from {name} in Monroe, LA.', indexable: true, lastmod: '2026-11-28', trail: [{ name: 'Printing', path: '/printing' }], showCrumbs: false },
  { path: '/printing/t-shirts', title: 'Custom T-Shirts in Monroe, LA', h1: 'Custom T-Shirts', description: 'Custom t-shirts with your logo or design for your business, team, church or family, from a dozen shirts up. From {name} in Monroe, LA.', indexable: true, lastmod: '2026-11-28', trail: [{ name: 'Printing', path: '/printing' }], showCrumbs: false },
  { path: '/printing/promo', title: 'Custom Pens & Promo Items in Monroe, LA', h1: 'Pens & Promo Items', description: 'Pens and other giveaways printed with your business name and logo, so customers remember you. Order from {name} in Monroe, LA.', indexable: true, lastmod: '2026-11-28', trail: [{ name: 'Printing', path: '/printing' }], showCrumbs: false },
  // The editor and the order review are steps of a purchase, not landing pages: /cards is the indexable one.
  { path: '/cards/design', title: 'Business Card Designer', h1: 'Design your business cards', description: 'Design your own business cards in the browser, pay online and pick them up at {name} in Monroe.', indexable: false, lastmod: '2026-11-28', showCrumbs: false },
  { path: '/cards/review', title: 'Review Your Business Card Order', h1: 'Review your order', description: 'Check your business cards and the total, then pay on Stripe\'s secure page.', indexable: false, lastmod: '2026-11-28', showCrumbs: false },
  // Reserving a box is the step after the search landing page /mailboxes/physical, which links here. Kept out of
  // search so the two do not compete; it shows each signed-in customer their own box, too.
  { path: '/mailbox', title: 'Reserve a Mailbox', h1: 'Rent a mailbox', description: 'Reserve a private mailbox at {name} online, then finish at the counter with two IDs and USPS Form 1583.', indexable: false, lastmod: '2026-11-28', trail: [{ name: 'Mailboxes', path: '/mailboxes' }], showCrumbs: false },
];

export interface RouteOpts { store?: StoreFacts }

const filled = (s: StoreFacts) => { const tk = storeTokens(s); return (t: string) => plainText(t, tk); };
const crumbsFor = (_path: string, trail: Crumb[]): Crumb[] => [{ name: 'Home', path: '/' }, ...trail].filter((c, i, a) => a.findIndex((x) => x.path === c.path) === i);

function applySeo(r: RouteMeta, seo: SeoOverrides | undefined, brand: string, fill: (t: string) => string): RouteMeta {
  if (!seo) return r;
  if (seo.title) { r.rawTitle = fill(seo.title); r.title = pageTitle(r.rawTitle, brand); }
  if (seo.description) r.description = fill(seo.description);
  if (seo.canonical) r.canonical = seo.canonical;
  if (seo.noindex) r.indexable = false;
  if (seo.ogImage) { r.ogImage = seo.ogImage; r.ogImageAlt = seo.ogImageAlt; }
  if (r.canonical && canonicalPath(r.canonical) !== r.path) r.indexable = false; // a page pointing elsewhere is not listed itself
  return r;
}

/** Every route the build publishes. Drafts are left out unless previewDrafts() is on, and then they are noindexed. */
export function allRoutes(opts: RouteOpts = {}): RouteMeta[] {
  const s = opts.store ?? defaultStore;
  const fill = filled(s);
  const brand = s.name;
  const out: RouteMeta[] = [];
  const tk = { ...storeTokens(s) };

  for (const p of STATIC_PAGES) {
    const rawTitle = fill(p.title);
    out.push({ path: p.path, kind: p.path === '/guides' ? 'guide-index' : 'page', rawTitle, title: pageTitle(rawTitle, brand), description: fill(p.description), h1: fill(p.h1), indexable: p.indexable, status: 'published', lastmod: p.lastmod, lang: 'en', links: [], images: [], crumbs: p.path === '/' ? [] : crumbsFor(p.path, [...(p.trail ?? []), { name: fill(p.h1), path: p.path }]), showCrumbs: p.showCrumbs, section: p.section, ogImage: p.ogImage });
  }

  for (const sv of SERVICES) {
    if (!built(sv.status)) continue;
    const path = pathOf(sv);
    const hub = SERVICES.find((x) => x.category === sv.category && !x.slug);
    const trail: Crumb[] = sv.slug ? [{ name: CATEGORY_NAMES[sv.category], path: pathOf({ category: sv.category, slug: '' }) }, { name: sv.name, path }] : [{ name: sv.name, path }];
    const on = s.onlineShipping;
    const text = [sv.intro, ...forMode(sv.sections, on).flatMap((x) => [...(x.body ?? []), ...(x.list ?? [])]), ...forMode(sv.faqs, on).map((f) => f.a)].join('\n');
    const rawTitle = fill(sv.title);
    const vi = sv.translations?.vi;
    const viBuilt = vi && built(vi.status);
    const alternates = viBuilt && vi.status === 'published' && sv.status === 'published' ? [{ lang: 'en', path }, { lang: 'vi', path: vi.path }] : undefined;
    out.push(applySeo({
      path, kind: sv.slug ? 'service' : 'service-hub', rawTitle, title: pageTitle(rawTitle, brand), description: fill(sv.description), h1: fill(sv.h1),
      indexable: sv.status === 'published', status: sv.status, lastmod: sv.updated, lang: 'en', alternates,
      links: [...linksIn(text), ...sv.related, ...(sv.cta ?? []).map((c) => c.href).filter((h) => h.startsWith('/') && (on || !isOnlineShippingPath(h)))],
      images: sv.image ? [sv.image] : [], crumbs: crumbsFor(path, trail), section: CATEGORY_NAMES[sv.category], blurb: sv.blurb,
    }, sv.seo, brand, fill));
    if (hub && hub.status !== 'published' && sv.slug) out[out.length - 1].links.push(pathOf(hub));
    if (viBuilt) {
      const vt = fill(vi.title);
      const vtext = [vi.intro, ...vi.sections.flatMap((x) => [...(x.body ?? []), ...(x.list ?? [])]), ...vi.faqs.map((f) => f.a)].join('\n');
      out.push({ path: vi.path, kind: 'translation', rawTitle: vt, title: pageTitle(vt, brand), description: fill(vi.description), h1: fill(vi.h1), indexable: vi.status === 'published' && sv.status === 'published', status: vi.status, lastmod: vi.updated, lang: 'vi', alternates, links: linksIn(vtext), images: [], crumbs: [{ name: 'Trang chủ', path: '/' }, { name: vi.name, path: vi.path }] });
    }
  }

  const guides = GUIDES.filter((g) => built(g.status));
  for (const g of guides) {
    const path = guidePath(g);
    const rawTitle = fill(g.seoTitle ?? g.title);
    const text = [g.summary, ...forMode(g.sections, s.onlineShipping).flatMap((x) => [...(x.body ?? []), ...(x.list ?? [])]), ...forMode(g.faqs ?? [], s.onlineShipping).map((f) => f.a)].join('\n');
    out.push(applySeo({ path, kind: 'guide', rawTitle, title: pageTitle(rawTitle, brand), description: fill(g.description), h1: fill(g.title), indexable: g.status === 'published', status: g.status, lastmod: g.updated, lang: 'en', links: [...linksIn(text), ...g.related], images: g.image ? [g.image] : [], crumbs: crumbsFor(path, [{ name: 'Guides', path: '/guides' }, { name: fill(g.title), path }]), section: 'Guides' }, g.seo, brand, fill));
  }

  // Products. /printing (Peter's page) is the shop hub, so no /shop hub or category pages are generated;
  // a product with its own page (path) is registered at that path.
  const prods = PRODUCTS.filter((p) => built(p.status));
  for (const p of prods) {
    const path = productPath(p);
    const ptk = { ...tk, low: `$${lowPrice(p).toFixed(2)}`, quantities: p.variants.map((v) => v.name.replace(/ cards$/, '')).join(', ').replace(/, ([^,]*)$/, ' or $1') };
    const pf = (t: string) => plainText(t, ptk);
    const cat = CATEGORIES.find((c) => c.slug === p.category);
    const rawTitle = pf(p.title);
    out.push(applySeo({ path, kind: 'product', rawTitle, title: pageTitle(rawTitle, brand), description: pf(p.description), h1: pf(p.h1), indexable: p.status === 'published', status: p.status, lastmod: p.updated, lang: 'en', links: [...p.related, ...(p.designUrl ? [p.designUrl] : [])], images: p.images, crumbs: crumbsFor(path, [{ name: 'Printing', path: '/printing' }, { name: cat?.name ?? p.name, path }]), showCrumbs: !p.path, ogImage: p.images[0]?.src, ogImageAlt: p.images[0]?.alt, section: cat?.name }, p.seo, brand, pf));
  }

  for (const r of out) {
    // Online shipping switched off: its pages stay reachable but out of search engines and the sitemap.
    if (!s.onlineShipping && isOnlineShippingPath(r.path)) r.indexable = false;
    if (isPrivatePath(r.path)) r.indexable = false;
    if (r.status !== 'published') r.indexable = false;
  }
  return out;
}

/** The routes search engines should see: indexable, published, canonical to themselves. */
export const indexableRoutes = (opts: RouteOpts = {}) => allRoutes(opts).filter((r) => r.indexable);

/** The meta for one path; pages call this so their <head> matches the sitemap exactly. */
export function routeMeta(path: string, opts: RouteOpts = {}): RouteMeta | undefined {
  const p = canonicalPath(path);
  return allRoutes(opts).find((r) => r.path === p);
}

/** Old or alternative URLs that should 301 to the current one, from src/data/redirects.json (one list for
 *  the Cloudflare _redirects file the build writes, the middleware and the tests). */
export const LEGACY_REDIRECTS: Record<string, string> = redirectsJson.redirects;
