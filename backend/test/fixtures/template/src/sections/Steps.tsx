const steps = [
  {
    title: 'Tell us about your pool',
    description: 'Size, type and anything that needs attention. It takes two minutes.',
  },
  {
    title: 'Get a fixed price',
    description: 'We reply within a day with a clear monthly price and your first visit date.',
  },
  {
    title: 'Enjoy the water',
    description: 'Your technician comes on the same day each week and sends a photo when done.',
  },
];

export default function Steps() {
  return (
    <section
      id="s-steps"
      data-section-id="steps"
      data-section-type="process"
      className="section section-surface"
    >
      <div className="container">
        <div className="section-header">
          <p className="eyebrow">How it works</p>
          <h2>Three steps to a pool you never have to think about</h2>
        </div>
        <ol className="plain-list step-grid">
          {steps.map((step, index) => (
            <li key={step.title} className="step">
              <span className="step-number" aria-hidden="true">
                {index + 1}
              </span>
              <h3>{step.title}</h3>
              <p className="muted">{step.description}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
