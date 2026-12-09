/**
 * CLONE-ORIGINAL-PLAN CO5: what a cloned site's own scripts did, replayed. The capture clicked the source's buttons
 * and walked its forms (never sending anything) and wrote what changed onto the markup:
 *
 * - `data-oc-t="<ids>"` on a trigger; `data-oc-s='{"<id>": {"+": "open", "-": "closed", "a": {...}, "st": "...",
 *   "x": "..."}}'` on each element a state changes; `data-oc-in="<ids>"` on markup a state adds and `data-oc-out` on
 *   markup it removes (the clone's CSS hides `[data-oc-in]` until `data-oc-on`); `data-oc-g` groups tabs;
 *   `data-oc-close="esc backdrop"` and `data-oc-x` close what was opened; `data-oc-go="#id"` scrolls;
 *   `data-oc-href` opens a route the source's app went to.
 * - `form[data-oc-form]`: steps (`data-oc-step`, Next `data-oc-next`, Back `data-oc-back`), the fields the source
 *   refused empty (`data-oc-req`) with its error markup (`data-oc-err`, classes in `data-oc-errc`), the send
 *   (`data-oc-send`: the recorded requests as templates, sent from the visitor's browser to the original endpoint,
 *   CN8.2) and what showed after (`data-oc-ok` in the form, `data-oc-in="ok-<id>"` elsewhere). A plain HTML form
 *   (`data-oc-native`) posts itself.
 */

type Spec = {
  '+'?: string;
  '-'?: string;
  a?: Record<string, string | null>;
  st?: string;
  x?: string;
};
type Base = {
  cls: string | null;
  attrs: Map<string, string | null>;
  style: string | null;
  text: string | null;
};

const idsOf = (el: Element, name: string) =>
  (el.getAttribute(name) ?? '').split(/\s+/).filter(Boolean);
const statesDone = new WeakSet<Document>();

