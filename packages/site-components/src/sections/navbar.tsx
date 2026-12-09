import type { NavbarContent, SectionType } from '@repo/shared';
import { findSectionRef, resolveCtaHref, sectionAnchorId } from '../anchors';
import { useSiteRender } from '../context';
import { CtaLink } from '../primitives/CtaLink';
import { Container, SectionShell } from '../primitives/layout';
import { ResponsiveImage } from '../primitives/ResponsiveImage';
import { cx } from '../utils/cx';
import type { SectionComponentProps } from './types';

const AUTO_LINK_LABELS: Partial<Record<SectionType, string>> = {
  about: 'About',
  services: 'Services',
  gallery: 'Gallery',
  testimonials: 'Reviews',
  faq: 'FAQ',
  'hours-location': 'Hours',
  'contact-form': 'Contact',
};
const MAX_AUTO_LINKS = 5;

interface NavLink {
  label: string;
  href: string;
}

function useNavLinks(content: NavbarContent): NavLink[] {
  const { sections } = useSiteRender();
  if (!content.autoLinks) {
    return content.links.map((link) => ({
      label: link.label,
      href: resolveCtaHref(link.target, (ref) => findSectionRef(sections, ref)),
    }));
  }
  const links: NavLink[] = [];
  const seen = new Set<SectionType>();
  for (const section of sections) {
    const label = AUTO_LINK_LABELS[section.type];
    if (label && !seen.has(section.type) && links.length < MAX_AUTO_LINKS) {
      seen.add(section.type);
      links.push({ label, href: `#${sectionAnchorId(section.id)}` });
    }
  }
  return links;
}

function Brand({ sectionId }: { sectionId: string }) {
  const { siteSettings, pageTitleSectionId } = useSiteRender();
  const { logo, businessName } = siteSettings;
  const link = (
    <a href="#top" className="brand">
      {logo ? (
        <ResponsiveImage
          image={{ ...logo, alt: businessName }}
          sizes="10rem"
          priority
          className="brand-logo"
        />
      ) : (
        <span className="brand-name">{businessName}</span>
      )}
    </a>
  );
  // Without a hero, the business name is the page's <h1>.
  return pageTitleSectionId === sectionId ? <h1 className="brand-heading">{link}</h1> : link;
}

function LinkList({ links }: { links: NavLink[] }) {
  return (
    <ul>
      {links.map((link) => (
        <li key={`${link.label}|${link.href}`}>
          <a href={link.href}>{link.label}</a>
        </li>
      ))}
    </ul>
  );
}

function Navbar({ section, centered }: SectionComponentProps<'navbar'> & { centered: boolean }) {
  const links = useNavLinks(section.content);
  const { cta } = section.content;

  return (
    <SectionShell
      section={section}
      as="header"
      padded={false}
      className={cx('navbar', centered && 'is-centered')}
    >
      <Container className="navbar-inner">
        <Brand sectionId={section.id} />
        {links.length > 0 && (
          <nav aria-label="Main" className="navbar-links">
            <LinkList links={links} />
          </nav>
        )}
        {cta && <CtaLink cta={cta} className="navbar-cta" />}
        {links.length > 0 && (
          // <details> gives a working mobile menu without JavaScript.
          <details className="navbar-menu">
            <summary>
              <span className="menu-icon" aria-hidden="true" />
              Menu
            </summary>
            <nav aria-label="Main menu">
              <LinkList links={links} />
            </nav>
          </details>
        )}
      </Container>
    </SectionShell>
  );
}

export function NavbarLogoLeft({ section }: SectionComponentProps<'navbar'>) {
  return <Navbar section={section} centered={false} />;
}

export function NavbarCentered({ section }: SectionComponentProps<'navbar'>) {
  return <Navbar section={section} centered />;
}
