import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
                                                                                                                   
export const metadata: Metadata = {
  title: 'Mini Morning Brief',
  description: 'A factual daily brief for your stock watchlist, from imported end-of-day data.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="page">
          <header className="page-header">
            <h1>Mini Morning Brief</h1>
            <p className="muted">
              A factual summary of imported end-of-day data for the instruments on your
              watchlist.
            </p>
          </header>
          <main>{children}</main>
          <footer className="page-footer muted small">
            Facts and flags are calculated from the imported data using fixed rules. This
            page is an informational summary only.
          </footer>
        </div>
      </body>
    </html>
  );
}
