import { useSite } from '@orngpages/site-kit';

export default function About() {
  const { name } = useSite();
  return (
    <section
      id="s-about"
      data-section-id="about"
      data-section-type="about"
      className="section section-surface"
    >
      <div className="about-overlap container">
        <img
          className="about-overlap-image"
          src="https://images.pexels.com/photos/9056658/pexels-photo-9056658.jpeg?auto=compress&cs=tinysrgb&w=1400"
          alt="Backyard pool with a wooden deck surrounded by greenery"
        />
        <div className="about-overlap-card stack">
          <p className="eyebrow">About us</p>
          <h2>A local team that treats your pool like our own</h2>
          <p className="muted">
            {name} started with one truck and a simple idea: show up on time, do the job properly
            and tell people what we did. We still work that way, just with a few more trucks.
          </p>
          <dl className="highlights">
            <div>
              <dt>Years in business</dt>
              <dd data-placeholder>9</dd>
            </div>
            <div>
              <dt>Pools cared for</dt>
              <dd data-placeholder>400+</dd>
            </div>
            <div>
              <dt>Average reply</dt>
              <dd data-placeholder>1 day</dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  );
}
