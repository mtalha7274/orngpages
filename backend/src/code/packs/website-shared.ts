/**
 * BUILDER-QUALITY-PLAN BQ4.2: what every website look shares: the FAQ reads the same in every look (the theme and each
 * look's classes do the rest), so it's written once here. The home page is composed from blocks since PQ5.
 */

/** A FAQ in the pack's own heading style (`headingClass`) and spacing. */
export function faqSection({
  sectionClass,
  headingClass,
  eyebrowClass,
}: {
  sectionClass: string;
  headingClass: string;
  eyebrowClass: string;
}): string {
  return `import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '../components/ui/accordion';

const questions = [
  {
    q: 'How do I get a quote?',
    a: 'Send us a message with a few details about what you need. We reply with a clear price before any work starts.',
  },
  {
    q: 'How soon can you start?',
    a: 'Usually within a few days. Tell us your timing in your message and we will find a slot that works for you.',
  },
  {
    q: 'What does the price include?',
    a: 'Everything we agree up front: the work, the materials and cleaning up afterwards. No hidden extras.',
  },
  {
    q: 'What if I am not happy with the result?',
    a: 'Tell us and we will come back to put it right. Our work is only finished when you are happy with it.',
  },
];

export default function Faq() {
  return (
    <section data-section-id="faq" id="faq" className="${sectionClass}">
      <div className="container grid gap-10 md:grid-cols-[1fr_1.4fr] md:gap-16">
        <div className="space-y-3">
          <p className="${eyebrowClass}">Questions</p>
          <h2 className="${headingClass}">Good to know</h2>
          <p className="max-w-sm text-muted-foreground">
            The things people usually ask before they book. Anything else, just send us a message.
          </p>
        </div>
        <Accordion>
          {questions.map((item, index) => (
            <AccordionItem key={item.q} open={index === 0} className="reveal">
              <AccordionTrigger className="text-base">{item.q}</AccordionTrigger>
              <AccordionContent>{item.a}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}
`;
}
