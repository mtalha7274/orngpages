export default function Hero() {
  return (
    <section id="hero" data-section-id="hero" className="section hero">
      <div className="stack hero-text container">
        <p className="eyebrow">Pool care in Austin</p>
        <h1 className="hero-title is-large">Crystal clear pools, every week</h1>
        <p className="lead">
          Weekly cleaning, repairs and pool openings from a friendly local team.
        </p>
        <div className="cluster hero-actions">
          <a className="btn btn-lg" href="#contact">
            Get a free quote
          </a>
          <a className="btn btn-lg btn-secondary" href="#services">
            Our services
          </a>
        </div>
      </div>
    </section>
  );
}
