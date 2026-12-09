import { LeadForm } from '@orngpages/site-kit';

export default function Contact() {
  return (
    <section
      id="s-contact"
      data-section-id="contact"
      data-section-type="contact"
      className="section contact-water"
    >
      <div className="split is-top container">
        <div className="stack">
          <p className="eyebrow">Free quote</p>
          <h2>Tell us about your pool</h2>
          <p className="lead">
            We reply within one working day with a fixed price and a start date.
          </p>
          <ul className="contact-details plain-list">
            <li>
              <span className="detail-label">Phone</span>
              <a href="tel:+15550100000" data-placeholder>
                (555) 010-0000
              </a>
            </li>
            <li>
              <span className="detail-label">Email</span>
              <a href="mailto:hello@example.com" data-placeholder>
                hello@example.com
              </a>
            </li>
            <li>
              <span className="detail-label">Service area</span>
              <span data-placeholder>Your city and nearby suburbs</span>
            </li>
          </ul>
        </div>
        <div className="card contact-card">
          <LeadForm formKey="contact" submitLabel="Get my free quote" />
        </div>
      </div>
    </section>
  );
}