export function enhanceCloneStates(doc: Document = document) {
  if (statesDone.has(doc) || !doc.querySelector('[data-oc-t],[data-oc-go],[data-oc-href]')) {
    return;
  }
  statesDone.add(doc);
  const active = new Set<string>();
  const bases = new WeakMap<Element, Base>();
  // Read from the markup on every change: the editor's preview renders the page again in place.
  const specsOf = (el: Element): Record<string, Spec> => {
    try {
      return JSON.parse(el.getAttribute('data-oc-s') ?? '{}') as Record<string, Spec>;
    } catch {
      return {};
    }
  };

  const applySpec = (el: Element, spec: Spec) => {
    if (!bases.has(el)) {
      const attrs = new Map<string, string | null>();
      for (const name of Object.keys(spec.a ?? {})) attrs.set(name, el.getAttribute(name));
      bases.set(el, {
        cls: el.getAttribute('class'),
        attrs,
        style: el.getAttribute('style'),
        text: spec.x === undefined ? null : el.textContent,
      });
    }
    const base = bases.get(el)!;
    for (const name of Object.keys(spec.a ?? {})) {
      if (!base.attrs.has(name)) base.attrs.set(name, el.getAttribute(name));
    }
    for (const name of (spec['-'] ?? '').split(/\s+/).filter(Boolean)) el.classList.remove(name);
    for (const name of (spec['+'] ?? '').split(/\s+/).filter(Boolean)) el.classList.add(name);
    for (const [name, value] of Object.entries(spec.a ?? {})) {
      if (value === null) el.removeAttribute(name);
      else el.setAttribute(name, value);
    }
    if (spec.st !== undefined) el.setAttribute('style', spec.st);
    if (spec.x !== undefined) el.textContent = spec.x;
  };

  const restore = (el: Element) => {
    const base = bases.get(el);
    if (!base) return;
    if (base.cls === null) el.removeAttribute('class');
    else el.setAttribute('class', base.cls);
    for (const [name, value] of base.attrs) {
      if (value === null) el.removeAttribute(name);
      else el.setAttribute(name, value);
    }
    if (base.style === null) el.removeAttribute('style');
    else el.setAttribute('style', base.style);
    if (base.text !== null) el.textContent = base.text;
  };

  const sync = () => {
    for (const el of doc.querySelectorAll('[data-oc-in]')) {
      el.toggleAttribute(
        'data-oc-on',
        idsOf(el, 'data-oc-in').some((id) => active.has(id)),
      );
    }
    for (const el of doc.querySelectorAll('[data-oc-out]')) {
      el.toggleAttribute(
        'data-oc-off',
        idsOf(el, 'data-oc-out').some((id) => active.has(id)),
      );
    }
  };

  /** How a state closes besides its trigger (`esc`, `backdrop`), as recorded on the trigger. */
  const closesOn = (id: string) => {
    for (const trigger of doc.querySelectorAll('[data-oc-t]')) {
      if (idsOf(trigger, 'data-oc-t').includes(id)) return idsOf(trigger, 'data-oc-close');
    }
    return [];
  };

  const set = (id: string, on: boolean) => {
    if (on === active.has(id)) return;
    if (on) active.add(id);
    else active.delete(id);
    for (const el of doc.querySelectorAll('[data-oc-s]')) {
      const all = specsOf(el);
      if (!(id in all)) continue;
      restore(el);
      for (const [other, spec] of Object.entries(all)) {
        if (active.has(other)) applySpec(el, spec);
      }
    }
    sync();
  };

  doc.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const close = target.closest('[data-oc-x]');
    if (close) {
      for (const id of idsOf(close, 'data-oc-x')) set(id, false);
      return;
    }
    // A click on an opened overlay itself (not its content) closes it, as the source's backdrop did.
    const opened = target.matches('[data-oc-in][data-oc-on]') ? target : null;
    if (opened && idsOf(opened, 'data-oc-close').includes('backdrop')) {
      for (const id of idsOf(opened, 'data-oc-in')) set(id, false);
      return;
    }
    // A dialog already in the page (Bootstrap's): a click on it outside its content closes it.
    if (target.hasAttribute('data-oc-s')) {
      for (const id of Object.keys(specsOf(target))) {
        if (active.has(id) && closesOn(id).includes('backdrop')) {
          set(id, false);
          return;
        }
      }
    }
    const go = target.closest('[data-oc-go]');
    if (go) {
      const where = go.getAttribute('data-oc-go') ?? '';
      const y = /^y:(\d+)$/.exec(where);
      if (y) {
        event.preventDefault();
        doc.defaultView?.scrollTo({ top: Number(y[1]), behavior: 'smooth' });
        return;
      }
      const to = where.startsWith('#') ? doc.getElementById(where.slice(1)) : null;
      if (to) {
        event.preventDefault();
        to.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      return;
    }
    const href = target.closest('[data-oc-href]');
    if (href) {
      event.preventDefault();
      doc.defaultView?.location.assign(href.getAttribute('data-oc-href') ?? '/');
      return;
    }
    const trigger = target.closest('[data-oc-t],[data-oc-g]');
    if (!trigger) return;
    if (trigger.tagName === 'A') event.preventDefault();
    const ids = idsOf(trigger, 'data-oc-t');
    const group = trigger.getAttribute('data-oc-g');
    if (group) {
      // Tabs: the others in the list off, this one on (the first tab is the page as it loaded).
      for (const other of doc.querySelectorAll(`[data-oc-g="${CSS.escape(group)}"]`)) {
        if (other === trigger) continue;
        for (const id of idsOf(other, 'data-oc-t')) set(id, false);
      }
      for (const id of ids) set(id, true);
      return;
    }
    for (const id of ids) set(id, !active.has(id));
  });

  doc.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const el of doc.querySelectorAll('[data-oc-in][data-oc-on]')) {
      if (idsOf(el, 'data-oc-close').includes('esc')) {
        for (const id of idsOf(el, 'data-oc-in')) set(id, false);
      }
    }
    // A copy: closing a state changes the set.
    for (const id of Array.from(active)) {
      if (closesOn(id).includes('esc')) set(id, false);
    }
  });
}

