/**
 * Whether the owner's own words are a command to put the site live now ("publish it", "ok, make it live please"), so
 * the confirmation card can be left out. Anything else that mentions publishing ("How do I publish?", "before we
 * publish", "we'll publish next week", a quoted "publish it") keeps the card: it's the only gate when the model, or
 * text it read somewhere, calls `publish_site`. When in doubt, the owner gets the card.
 */

const THING =
  '(?:it|this|that|them|everything|all(?: of (?:it|this|that))?|(?:(?:all|my|our|the|this|that|these|those|your) )+(?:[\\w-]+ ){0,3}(?:site|website|web ?site|web ?page|page|pages|homepage|app|store|shop|project|changes?|edits|updates?|version|draft|work))';
/** What may follow the command, so "publish button is broken" or "go live date" isn't one. */
const END =
  '(?=$| (?:now|please|pls|plz|today|tonight|again|already|asap|right|straight|immediately|thanks|thank|thx|for|to|at|on|under|with|so|as|then|too|when you|once you|after you|when it|once it|if you|if it|and)\\b)';
const PUBLISH = '(?:re-?)?(?:publish|publis|publsh|publsih|publih|pubish|pubilsh|pulish)';
const COMMAND_RE = new RegExp(
  `^(?:${PUBLISH}(?: ${THING})?|go live|(?:make|put|take|get|set|push|bring|send) ${THING} (?:live|online|up)|push live|(?:launch|deploy) ${THING})${END}`,
);

const LEAD_INS = [
  /^(?:ok(?:ay)?|k|yes|yep|yeah|yup|sure|great|perfect|cool|nice|good|awesome|excellent|amazing|fine|done|alright|all right|right|now|then|and|so|also|finally|hey|hi|hello|well|please|pls|plz|kindly|just|simply|go ahead|go on|do it|thanks|thank you|let'?s|let us)\b/,
  /^(?:it |this |that |all |everything )?(?:looks|is) (?:good|great|perfect|fine|ready|amazing|nice|done)\b/,
  /^(?:can|could|would|will|may) (?:you|u|we)\b(?: please| pls| plz)?/,
  /^(?:you|u) (?:can|may|should)\b/,
  /^(?:i|we)(?: (?:want|need|would like|wanna)|'?d like)(?: you)?(?: to)?\b/,
  /^(?:i'?m|i am|we'?re|we are) (?:ready|happy)(?: to)?\b/,
  /^(?:ready|time|it'?s time)(?: to)?\b/,
];

/** Asking about publishing, or saying who does it and when. */
const NOT_A_COMMAND_RE =
  /\bhow (?:to|do|does|can|could|would|should)\b|^(?:how|why|what|where|who|which|when|should|shall|do|does|did|is|are|am|was|were|has|have|can i|could i|may i|if i|once i|after i|when i|before)\b|^(?:i|we|he|she|they)(?:'ll| will| can| could| should| might| may|'m going| am going|'re going| are going| plan| tried| did| was| were)\b/;
const NEGATED_RE =
  /\b(?:don'?t|do not|not yet|never|no need to|hold off|hold on|wait|instead of|without)\b/;
const LATER_RE =
  /\b(?:tomorrow|later|soon|someday|eventually|next (?:week|month|year|time)|(?:this|next|on) (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend)|in (?:a|an|\d+|two|three) (?:minutes?|hours?|days?|weeks?|months?)|(?:when|once|after|until|till|unless|if|before) (?:i|we|my|our|he|she|they)|but)\b/;

const STARTS_LATER_RE = new RegExp(`^(?:${LATER_RE.source})`);

function isCommand(clause: string, isQuestion: boolean): boolean {
  let rest = clause;
  let asked = false;
  for (let trimmed = true; trimmed;) {
    trimmed = false;
    for (const leadIn of LEAD_INS) {
      const match = leadIn.exec(rest);
      if (match) {
        asked ||= /^(?:can|could|would|will|may)\b/.test(match[0]);
        rest = rest.slice(match[0].length).trim();
        trimmed = true;
      }
    }
  }
  // "Publish it?" on its own asks; "can you publish it?" tells.
  return COMMAND_RE.test(rest) && !LATER_RE.test(rest) && (asked || !isQuestion);
}

export function asksToPublishNow(text: string): boolean {
  const plain = text
    .toLowerCase()
    .replaceAll(/[‘’]/g, "'")
    .replaceAll(/["“”`][^"“”`]*["“”`]/g, ' … ')
    .replaceAll(/\bgo ahead and\b/g, 'go ahead');
  const sentences = plain.match(/[^.!?\n;]+[.!?\n;]*/g) ?? [];
  let found = false;
  for (const sentence of sentences) {
    const isQuestion = /\?/.test(sentence);
    const clauses = sentence
      .split(/[,:()—–]| - |\b(?:and then|and|then)\b/)
      .map((clause) =>
        clause
          .replaceAll(/[^\w' …-]/g, ' ')
          .replaceAll(/\s+/g, ' ')
          .trim(),
      )
      .filter(Boolean);
    const about = clauses.join(' ');
    if (NEGATED_RE.test(about) && /publis|live|launch|online|yet|wait|hold/.test(about)) {
      return false;
    }
    if (NOT_A_COMMAND_RE.test(about)) {
      continue;
    }
    const at = clauses.findIndex((clause) => isCommand(clause, isQuestion));
    found ||= at >= 0 && !clauses.slice(at + 1).some((clause) => STARTS_LATER_RE.test(clause));
  }
  return found;
}
