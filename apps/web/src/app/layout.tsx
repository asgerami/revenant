import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'Revenant',
  description: 'Find the dead packages in your codebase and bring your code back to life',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <html lang="en">
      <body>
        <a href="#main" className="sr-skip">
          Skip to content
        </a>
        <header className="border-b border-border">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
            <Link href="/" className="text-lg font-bold">
              <span aria-hidden="true" className="flicker">🕯️</span> Revenant
            </Link>
          </div>
        </header>
        {children}
        <footer className="mx-auto max-w-6xl px-4 py-8 text-xs text-dim sm:px-6">
          Revenant reads public npm, GitHub and OSV data. Scores are heuristics: check the signals before you act.
        </footer>
      </body>
    </html>
  );
}
