export default function Hero() {
  return (
    <section
      id="s-hero"
      data-section-id="hero"
      data-section-type="hero"
      className="section hero is-image-background hero-water"
    >
      <img
        className="hero-background"
        src="https://images.pexels.com/photos/2531180/pexels-photo-2531180.jpeg?auto=compress&cs=tinysrgb&w=1920"
        alt="Sunlight rippling across clear blue pool water"
      />
      <div className="hero-overlay" aria-hidden="true" />
      <div className="stack hero-text container">
        <p className="eyebrow">Weekly pool service</p>
        <h1 className="hero-title is-extra-large">
          Crystal-clear water, without the weekend chores.
        </h1>
        <p className="lead">
          We skim, brush, vacuum and balance your pool every week, then send you a photo so you know
          it's ready to swim.
        </p>
        <div className="cluster hero-actions">
          <a className="btn btn-lg btn-inverse" href="/#s-contact">
            Get a free quote
          </a>
          <a className="btn btn-lg btn-inverse-outline" href="/#s-plans">
            See our plans
          </a>
        </div>
        <ul className="plain-list hero-promises">
          <li>Same technician every visit</li>
          <li>Photo report after each clean</li>
          <li>Cancel anytime</li>
        </ul>
      </div>
    </section>
  );
}