// ---- forms --------------------------------------------------------------------------------------------------------

type CloneSend = {
  m: string;
  u: string;
  h: Record<string, string>;
  k: 'none' | 'json' | 'form' | 'multipart' | 'text' | 'file';
  b?: unknown;
};

const FORM_ERROR = "This didn't send. Please try again.";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function valueOf(form: HTMLFormElement, name: string): string {
  for (const el of form.querySelectorAll<Field>(`[name="${CSS.escape(name)}"]`)) {
    if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
      if (el.checked) return el.value || 'on';
      continue;
    }
    if (el instanceof HTMLInputElement && el.type === 'file') continue;
    // A field shown in the source's typing format sends its digits, as the source did.
    if (el.value)
      return el.hasAttribute('data-oc-mask') ? el.value.replaceAll(/\D/g, '') : el.value;
  }
  return '';
}

function fileOf(form: HTMLFormElement, name: string): File | null {
  for (const el of form.querySelectorAll<HTMLInputElement>(
    `input[type="file"][name="${CSS.escape(name)}"]`,
  )) {
    if (el.files?.[0]) return el.files[0];
  }
  return null;
}

function fileName(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/g, '-')
    .replaceAll(/-+/g, '-')
    .slice(-80);
}

/** A random v4 UUID (`randomUUID` needs a secure page; this doesn't). */
function newUuid(): string {
  if (typeof crypto.randomUUID === 'function') {
    try {
      return crypto.randomUUID();
    } catch {
      // Not a secure page: built by hand below.
    }
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A template string with the visitor's answers in it. */
export function fillTemplate(
  text: string,
  value: (name: string) => string,
  file: (name: string) => File | null,
  uuids: Map<string, string>,
  now: Date,
): string {
  return text.replaceAll(
    /\{\{(f|n|fn|uuid|today|now)(?::([^}]*))?\}\}/g,
    (_all, kind: string, arg = '') => {
      switch (kind) {
        case 'f':
        case 'n':
          return value(arg);
        case 'fn':
          return fileName(file(arg)?.name ?? '');
        case 'uuid':
          if (!uuids.has(arg)) uuids.set(arg, newUuid());
          return uuids.get(arg)!;
        case 'today':
          return now.toISOString().slice(0, 10);
        default:
          return now.toISOString();
      }
    },
  );
}

function fillJson(
  value: unknown,
  fill: (text: string) => string,
  raw: (name: string) => string,
): unknown {
  if (typeof value === 'string') {
    const number = /^\{\{n:([^}]*)\}\}$/.exec(value);
    if (number) {
      const text = raw(number[1]!);
      return text === '' || Number.isNaN(Number(text)) ? null : Number(text);
    }
    return fill(value);
  }
  if (Array.isArray(value)) return value.map((item) => fillJson(item, fill, raw));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, fillJson(item, fill, raw)]),
    );
  }
  return value;
}

