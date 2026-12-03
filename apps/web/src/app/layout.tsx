import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { BrandMark } from '@/components/brand-mark';
import './globals.css';

const GITHUB_REPO = 'https://github.com/asgerami/revenant';
const MCP_PACKAGE = 'https://www.npmjs.com/package/revenant-mcp';

const DEFAULT_TITLE = 'Revenant — Dependency afterlife intelligence';
const DESCRIPTION = 'Find stalled, vulnerable, deprecated, and archived npm dependencies, then get a test-verified path to replace them.';

const PRODUCTION_URL = 'https://revenant-jet.vercel.app';

/**
 * Absolute base for share-image URLs, read server-side from NEXT_APP_URL.
 * A missing or malformed value falls back to production, and so does a localhost value
 * in a Vercel production build, which would otherwise point link previews at a dev machine.
 */
function appUrl(): URL {
  const fallback = new URL(PRODUCTION_URL);
  let url: URL;
  try {
    url = new URL(process.env.NEXT_APP_URL || PRODUCTION_URL);
  } catch {
    return fallback;
  }
  if (process.env.VERCEL_ENV === 'production' && /^(localhost|127\.0\.0\.1)$/.test(url.hostname)) return fallback;
  return url;
}

const SHARE_IMAGE = {
  url: '/og.jpg',
  width: 1200,
  height: 630,
  alt: 'A moonlit Revenant cemetery: a living tree, a mossy stone, a cracked stone, a skull tombstone and a zombie rising.',
};

const JSON_LD = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'Revenant',
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'Web, Linux, macOS, Windows',
  url: PRODUCTION_URL,
  codeRepository: GITHUB_REPO,
  downloadUrl: MCP_PACKAGE,
  license: 'https://opensource.org/license/mit',
  description: DESCRIPTION,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  featureList: [
    'Detect deprecated, archived and abandoned npm dependencies',
    'Classify packages as ALIVE, DORMANT, DYING, DEAD or ZOMBIE',
    'Prescribe maintained replacements and native APIs',
    'Migrate code through a Kiro power with tests before and after',
    'Expose scan, classify, replacement, usage and verification tools over MCP',
  ],
};

export const metadata: Metadata = {
  metadataBase: appUrl(),
  title: {
    default: DEFAULT_TITLE,
    template: '%s · Revenant',
  },
  description: DESCRIPTION,
  applicationName: 'Revenant',
  authors: [{ name: 'Amir Aman Abeti', url: GITHUB_REPO }],
  creator: 'Amir Aman Abeti',
  category: 'developer tools',
  keywords: [
    'dead dependencies',
    'deprecated npm packages',
    'dependency health',
    'dependency migration',
    'Kiro power',
    'Model Context Protocol',
    'MCP server',
    'OSV',
    'npm security',
  ],
  alternates: { canonical: '/' },
  robots: { index: true, follow: true },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    siteName: 'Revenant',
    title: DEFAULT_TITLE,
    description: DESCRIPTION,
    images: [SHARE_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: DEFAULT_TITLE,
    description: DESCRIPTION,
    images: [SHARE_IMAGE.url],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#07080f',
};

export default function RootLayout({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <html lang="en">
      <body>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(JSON_LD) }} />
        <a href="#main" className="sr-skip">Skip to content</a>
        <header className="site-header">
          <div className="site-shell header-inner">
            <Link href="/" className="brand-link" aria-label="Revenant home">
              <BrandMark className="brand-mark" />
              <span>Revenant</span>
            </Link>
            <nav className="header-nav" aria-label="Main navigation">
              <a href="/#how-it-works">How it works</a>
              <a href="/#lifecycle">Lifecycle</a>
              <a href={GITHUB_REPO} target="_blank" rel="noreferrer">GitHub<span className="sr-only"> (opens in a new tab)</span></a>
              <a href="/#scan" className="header-scan">Scan a repo</a>
            </nav>
          </div>
        </header>
        {children}
        <footer className="site-footer">
          <div className="site-shell footer-grid">
            <div className="footer-brand">
              <BrandMark className="brand-mark" />
              <div>
                <strong>Revenant</strong>
                <p>Find the dead packages. Bring your code back to life.</p>
              </div>
            </div>
            <div className="footer-sources">
              <span>Evidence from</span>
              <p>npm registry · GitHub · OSV · e18e</p>
            </div>
            <nav aria-label="Footer navigation" className="footer-links">
              <a href={GITHUB_REPO} target="_blank" rel="noreferrer">GitHub</a>
              <a href={MCP_PACKAGE} target="_blank" rel="noreferrer">npm</a>
              <a href={`${GITHUB_REPO}/tree/main/power`} target="_blank" rel="noreferrer">Kiro power</a>
            </nav>
          </div>
          <div className="site-shell footer-disclaimer">
            Scores are heuristics based on public data. Inspect the source signals before you act.
          </div>
        </footer>
      </body>
    </html>
  );
}
