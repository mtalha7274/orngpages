import { describe, expect, it, vi } from 'vitest';
import { enhanceCloneForm, enhanceCloneStates, fillTemplate } from './clone';

/** CLONE-ORIGINAL-PLAN CO5: what a cloned site's own scripts did, replayed from the attributes the capture wrote. */

function page(html: string): Document {
  const doc = document.implementation.createHTMLDocument('clone');
  doc.body.innerHTML = html;
  return doc;
}

const click = (el: Element | null) => el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

describe('enhanceCloneStates', () => {
  it('toggles a menu: classes, attributes and added markup on, then back as it was', () => {
    const doc = page(
      '<button id="t" data-oc-t="s0" aria-expanded="false">Menu</button>' +
        `<nav id="n" class="menu closed" data-oc-s='{"s0":{"+":"open","-":"closed","a":{"aria-hidden":null}}}' aria-hidden="true"></nav>` +
        '<div id="in" data-oc-in="s0">Backdrop</div>',
    );
    enhanceCloneStates(doc);
    click(doc.getElementById('t'));
    const nav = doc.getElementById('n')!;
    expect(nav.className).toBe('menu open');
    expect(nav.hasAttribute('aria-hidden')).toBe(false);
    expect(doc.getElementById('in')!.hasAttribute('data-oc-on')).toBe(true);
    click(doc.getElementById('t'));
    expect(nav.className).toBe('menu closed');
    expect(nav.getAttribute('aria-hidden')).toBe('true');
    expect(doc.getElementById('in')!.hasAttribute('data-oc-on')).toBe(false);
  });

  it('switches tabs one at a time, closes a dialog with Escape and its close button, and scrolls', () => {
    const doc = page(
      '<div role="tablist"><button id="a" role="tab" data-oc-g="g1">A</button><button id="b" role="tab" data-oc-t="s1" data-oc-g="g1">B</button></div>' +
        '<div id="pa" data-oc-out="s1">Panel A</div><div id="pb" data-oc-in="s1">Panel B</div>' +
        '<a id="open" href="#" data-oc-t="s2" data-oc-close="esc backdrop">Open</a>' +
        `<div id="dlg" class="modal" data-oc-s='{"s2":{"+":"show","st":"display: block"}}'><button id="x" data-oc-x="s2">×</button></div>` +
        '<button id="go" data-oc-go="#form">Drive now</button><section id="form"></section>',
    );
    enhanceCloneStates(doc);
    click(doc.getElementById('b'));
    expect(doc.getElementById('pa')!.hasAttribute('data-oc-off')).toBe(true);
    expect(doc.getElementById('pb')!.hasAttribute('data-oc-on')).toBe(true);
    click(doc.getElementById('a'));
    expect(doc.getElementById('pa')!.hasAttribute('data-oc-off')).toBe(false);
    click(doc.getElementById('open'));
    expect(doc.getElementById('dlg')!.className).toBe('modal show');
    doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(doc.getElementById('dlg')!.className).toBe('modal');
    click(doc.getElementById('open'));
    click(doc.getElementById('x'));
    expect(doc.getElementById('dlg')!.hasAttribute('style')).toBe(false);
    const target = doc.getElementById('form')!;
    const scrolled = vi.fn<() => void>();
    target.scrollIntoView = scrolled;
    click(doc.getElementById('go'));
    expect(scrolled).toHaveBeenCalled();
  });
});

describe('enhanceCloneForm', () => {
  const SEND = JSON.stringify([
    {
      m: 'POST',
      u: 'https://api.source.test/apply',
      h: { 'content-type': 'application/json' },
      k: 'json',
      b: { id: '{{uuid:1}}', phone: '{{f:phone}}', age: '{{n:age}}', key: 'notify-{{uuid:r}}' },
    },
  ]);
  const FORM =
    `<form data-oc-form="f0" data-oc-send='${SEND}'>` +
    '<div data-oc-step="1" data-oc-on=""><label>Phone <input name="phone" data-oc-req=""></label>' +
    '<p data-oc-err="phone">Enter your phone</p><button type="button" data-oc-next="">Continue</button></div>' +
    '<div data-oc-step="2"><input name="age" type="number"><button type="button" data-oc-back="">Back</button>' +
    '<button type="submit">Send</button></div><div data-oc-ok="">Thanks!</div></form>';

  it('checks a step, moves on, and sends the recorded request with the visitor’s answers', async () => {
    const doc = page(FORM);
    const form = doc.querySelector('form')!;
    const fetchImpl = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('{}', { status: 200 })),
    );
    enhanceCloneForm(form, { fetchImpl });
    const step = (n: string) =>
      doc.querySelector(`[data-oc-step="${n}"]`)!.hasAttribute('data-oc-on');
    click(doc.querySelector('[data-oc-next]'));
    expect(step('2')).toBe(false);
    expect(doc.querySelector('[data-oc-err="phone"]')!.hasAttribute('data-oc-on')).toBe(true);
    doc.querySelector<HTMLInputElement>('[name=phone]')!.value = '5551234567';
    click(doc.querySelector('[data-oc-next]'));
    expect(step('2')).toBe(true);
    expect(doc.querySelector('[data-oc-err="phone"]')!.hasAttribute('data-oc-on')).toBe(false);
    doc.querySelector<HTMLInputElement>('[name=age]')!.value = '31';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    const [url, init] = fetchImpl.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe('https://api.source.test/apply');
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toMatchObject({ phone: '5551234567', age: 31 });
    expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.key).toMatch(/^notify-[0-9a-f-]{36}$/);
    await vi.waitFor(() =>
      expect(doc.querySelector('[data-oc-ok]')!.hasAttribute('data-oc-on')).toBe(true),
    );
  });

  it('never sends from the editor’s preview', () => {
    const doc = page(FORM.replace('data-oc-req=""', ''));
    const form = doc.querySelector('form')!;
    const fetchImpl = vi.fn<typeof fetch>();
    enhanceCloneForm(form, { preview: true, fetchImpl });
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(doc.querySelector('[data-oc-status]')!.textContent).toContain(
      'once the site is published',
    );
  });

  it('fills dates, ids and file names', () => {
    const uuids = new Map<string, string>();
    const now = new Date('2026-11-18T10:00:00Z');
    const file = new File(['x'], 'My License (front).PNG');
    const out = fillTemplate(
      '{{today}}/{{uuid:1}}-{{fn:license}}|{{uuid:1}}|{{now}}',
      () => '',
      () => file,
      uuids,
      now,
    );
    const [path, again, at] = out.split('|');
    expect(path).toMatch(/^2026-11-18\/[0-9a-f-]{36}-my-license-front-.png$/);
    expect(path).toContain(again!);
    expect(at).toBe('2026-11-18T10:00:00.000Z');
  });
});
