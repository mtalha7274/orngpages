import type { Address, SiteSettings } from '@repo/shared';

export function formatAddress(address: Address): string[] {
  return [
    address.line1,
    address.line2,
    `${address.city}, ${address.region} ${address.postalCode}`,
  ].filter((line): line is string => Boolean(line));
}

export function directionsUrl(address: Address): string {
  const query = [...formatAddress(address), address.country].join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/** Phone, email and address from the business details. */
export function ContactDetails({ settings }: { settings: SiteSettings }) {
  const { phone, email, address, serviceArea } = settings;
  if (!phone && !email && !address && !serviceArea) {
    return null;
  }
  return (
    <ul className="plain-list contact-details">
      {phone && (
        <li>
          <span className="detail-label">Phone</span>
          <a href={`tel:${phone.replaceAll(/[^\d+]/g, '')}`}>{phone}</a>
        </li>
      )}
      {email && (
        <li>
          <span className="detail-label">Email</span>
          <a href={`mailto:${email}`}>{email}</a>
        </li>
      )}
      {address && (
        <li>
          <span className="detail-label">Address</span>
          <address>
            {formatAddress(address).map((line) => (
              <span key={line} className="address-line">
                {line}
              </span>
            ))}
          </address>
        </li>
      )}
      {!address && serviceArea && (
        <li>
          <span className="detail-label">Service area</span>
          <span>{serviceArea}</span>
        </li>
      )}
    </ul>
  );
}