/** One recorded request with the visitor's answers, ready for `fetch`. */
export function requestOf(
  send: CloneSend,
  form: HTMLFormElement,
  uuids: Map<string, string>,
  now: Date,
): { url: string; init: RequestInit } {
  const raw = (name: string) => valueOf(form, name);
  const file = (name: string) => fileOf(form, name);
  const fill = (text: string) => fillTemplate(text, raw, file, uuids, now);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(send.h)) headers[name] = fill(value);
  let body: BodyInit | undefined;
  if (send.k === 'json') body = JSON.stringify(fillJson(send.b, fill, raw));
  else if (send.k === 'form') {
    body = new URLSearchParams(
      (send.b as [string, string][]).map(([key, value]) => [key, fill(value)]),
    );
  } else if (send.k === 'multipart') {
    const data = new FormData();
    for (const part of send.b as (
      { name: string; value: string } | { name: string; file: string }
    )[]) {
      if ('file' in part) {
        const picked = file(part.file);
        if (picked) data.append(part.name, picked, picked.name);
      } else data.append(part.name, fill(part.value));
    }
    body = data;
  } else if (send.k === 'text') body = fill(send.b as string);
  else if (send.k === 'file') body = file(send.b as string) ?? undefined;
  return {
    url: fill(send.u),
    init: { method: send.m, headers, body, mode: 'cors', credentials: 'omit' },
  };
}

function isEmpty(el: Field): boolean {
  if (el instanceof HTMLInputElement) {
    if (el.type === 'checkbox' || el.type === 'radio') {
      const group = el.form?.querySelectorAll<HTMLInputElement>(
        `input[type="${el.type}"][name="${CSS.escape(el.name)}"]`,
      );
      return !(group && group.length > 0 ? [...group].some((box) => box.checked) : el.checked);
    }
    if (el.type === 'file') return !el.files || el.files.length === 0;
  }
  return el.value.trim() === '';
}

const formsDone = new WeakSet<HTMLFormElement>();

