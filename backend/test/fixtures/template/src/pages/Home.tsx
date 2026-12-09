import About from '../sections/About';
import Contact from '../sections/Contact';
import Faq from '../sections/Faq';
import Hero from '../sections/Hero';
import Plans from '../sections/Plans';
import Repairs from '../sections/Repairs';
import Steps from '../sections/Steps';
import Testimonials from '../sections/Testimonials';

export default function Home() {
  return (
    <>
      <Hero />
      <Plans />
      <Steps />
      <Repairs />
      <About />
      <Testimonials />
      <Faq />
      <Contact />
    </>
  );
}
