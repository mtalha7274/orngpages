import { Icon } from '@orngpages/site-kit';

const repairs = [
  {
    icon: 'wrench',
    title: 'Pumps and filters',
    description: 'Noisy pump, low pressure or a cracked filter housing: diagnosed and fixed.',
  },
  {
    icon: 'droplets',
    title: 'Green-to-clean',
    description: 'Algae bloom? We bring a green pool back to clear, usually within a week.',
  },
  {
    icon: 'shield-check',
    title: 'Leak detection',
    description: 'Losing water faster than it evaporates? We find the leak before it gets worse.',
  },
  {
    icon: 'calendar',
    title: 'Openings and closings',
    description: 'Start the season swim-ready and close it down properly for winter.',
  },
  {
    icon: 'sparkles',
    title: 'Tile and stain removal',
    description: 'Calcium lines and stains scrubbed away without damaging the finish.',
  },
  {
    icon: 'home',
    title: 'Equipment installs',
    description: 'Heaters, salt systems, automation and energy-saving pumps.',
  },
] as const;

export default function Repairs() {
  return (
    <section
      id="s-repairs"
      data-section-id="repairs"
      data-section-type="services"
      className="section"
    >
      <div className="split is-top container">
        <div className="stack repairs-intro">
          <p className="eyebrow">Repairs and extras</p>
          <h2>When something breaks, it's the same team you already trust</h2>
          <p className="lead">
            Our technicians spot problems early on their weekly visit, and we quote before we fix.
          </p>
          <img
            className="rounded-media"
            src="https://images.pexels.com/photos/16495857/pexels-photo-16495857.jpeg?auto=compress&cs=tinysrgb&w=1200"
            alt="Steel ladder leading into a sparkling blue pool"
          />
        </div>
        <ul className="plain-list service-list repair-list">
          {repairs.map((repair) => (
            <li key={repair.title}>
              <span className="icon-badge">
                <Icon name={repair.icon} className="icon" />
              </span>
              <div className="stack repair-text">
                <h3>{repair.title}</h3>
                <p className="muted">{repair.description}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