export function enhanceCloneForm(
  form: HTMLFormElement,
  options: { preview?: boolean; fetchImpl?: typeof fetch } = {},
) {
  if (formsDone.has(form)) return;
  formsDone.add(form);
  const fetchImpl = options.fetchImpl ?? fetch;
  const stepNos = [
    ...new Set(
      [...form.querySelectorAll('[data-oc-step]')].map((el) =>
        Number(el.getAttribute('data-oc-step')),
      ),
    ),
  ].toSorted((a, b) => a - b);
  let current = stepNos[0] ?? 0;
  const inStep = (el: Element) => {
    if (stepNos.length === 0) return true;
    const owner = el.closest('[data-oc-step]');
    return !owner || Number(owner.getAttribute('data-oc-step')) === current;
  };
  /** A step's elements in document order (each top-level one, then everything inside it). */
  const stepElements = (step: number) => {
    const out: Element[] = [];
    for (const el of form.querySelectorAll(`[data-oc-step="${step}"]`)) {
      out.push(el);
      for (const inner of el.querySelectorAll('*')) out.push(inner);
    }
    return out;
  };
  // Each step is its own copy of the form, so what the source animated between steps (the progress bar's width,
  // a step marker's colour) is animated here: the new step starts from the old one's look and moves to its own.
  const show = (step: number) => {
    const before = stepElements(current);
    current = step;
    for (const el of form.querySelectorAll('[data-oc-step]')) {
      el.toggleAttribute('data-oc-on', Number(el.getAttribute('data-oc-step')) === step);
    }
    const after = stepElements(step);
    const pairs: [Element, string | null, string | null][] = [];
    for (let at = 0; at < Math.min(before.length, after.length); at += 1) {
      const from = before[at]!;
      const to = after[at]!;
      if (from.tagName !== to.tagName) break;
      const style = to.getAttribute('style');
      const cls = to.getAttribute('class');
      if (from.getAttribute('style') !== style || from.getAttribute('class') !== cls) {
        pairs.push([to, style, cls]);
        if (from.getAttribute('style') === null) to.removeAttribute('style');
        else to.setAttribute('style', from.getAttribute('style')!);
        if (from.getAttribute('class') !== null)
          to.setAttribute('class', from.getAttribute('class')!);
      }
    }
    if (pairs.length === 0) return;
    void (pairs[0]![0] as HTMLElement).offsetWidth;
    const restore = () => {
      for (const [el, style, cls] of pairs) {
        if (style === null) el.removeAttribute('style');
        else el.setAttribute('style', style);
        if (cls === null) el.removeAttribute('class');
        else el.setAttribute('class', cls);
      }
    };
    const win = form.ownerDocument.defaultView;
    if (win?.requestAnimationFrame)
      win.requestAnimationFrame(() => win.requestAnimationFrame(restore));
    else restore();
  };
  // CO3.11: a choice chip takes the look the source gave it when picked; a one-of row (Yes / No) unpicks the rest.
  const chipBase = new WeakMap<
    Element,
    { cls: string | null; attrs: Map<string, string | null> }
  >();
  const chipSpec = (el: Element) => {
    try {
      return JSON.parse(el.getAttribute('data-oc-chip') ?? '{}') as Spec & { one?: number };
    } catch {
      return {} as Spec & { one?: number };
    }
  };
  const unpick = (el: Element) => {
    const base = chipBase.get(el);
    if (!base) return;
    if (base.cls === null) el.removeAttribute('class');
    else el.setAttribute('class', base.cls);
    for (const [name, value] of base.attrs) {
      if (value === null) el.removeAttribute(name);
      else el.setAttribute(name, value);
    }
    el.removeAttribute('data-oc-picked');
  };
  const pick = (el: Element) => {
    const spec = chipSpec(el);
    if (spec.one) {
      for (const other of el.parentElement?.querySelectorAll(':scope > [data-oc-chip]') ?? []) {
        if (other !== el) unpick(other);
      }
    } else if (el.hasAttribute('data-oc-picked')) {
      unpick(el);
      return;
    }
    if (!chipBase.has(el)) {
      const attrs = new Map<string, string | null>();
      for (const name of Object.keys(spec.a ?? {})) attrs.set(name, el.getAttribute(name));
      chipBase.set(el, { cls: el.getAttribute('class'), attrs });
    }
    for (const name of (spec['-'] ?? '').split(/\s+/).filter(Boolean)) el.classList.remove(name);
    for (const name of (spec['+'] ?? '').split(/\s+/).filter(Boolean)) el.classList.add(name);
    for (const [name, value] of Object.entries(spec.a ?? {})) {
      if (value === null) el.removeAttribute(name);
      else el.setAttribute(name, value);
    }
    el.setAttribute('data-oc-picked', '');
  };
  const status = () => {
    let el = form.querySelector<HTMLElement>('[data-oc-status]');
    if (!el) {
      el = form.ownerDocument.createElement('p');
      el.setAttribute('data-oc-status', '');
      el.setAttribute('role', 'alert');
      el.style.cssText = 'margin:8px 0 0;font-size:14px;color:#b91c1c;text-align:center';
      form.appendChild(el);
    }
    return el;
  };
  const check = () => {
    let ok = true;
    let first: Field | null = null;
    for (const el of form.querySelectorAll<Field>('input,select,textarea')) {
      if (!el.name || !inStep(el)) continue;
      const bad =
        (el.hasAttribute('data-oc-req') && isEmpty(el)) ||
        (!isEmpty(el) && typeof el.checkValidity === 'function' && !el.checkValidity());
      for (const err of form.querySelectorAll(`[data-oc-err="${CSS.escape(el.name)}"]`)) {
        if (inStep(err)) err.toggleAttribute('data-oc-on', bad);
      }
      for (const name of (el.getAttribute('data-oc-errc') ?? '').split(/\s+/).filter(Boolean)) {
        el.classList.toggle(name, bad);
      }
      if (bad) {
        el.setAttribute('aria-invalid', 'true');
        ok = false;
        first ??= el;
      } else el.removeAttribute('aria-invalid');
    }
    first?.focus();
    return ok;
  };
  form.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const chip = target?.closest('[data-oc-chip]');
    if (chip && form.contains(chip)) {
      event.preventDefault();
      pick(chip);
      return;
    }
    const next = target?.closest('[data-oc-next]');
    if (next && form.contains(next)) {
      event.preventDefault();
      const at = stepNos.indexOf(current);
      if (check() && at >= 0 && at < stepNos.length - 1) show(stepNos[at + 1]!);
      return;
    }
    const back = target?.closest('[data-oc-back]');
    if (back && form.contains(back)) {
      event.preventDefault();
      const at = stepNos.indexOf(current);
      if (at > 0) show(stepNos[at - 1]!);
    }
  });
  // Enter in a field of a step that isn't the last moves on, as the source's Next did.
  form.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
    const at = stepNos.indexOf(current);
    if (at >= 0 && at < stepNos.length - 1) {
      event.preventDefault();
      if (check()) show(stepNos[at + 1]!);
    }
  });
  // CO3.12: the source's typing format ("(###) ###-####"), filled as the digits come, never past what's typed.
  form.addEventListener('input', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const mask = input.getAttribute('data-oc-mask');
    if (!mask) return;
    const digits = input.value.replaceAll(/\D/g, '');
    let out = '';
    let used = 0;
    for (const ch of mask) {
      if (used >= digits.length) break;
      if (ch === '#') {
        out += digits[used];
        used += 1;
      } else out += ch;
    }
    if (out !== input.value) input.value = out;
  });
  // The source showed the picked file's name with its own script; the copy shows it under the upload box.
  form.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
    let note = input.parentElement?.querySelector<HTMLElement>(':scope > [data-oc-files]');
    if (!note) {
      note = form.ownerDocument.createElement('span');
      note.setAttribute('data-oc-files', '');
      note.style.cssText = 'display:block;margin-top:6px;font-size:12px;font-weight:600';
      input.insertAdjacentElement('afterend', note);
    }
    note.textContent = [...(input.files ?? [])].map((file) => `✓ ${file.name}`).join('  ');
  });
  let sending = false;
  form.addEventListener('submit', (event) => {
    if (!check()) {
      event.preventDefault();
      return;
    }
    if (form.hasAttribute('data-oc-native')) {
      if (options.preview) event.preventDefault();
      return;
    }
    event.preventDefault();
    const raw = form.getAttribute('data-oc-send');
    if (!raw || sending) return;
    if (options.preview) {
      status().textContent = 'This form sends once the site is published.';
      return;
    }
    let sends: CloneSend[];
    try {
      sends = JSON.parse(raw) as CloneSend[];
    } catch {
      return;
    }
    sending = true;
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (button) button.disabled = true;
    const uuids = new Map<string, string>();
    const now = new Date();
    void (async () => {
      try {
        for (const send of sends) {
          const { url, init } = requestOf(send, form, uuids, now);
          // eslint-disable-next-line no-await-in-loop -- in the source's order (a later one may need an earlier one)
          const response = await fetchImpl(url, init);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
        }
        const id = form.getAttribute('data-oc-form') ?? '';
        const ok = form.querySelectorAll('[data-oc-ok]');
        if (ok.length > 0) {
          for (const child of form.children) {
            if (!child.hasAttribute('data-oc-ok')) (child as HTMLElement).hidden = true;
          }
          for (const el of ok) el.setAttribute('data-oc-on', '');
        }
        for (const el of form.ownerDocument.querySelectorAll('[data-oc-in]')) {
          if (idsOf(el, 'data-oc-in').includes(`ok-${id}`)) el.setAttribute('data-oc-on', '');
        }
        form.reset();
        if (stepNos.length > 0) show(stepNos[0]!);
        status().textContent = '';
      } catch (error) {
        console.warn('The form could not send', error);
        status().textContent = FORM_ERROR;
      } finally {
        sending = false;
        if (button) button.disabled = false;
      }
    })();
  });
}

export function enhanceCloneForms(doc: Document = document, options: { preview?: boolean } = {}) {
  for (const form of doc.querySelectorAll<HTMLFormElement>('form[data-oc-form]')) {
    enhanceCloneForm(form, options);
  }
}
