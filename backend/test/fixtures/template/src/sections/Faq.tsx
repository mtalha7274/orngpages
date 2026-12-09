const questions = [
  {
    question: 'Do I need to be home for visits?',
    answer:
      'No. As long as we can reach the pool, we can do the work. We send a photo and a short note after every visit.',
  },
  {
    question: 'Are chemicals included?',
    answer:
      'On the weekly plan, yes. On other plans we charge chemicals at cost and list them on your invoice.',
  },
  {
    question: 'Is there a contract?',
    answer: 'No. Plans run month to month and you can pause or cancel anytime.',
  },
  {
    question: 'What areas do you cover?',
    answer: 'We work across the city and nearby suburbs. Send us your address and we will confirm.',
  },
];

export default function Faq() {
  return (
    <section
      id="s-faq"
      data-section-id="faq"
      data-section-type="faq"
      className="section section-surface"
    >
      <div className="container-narrow">
        <div className="section-header is-centered">
          <p className="eyebrow">FAQ</p>
          <h2>Questions, answered</h2>
        </div>
        <div className="faq-list">
          {questions.map((item) => (
            <details key={item.question} className="faq-item">
              <summary>
                <h3 className="faq-question">{item.question}</h3>
                <span className="faq-toggle" aria-hidden="true" />
              </summary>
              <p className="faq-answer muted">{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
