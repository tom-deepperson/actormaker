/**
 * Takes real-world details out of pasted text on the device, before any of it is sent to an AI provider:
 * email headers, addresses, phone numbers, web links and the names of the people at the table.
 */

const DATE_LINE = /^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?),?(?:\s+\d{4},?)?(?:\s+(?:at\s+)?\d{1,2}:\d{2}\s*(?:am|pm)?)(?:\s+\(.*\))?$/i;
const CLIENT_LINE = /^(?:attachments?|(?:one|\d+) attachments?|[•*\s]*scanned by gmail|reply(?: all)?|forward|show quoted text|sent from my .*|-+ ?(?:forwarded|original) message ?-+)$/i;
const FIELD_LINE = /^(?:from|to|cc|bcc|reply-to|sent|date):/i;
const RECIPIENT = '[^\\s,]+(?: [^\\s,]+)?';
const TO_LINE = new RegExp(`^to ${RECIPIENT}(?:, ?${RECIPIENT})*(?<![.!?;:])$`);
const EMAIL = /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu;
const ADDRESSED = /<?[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+>?/gu;
const URL_LIKE = /\b(?:https?:\/\/|www\.)\S+/gi;
const PHONE = /(?<![\w.])(?:\+?\d{1,3}[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]\d{3}[ .-]\d{4}(?!\w)/g;
const WORD = "\\p{Lu}[\\p{L}'’-]+";
const NAME = `${WORD}(?:\\s+(?:\\p{Lu}\\.|${WORD})){0,3}`;
const BEFORE_ADDRESS = new RegExp(`(${NAME})"?\\s*<[^<>\\s]+@[^<>\\s]+>`, 'gu');
const GREETING = new RegExp(`^(?:hey|hi|hiya|hello|dear|yo)(?: there)?,?\\s+(${NAME})\\s*[,!.:-]*$`, 'iu');
const BARE_GREETING = new RegExp(`^(${WORD})\\s*[,!]$`, 'u');
const SIGN_OFF = new RegExp(`^[-–—~]?\\s*(${WORD}(?:\\s+${WORD})?)$`, 'u');
const CLOSING = /^(?:thanks|thank you|cheers|best|regards|kind regards|love|lurv|sincerely|yours|see you|talk soon|ta)\b.{0,20}$/i;

export const PLAYER = '[player]';

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Split a hand-edited "Pat, Sam Baker" field. */
export const parseNames = (s: string): string[] => uniqueNames(s.split(/[,;\n]/));

export function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((n) => n.trim().replace(/\s+/g, ' ')).filter((n) => {
    const k = n.toLowerCase();
    if (n.length < 2 || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Whole-word match, as written: "Will" is a name, "will" is not. */
export const nameRegex = (name: string, flags = 'gu') =>
  new RegExp(`(?<![\\p{L}\\d])${escapeRegex(name).replace(/\\? /g, '\\s+')}(?![\\p{L}\\d])`, flags);

const isEmailThread = (text: string) => text.search(EMAIL) >= 0;

type Line = { text: string; role: 'body' | 'drop' | 'header' };

function classify(text: string): Line[] {
  const thread = isEmailThread(text);
  // "to me" is only a header right under another one; anywhere else it is a wrapped line of the story.
  let inHeader = false;
  const line = (raw: string): Line => {
    const t = raw.replace(/^[>\s]+/, '').trim();
    if (!thread || !t) return { text: raw, role: 'body' };
    const address = t.search(EMAIL) >= 0;
    if (FIELD_LINE.test(t) || (address && (/>$/.test(t) || /wrote:$/i.test(t) || t.replace(ADDRESSED, '').trim() === ''))) return { text: t, role: 'header' };
    if (DATE_LINE.test(t) || CLIENT_LINE.test(t) || (inHeader && TO_LINE.test(t))) return { text: t, role: 'drop' };
    return { text: raw, role: 'body' };
  };
  return text.split(/\r?\n/).map((raw) => {
    const l = line(raw);
    if (raw.trim()) inHeader = l.role !== 'body';
    return l;
  });
}

/**
 * The people writing: names in email headers, greetings and sign-offs. `keep` (the character's own names) is
 * never reported. A surname alone isn't either: "Baker" or "King" would blank out ordinary words.
 */
export function detectNames(text: string, keep: string[] = []): string[] {
  const found: string[] = [];
  const add = (full: string) => {
    const name = full.replace(/^(?:AM|PM|On|From|To|Cc)\s+/, '').trim();
    const first = name.split(/\s+/)[0];
    found.push(name, first);
  };
  const thread = isEmailThread(text);
  const messages: string[][] = [[]];
  for (const l of classify(text)) {
    for (const m of l.text.matchAll(BEFORE_ADDRESS)) add(m[1]);
    if (l.role === 'header') {
      if (messages[messages.length - 1].length) messages.push([]);
      const field = /^(?:from|to|cc|bcc):\s*(.+)$/i.exec(l.text);
      if (field) for (const part of field[1].replace(ADDRESSED, '').split(/[,;]/)) if (new RegExp(`^${NAME}$`, 'u').test(part.trim())) add(part.trim());
    } else if (l.role === 'drop') {
      const to = /^to (.+)$/.exec(l.text);
      if (to) for (const part of to[1].split(/,\s*/)) if (new RegExp(`^${NAME}$`, 'u').test(part.trim())) add(part.trim());
    } else if (l.text.trim()) messages[messages.length - 1].push(l.text.trim());
  }
  for (const body of messages) {
    if (!body.length) continue;
    const hello = GREETING.exec(body[0]) ?? (thread ? BARE_GREETING.exec(body[0]) : null);
    // The regex ignores case for "hey", so check the name itself is written as one.
    if (hello && /^\p{Lu}/u.test(hello[1])) add(hello[1]);
    const last = body.length > 1 ? SIGN_OFF.exec(body[body.length - 1]) : null;
    if (last && (thread || CLOSING.test(body[body.length - 2]))) add(last[1]);
  }
  const mine = new Set(keep.flatMap((k) => [k, ...k.split(/\s+/)]).map((k) => k.toLowerCase()));
  return uniqueNames(found).filter((n) => !mine.has(n.toLowerCase()) && !/^(?:all|everyone|folks|team|guys|there|me)$/i.test(n));
}

/** Names in "Character (Player)" pairs. Only a suggestion: "The Keep (Greyford)" looks the same. */
export function suggestPlayers(text: string, known: string[], keep: string[] = []): string[] {
  const skip = new Set([...known, ...keep.flatMap((k) => [k, ...k.split(/\s+/)])].map((n) => n.toLowerCase()));
  const pairs = text.matchAll(new RegExp(`${WORD}\\s+\\((${WORD})\\)`, 'gu'));
  return uniqueNames([...pairs].map((m) => m[1])).filter((n) => !skip.has(n.toLowerCase()));
}

/** Replace the given names. "Rook (Sam)" becomes "Rook". */
export function removeNames(text: string, names: string[], replacement = PLAYER): string {
  let out = text;
  for (const n of [...names].sort((a, b) => b.length - a.length)) {
    const re = nameRegex(n);
    out = out.replace(new RegExp(`\\s*\\(${re.source}\\)`, 'gu'), '').replace(re, replacement);
  }
  return out;
}

export const removeContacts = (text: string): string =>
  text.replace(URL_LIKE, '[link]').replace(ADDRESSED, '').replace(PHONE, '[phone]');

/** The text as it will be sent: no headers, contacts or listed names. */
export function redactSource(text: string, names: string[]): string {
  const body = classify(text).filter((l) => l.role === 'body').map((l) => l.text).join('\n');
  return removeNames(removeContacts(body), names).replace(/\n{3,}/g, '\n\n').trim();
}
