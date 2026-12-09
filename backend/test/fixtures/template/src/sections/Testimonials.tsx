const reviews = [
  {
    quote:
      'Our pool has never looked better, and I love getting the photo every Tuesday. Worth every penny.',
    name: 'Sarah M.',
    detail: 'Weekly care customer',
  },
  {
    quote:
      'They turned our green swamp into a clear pool in five days and explained exactly what went wrong.',
    name: 'David R.',
    detail: 'Green-to-clean',
  },
  {
    quote: 'Fixed our pump the same week and the price was exactly what they quoted. No upselling.',
    name: 'Priya K.',
    detail: 'Pump repair',
  },
];

export default function Testimonials() {
  return (
    <section
      id="s-testimonials"
      data-section-id="testimonials"
      data-section-type="testimonials"
      className="section"
    >
      <div className="container">
        <div className="section-header is-centered">
          <p className="eyebrow">Reviews</p>
          <h2>What our customers say</h2>
        </div>
        <ul className="plain-list grid">
          {reviews.map((review) => (
            <li key={review.name}>
              <figure className="card testimonial" data-placeholder>
                <p className="stars" aria-label="5 out of 5 stars">
                  ★★★★★
                </p>
                <blockquote>
                  <p>“{review.quote}”</p>
                </blockquote>
                <figcaption>
                  <strong>{review.name}</strong>
                  <span className="muted">{review.detail}</span>
                </figcaption>
              </figure>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
