import { useSite } from '@orngpages/site-kit';
import type { ReactNode } from 'react';

const links = [
  { href: '/#s-plans', label: 'Plans' },
  { href: '/#s-repairs', label: 'Repairs' },
  { href: '/#s-about', label: 'About' },
  { href: '/#s-faq', label: 'FAQ' },
];

/** Shared by every page: the header, the page's content, and the footer. */
export default function Layout({ children }: { children: ReactNode }) {
  const { name, year } = useSite();
  return (
    <div id="top" className="site">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header data-section-id="header" className="navbar">
        <div className="navbar-inner container">
          <a className="brand brand-drop" href="/">
            <span className="brand-mark" aria-hidden="true" />
            {name}
          </a>
          <nav className="navbar-links" aria-label="Main">
            <ul>
              {links.map((link) => (
                <li key={link.href}>
                  <a href={link.href}>{link.label}</a>
                </li>
              ))}
            </ul>
          </nav>
          <details className="navbar-menu">
            <summary>
              <span className="menu-icon" aria-hidden="true" />
              Menu
            </summary>
            <nav aria-label="Main">
              <ul>
                {links.map((link) => (
                  <li key={link.href}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
                <li>
                  <a href="/#s-contact">Free quote</a>
                </li>
              </ul>
            </nav>
          </details>
          <a className="btn navbar-cta" href="/#s-contact">
            Free quote
          </a>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer data-section-id="footer" className="footer footer-deep">
        <div className="container">
          <div className="footer-columns">
            <div className="footer-brand stack">
              <strong>{name}</strong>
              <p>
                Weekly pool cleaning, balancing and repairs for homeowners who'd rather be swimming.
              </p>
            </div>
            <div className="stack">
              <p className="footer-heading">Visit</p>
              <ul className="plain-list footer-list">
                <li>
                  <a href="/#s-plans">Cleaning plans</a>
                </li>
                <li>
                  <a href="/#s-repairs">Repairs</a>
                </li>
                <li>
                  <a href="/#s-contact">Get a quote</a>
                </li>
              </ul>
            </div>
            <div className="stack">
              <p className="footer-heading">Hours</p>
              <p data-placeholder>Mon–Fri 7am–6pm</p>
              <p data-placeholder>Sat 8am–2pm</p>
            </div>
          </div>
          <p className="footer-legal">
            © {year} {name}
          </p>
        </div>
      </footer>
    </div>
  );
}
