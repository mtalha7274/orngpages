import { describe, expect, it } from 'vitest';
import { headSignature, morphChildren } from './preview-agent';

function parse(html: string): HTMLElement {
  return new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html').body;
}

/** EDIT-MODE-FLICKER fix 1: a saved version is swapped into the preview without reloading it. */
describe('morphChildren', () => {
  it('changes only the text that changed and keeps every other node, photos included', () => {
    document.body.innerHTML =
      '<section data-section-id="contact"><img src="/a.jpg" alt=""><p>Phone: <span>Add your phone</span></p></section>';
    const image = document.querySelector('img')!;
    const span = document.querySelector('span')!;
    morphChildren(
      document.body,
      parse(
        '<section data-section-id="contact"><img src="/a.jpg" alt=""><p>Phone: <span>032</span></p></section>',
      ),
    );
    expect(document.querySelector('span')!.textContent).toBe('032');
    expect(document.querySelector('img')).toBe(image);
    expect(document.querySelector('span')).toBe(span);
  });

  it('adds, removes and replaces elements, and syncs attributes', () => {
    document.body.innerHTML = '<ul class="a"><li>One</li><li>Two</li></ul><p>Gone</p>';
    morphChildren(document.body, parse('<ul class="b"><li>One</li></ul><h2>New</h2><p>Added</p>'));
    expect(document.body.innerHTML).toBe('<ul class="b"><li>One</li></ul><h2>New</h2><p>Added</p>');
  });

  it("leaves scripts and the agent's own overlay alone, and keeps the agent's attributes", () => {
    document.body.innerHTML =
      '<p data-orngpages-selected="true">Old</p><div id="orngpages-select-overlay"></div><script>1</script>';
    morphChildren(document.body, parse('<p>New</p><script>2</script>'));
    expect(document.querySelector('p')!.textContent).toBe('New');
    expect(document.querySelector('p')!.getAttribute('data-orngpages-selected')).toBe('true');
    expect(document.getElementById('orngpages-select-overlay')).not.toBeNull();
    expect(document.querySelector('script')!.textContent).toBe('1');
  });

  it('leaves the line the owner is typing in alone (the Text tool)', () => {
    document.body.innerHTML =
      '<h1 contenteditable="plaintext-only">Crystal clear pools, every week!</h1><p>Old</p>';
    const heading = document.querySelector('h1')!;
    morphChildren(document.body, parse('<h1>Crystal clear pools</h1><p>New</p>'));
    expect(document.querySelector('h1')).toBe(heading);
    expect(heading.textContent).toBe('Crystal clear pools, every week!');
    expect(heading.getAttribute('contenteditable')).toBe('plaintext-only');
    expect(document.querySelector('p')!.textContent).toBe('New');
  });

  it('leaves a run of words being typed in alone, beside formatting', () => {
    document.body.innerHTML =
      '<h1><span data-orngpages-text-run><span contenteditable="plaintext-only">Made for us</span> </span><em>one</em> you.</h1>';
    const wrapper = document.querySelector('[data-orngpages-text-run]')!;
    // CL5: the run stays in place, emptied, while the copy beside it is typed in.
    const run = document.createTextNode('');
    wrapper.before(run);
    morphChildren(document.body, parse('<h1>Made for <em>two</em> you.</h1>'));
    expect(document.querySelector('h1')!.firstChild).toBe(run);
    expect(run.nodeValue).toBe('');
    expect(document.querySelector('[data-orngpages-text-run]')).toBe(wrapper);
    expect(wrapper.textContent).toBe('Made for us ');
    expect(document.querySelector('em')!.textContent).toBe('two');
  });
});

describe('headSignature', () => {
  it("ignores the agent's own styles, so a saved change swaps in instead of reloading", () => {
    const live = new DOMParser().parseFromString(
      '<head><style>.site{}</style><style data-orngpages-agent>.agent{}</style></head>',
      'text/html',
    );
    // Parsed (not live) pages read a `<noscript>` link as a real one.
    const fetched = new DOMParser().parseFromString(
      '<head><style>.site{}</style><noscript><link rel="stylesheet" href="/fonts.css"></noscript></head>',
      'text/html',
    );
    expect(headSignature(live)).toBe(headSignature(fetched));
  });
});
