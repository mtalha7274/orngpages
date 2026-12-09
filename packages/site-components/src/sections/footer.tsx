import { SOCIAL_NETWORKS } from '@repo/shared';
import { findSectionRef, resolveCtaHref } from '../anchors';
import { useSiteRender } from '../context';
import { Container, SectionShell } from '../primitives/layout';
import { SOCIAL_LABELS, SocialIcon } from '../primitives/SocialIcon';
import { ContactDetails } from './contact-details';
import type { SectionComponentProps, SectionOf } from './types';

function Socials() {
  const { siteSettings } = useSiteRender();
  const links = SOCIAL_NETWORKS.flatMap((network) => {
    const url = siteSettings.socials[network];
    return url ? [{ network, url }] : [];
  });
  if (links.length === 0) {
    return null;
  }
  return (
    <ul className="plain-list socials">
      {links.map(({ network, url }) => (
        <li key={network}>
          <a href={url} rel="noopener">
            <SocialIcon network={network} />
            <span className="sr-only">{SOCIAL_LABELS[network]}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function ExtraLinks({ section }: { section: SectionOf<'footer'> }) {
  const { sections } = useSiteRender();
  const { extraLinks } = section.content;
  if (extraLinks.length === 0) {
    return null;
  }
  return (
    <nav aria-label="Footer">
      <ul className="plain-list footer-links">
        {extraLinks.map((link) => (
          <li key={`${link.label}|${link.target}`}>
            <a href={resolveCtaHref(link.target, (ref) => findSectionRef(sections, ref))}>
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Copyright({ section }: { section: SectionOf<'footer'> }) {
  const { siteSettings, year } = useSiteRender();
  return (
    <p className="muted copyright">
      {/* The runtime script refreshes the year on published pages. */}©{' '}
      <span data-current-year="">{year}</span> {siteSettings.businessName}
      {section.content.legalText && <span className="legal"> · {section.content.legalText}</span>}
    </p>
  );
}

export function FooterSimple({ section }: SectionComponentProps<'footer'>) {
  const { siteSettings } = useSiteRender();
  const { tagline, showSocials } = section.content;
  return (
    <SectionShell section={section} as="footer" padded={false} className="footer is-simple">
      <Container className="footer-row">
        <p className="footer-brand">
          <strong>{siteSettings.businessName}</strong>
          {tagline && <span className="muted"> · {tagline}</span>}
        </p>
        <ExtraLinks section={section} />
        {showSocials && <Socials />}
        <Copyright section={section} />
      </Container>
    </SectionShell>
  );
}

export function FooterColumns({ section }: SectionComponentProps<'footer'>) {
  const { siteSettings } = useSiteRender();
  const { tagline, showSocials } = section.content;
  return (
    <SectionShell section={section} as="footer" padded={false} className="footer is-columns">
      <Container>
        <div className="footer-columns">
          <div className="stack">
            <p className="footer-brand">
              <strong>{siteSettings.businessName}</strong>
            </p>
            {tagline && <p className="muted">{tagline}</p>}
            {showSocials && <Socials />}
          </div>
          <ContactDetails settings={siteSettings} />
          <ExtraLinks section={section} />
        </div>
        <Copyright section={section} />
      </Container>
    </SectionShell>
  );
}
