import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { BrandMark } from '@/components/brand-mark';
import './globals.css';

const GITHUB_REPO = 'https://github.com/asgerami/revenant';
const MCP_PACKAGE = 'https://www.npmjs.com/package/revenant-mcp';

const DEFAULT_TITLE = 'Revenant — Dependency afterlife intelligence';
const DESCRIPTION = 'Find stalled, vulnerable, deprecated, and archived npm dependencies, then get a test-verified path to replace them.';

export const metadata: Metadata = {
  title: {
    default: DEFAULT_TITLE,
    template: '%s · Revenant',
  },
  description: DESCRIPTION,
  applicationName: 'Revenant',
  openGraph: {
    type: 'website',
    locale: 'en_US',
    siteName: 'Revenant',
    title: DEFAULT_TITLE,
    description: DESCRIPTION,
  },
  twitter: {
    card: 'summary',
    title: DEFAULT_TITLE,
    description: DESCRIPTION,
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
