import { DAYS_OF_WEEK, type OpeningHours, type SiteSettings } from '@repo/shared';
import { useSiteRender } from '../context';
import { Container, SectionShell } from '../primitives/layout';
import { SectionHeader } from '../primitives/SectionHeader';
import { ContactDetails, directionsUrl, formatAddress } from './contact-details';
import type { SectionComponentProps, SectionOf } from './types';

const DAY_LABELS: Readonly<Record<OpeningHours['day'], string>> = {
  mon: 'Monday',
  tue: 'Tuesday',
  wed: 'Wednesday',
  thu: 'Thursday',
  fri: 'Friday',
  sat: 'Saturday',
  sun: 'Sunday',
};

export function formatTime(time: string): string {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  const period = hours >= 12 ? 'PM' : 'AM';
  const hour12 = hours % 12 || 12;
  return minutes
    ? `${hour12}:${String(minutes).padStart(2, '0')} ${period}`
    : `${hour12} ${period}`;
}

function HoursTable({ hours }: { hours: readonly OpeningHours[] }) {
  const byDay = new Map(hours.map((entry) => [entry.day, entry]));
  return (
    <table className="hours-table">
      <caption className="sr-only">Opening hours</caption>
      <tbody>
        {DAYS_OF_WEEK.filter((day) => byDay.has(day)).map((day) => {
          const entry = byDay.get(day);
          const text =
            !entry || entry.closed || !entry.open || !entry.close
              ? 'Closed'
              : `${formatTime(entry.open)} – ${formatTime(entry.close)}`;
          return (
            // The runtime script highlights today's row using data-day.
            <tr key={day} data-day={day}>
              <th scope="row">{DAY_LABELS[day]}</th>
              <td>{text}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function MapPlaceholder({ settings }: { settings: SiteSettings }) {
  if (!settings.address) {
    return null;
  }
  const query = encodeURIComponent(
    [...formatAddress(settings.address), settings.address.country].join(', '),
  );
  return (
    // Nothing loads from Google until the visitor asks. Without JavaScript, the link opens Google Maps.
    <div className="map-embed" data-map-src={`https://www.google.com/maps?q=${query}&output=embed`}>
      <a
        href={directionsUrl(settings.address)}
        className="btn btn-secondary"
        rel="noopener"
        data-map-load=""
      >
        Show map
      </a>
      <p className="muted">The map loads from Google Maps.</p>
    </div>
  );
}

function LocationDetails({ section }: { section: SectionOf<'hours-location'> }) {
  const { siteSettings } = useSiteRender();
  const { showHours, serviceAreaText } = section.content;
  const serviceArea = serviceAreaText ?? siteSettings.serviceArea;
  return (
    <div className="stack">
      <ContactDetails
        settings={{ ...siteSettings, phone: undefined, email: undefined, serviceArea }}
      />
      {siteSettings.address && (
        <p>
          <a href={directionsUrl(siteSettings.address)} rel="noopener">
            Get directions
          </a>
        </p>
      )}
      {showHours && siteSettings.hours && siteSettings.hours.length > 0 && (
        <HoursTable hours={siteSettings.hours} />
      )}
    </div>
  );
}

export function HoursLocationMapCard({ section }: SectionComponentProps<'hours-location'>) {
  const { siteSettings } = useSiteRender();
  return (
    <SectionShell section={section} className="hours-location is-map-card">
      <Container>
        <SectionHeader sectionId={section.id} heading={section.content.heading} centered={false} />
        <div className="split">
          <div className="card">
            <LocationDetails section={section} />
          </div>
          {section.content.showMap && <MapPlaceholder settings={siteSettings} />}
        </div>
      </Container>
    </SectionShell>
  );
}

export function HoursLocationSimple({ section }: SectionComponentProps<'hours-location'>) {
  return (
    <SectionShell section={section} surface className="hours-location is-simple">
      <Container narrow>
        <SectionHeader sectionId={section.id} heading={section.content.heading} />
        <LocationDetails section={section} />
      </Container>
    </SectionShell>
  );
}
