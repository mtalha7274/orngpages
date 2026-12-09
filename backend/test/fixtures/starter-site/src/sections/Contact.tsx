import { LeadForm } from '@orngpages/site-kit';

export default function Contact() {
  return (
    <section id="contact" data-section-id="contact" className="section section-surface">
      <div className="split is-top container">
        <div className="stack">
          <p className="eyebrow">Contact</p>
          <h2>Get a free quote</h2>
          <p className="lead">Tell us about your pool and we'll get back to you within a day.</p>
          <ul className="contact-details plain-list">
            <li>
              <span className="detail-label">Phone</span>
              <a href="tel:+15550102938">+1 555 010 2938</a>
            </li>
            <li>
              <span className="detail-label">Email</span>
              <a href="mailto:hello@bluelagoon.example">hello@bluelagoon.example</a>
            </li>
          </ul>
        </div>
        <LeadForm formKey="contact" submitLabel="Get my quote" />
      </div>
    </section>
  );
}
