/**
 * EXTERNAL-BACKEND-PLAN EB4.6: what an AI reads about an owner's backend, without keys and, in logs, without what
 * tells who a visitor is. By pattern, so it's a net and not a promise: a function's own `console.log` can say anything.
 */

const KEYS: readonly RegExp[] = [
  /\bsb_secret_[\w-]{8,}/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{5,}/g,
  /\b(?:sk|rk|whsec|re|ghp|gho|xox[abp]|AC|SG)[_.-][\w.-]{16,}/g,
  /\bBearer\s+[\w.~+/=-]{12,}/gi,
];

export function hideKeys(text: string): string {
  return KEYS.reduce((now, key) => now.replaceAll(key, '[key]'), text);
}

/** What a question's address may say: which columns and how many, never which values. */
const SAFE_PARAMETER_RE = /^(?:select|columns|order|limit|offset|on_conflict)$/;

export function hidePersonal(text: string): string {
  return (
    hideKeys(text)
      .replaceAll(/([?&])([\w.%-]+)=([^&\s"']*)/g, (all, mark: string, name: string) =>
        SAFE_PARAMETER_RE.test(name) ? all : `${mark}${name}=…`,
      )
      .replaceAll(/[\w.+%-]+(?:@|%40)[\w-]+(?:\.[\w-]+)+/g, '[email]')
      // Postgres quotes the value it refused.
      .replaceAll(/(Key \([^)]*\)=)\([^)]*\)/g, '$1([value])')
      .replaceAll(/(invalid input (?:syntax|value) for [^:"]+: )"[^"]*"/g, '$1"[value]"')
      .replaceAll(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[address]')
      .replaceAll(/(?<![\w:])(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{0,4}(?![\w:])/gi, '[address]')
      .replaceAll(/\+\d[\d\s().-]{7,16}\d\b/g, '[phone]')
      .replaceAll(/(?<![\w-])\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?![\w-])/g, '[phone]')
  );
}
