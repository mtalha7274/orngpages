const services = [
  {
    name: 'Weekly cleaning',
    description: 'Skimming, brushing, vacuuming and a chemical balance check every visit.',
  },
  {
    name: 'Repairs',
    description: 'Pumps, filters, heaters and leaks fixed fast, with clear prices up front.',
  },
  {
    name: 'Pool openings',
    description: 'Get your pool swim-ready for the season in a single visit.',
  },
];

export default function Services() {
  return (
    <section id="services" data-section-id="services" className="section section-surface">
      <div className="container">
        <div className="section-header">
          <p className="eyebrow">Services</p>
          <h2>Everything your pool needs</h2>
        </div>
        <ul className="plain-list grid">
          {services.map((service) => (
            <li key={service.name} className="card service-card">
              <h3>{service.name}</h3>
              <p className="muted">{service.description}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
