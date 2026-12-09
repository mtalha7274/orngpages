import { Icon } from '@orngpages/site-kit';

const plans = [
  {
    name: 'Every other week',
    price: '$95',
    note: 'per month',
    description: 'For pools with light use and few trees around.',
    items: ['Skim, brush and vacuum', 'Chemical test and balance', 'Filter check'],
    featured: false,
  },
  {
    name: 'Weekly care',
    price: '$160',
    note: 'per month',
    description: 'Our most popular plan: swim-ready all season.',
    items: [
      'Everything in every other week',
      'Chemicals included',
      'Equipment check each visit',
      'Photo report',
    ],
    featured: true,
  },
  {
    name: 'One-time clean',
    price: '$180',
    note: 'per visit',
    description: 'Before a party, after a storm, or to get started.',
    items: ['Deep clean and vacuum', 'Tile line scrub', 'Water balanced on the day'],
    featured: false,
  },
];

export default function Plans() {
  return (
    <section id="s-plans" data-section-id="plans" data-section-type="services" className="section">
      <div className="container">
        <div className="section-header is-centered">
          <p className="eyebrow">Cleaning plans</p>
          <h2>Pick a plan, we'll handle the rest</h2>
          <p className="lead">Simple monthly pricing. No contracts, no surprise fees.</p>
        </div>
        <ul className="plain-list plan-grid">
          {plans.map((plan) => (
            <li key={plan.name} className={`card plan-card${plan.featured ? 'is-featured' : ''}`}>
              {plan.featured && <p className="plan-flag">Most popular</p>}
              <h3>{plan.name}</h3>
              <p className="plan-price">
                <span data-placeholder>{plan.price}</span>{' '}
                <span className="muted">{plan.note}</span>
              </p>
              <p className="muted">{plan.description}</p>
              <ul className="plain-list plan-items">
                {plan.items.map((item) => (
                  <li key={item}>
                    <Icon name="sparkles" className="icon" />
                    {item}
                  </li>
                ))}
              </ul>
              <a className={`btn${plan.featured ? '' : 'btn-secondary'}`} href="/#s-contact">
                Choose this plan
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
