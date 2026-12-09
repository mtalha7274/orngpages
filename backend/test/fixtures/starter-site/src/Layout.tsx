import type { ReactNode } from 'react';

/** Shared by every page: the header, the page's content, and the footer. */
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <div id="top" className="site">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="navbar">
        <div className="navbar-inner container">
          <a className="brand" href="/">
            Blue Lagoon Pools
          </a>
          <nav className="navbar-links" aria-label="Main">
            <ul>
              <li>
                <a href="#services">Services</a>
              </li>
              <li>
                <a href="#about">About</a>
              </li>
              <li>
                <a href="#contact">Contact</a>
              </li>
            </ul>
          </nav>
          <a className="btn navbar-cta" href="#contact">
            Get a quote
          </a>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
      <footer className="footer">
        <div className="footer-row container">
          <p>
            <strong>Blue Lagoon Pools</strong>
          </p>
          <p className="muted">Pool cleaning and repairs in Austin.</p>
        </div>
      </footer>
    </div>
  );
}
