/**
 * Takes real-world details out of pasted text on the device, before any of it is sent to an AI provider:
 * email headers, addresses, phone numbers, web links and the names of the people at the table.
 */

const DATE_LINE = /^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+)?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}|\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?),?(?:\s+\d{4},?)?(?:\s+(?:at\s+)?\d{1,2}:\d{2}\s*(?:am|pm)?)(?:\s+\(.*\))?$/i;
const TIME_LINE = /^\d{1,2}:\d{2}\s*(?:am|pm)(?:\s+\(.*\))?$/i;
/** Phones show older mail with no time: "Jan 6". Only trusted right above a "to me" line. */
const SHORT_DATE = /^(?:yesterday|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:,?\s+\d{4})?)$/i;
const CLIENT_LINE = /^(?:attachments?|(?:one|\d+) attachments?|[•*\s]*scanned by gmail|reply(?: all)?|forward|show quoted text|sent from my .*|-+ ?(?:forwarded|original) message ?-+)$/i;
const FIELD_LINE = /^(?:from|to|cc|bcc|reply-to|sent|date):/i;
const RECIPIENT = '[^\\s,]+(?: [^\\s,]+)?';
const TO_LINE = new RegExp(`^to ${RECIPIENT}(?:, ?${RECIPIENT})*(?<![.!?;:])$`);
const TO_ME = /^to me(?:,.*)?$/;
/** Lines only an email app adds. Phones copy these without the sender's address. */
const MAIL_MARK = /^(?:show quoted text|[•*\s]*scanned by gmail|sent from my .*|-+ ?(?:forwarded|original) message ?-+)$/i;
const EMAIL = /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/gu;
const ADDRESSED = /<?[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+>?/gu;
const URL_LIKE = /\b(?:https?:\/\/|www\.)\S+/gi;
const PHONE = /(?<![\w.])(?:\+?\d{1,3}[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]\d{3}[ .-]\d{4}(?!\w)/g;
const WORD = "\\p{Lu}[\\p{L}'’-]+";
const NAME = `${WORD}(?:\\s+(?:\\p{Lu}\\.|${WORD})){0,3}`;
const BEFORE_ADDRESS = new RegExp(`(${NAME})"?\\s*<[^<>\\s]+@[^<>\\s]+>`, 'gu');
const GREETING = new RegExp(`^(?:hey|hi|hiya|hello|dear|yo)(?: there)?,?\\s+(${NAME})\\s*[,!.:-]*$`, 'iu');
const INLINE_GREETING = new RegExp(`^(?:[Hh]ey|[Hh]i|[Hh]iya|[Hh]ello|[Dd]ear)(?: there)?,?\\s+(${WORD})\\s*[,!]`, 'u');
const BARE_GREETING = new RegExp(`^(${WORD})\\s*[,!]$`, 'u');
const SIGN_OFF = new RegExp(`^[-–—~]?\\s*(${WORD}(?:\\s+${WORD})?)$`, 'u');
const CLOSING = /^(?:thanks|thank you|cheers|best|regards|kind regards|love|lurv|sincerely|yours|see you|talk soon|ta)\b.{0,20}$/i;
/** A closing by itself ("Cheers," or "Thanks again!"), clear enough to trust in the middle of a text. */
const CLOSING_ALONE = /^(?:(?:many )?thanks|thank you|cheers|best|(?:best |kind |warm )?regards|love|lurv|sincerely|yours|see you|talk soon|ta)(?:(?: [\w']+){0,2}[,!.]+)?$/i;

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

const unquote = (raw: string) => raw.replace(/^[>\s]+/, '').trim();
const isName = (s: string) => new RegExp(`^${NAME}$`, 'u').test(s);
const isEmailThread = (text: string) =>
  text.search(EMAIL) >= 0 || text.split(/\r?\n/).map(unquote).some((t) => MAIL_MARK.test(t) || TO_ME.test(t));

interface Line {
  text: string;
  role: 'body' | 'drop' | 'header';
  /** Who sent the message, when the line says so without an address. */
  sender?: string;
}

function classify(text: string): Line[] {
  const thread = isEmailThread(text);
  const raws = text.split(/\r?\n/);
  const lines = raws.map(unquote);
  /** The next line that says something, past what the email app adds. */
  const next = (i: number) => lines.slice(i + 1).find((t) => t && !CLIENT_LINE.test(t)) ?? '';
  const isDate = (t: string, i: number) => DATE_LINE.test(t) || TIME_LINE.test(t) || (SHORT_DATE.test(t) && TO_ME.test(next(i)));
  /** "Sam Baker" above a date or "to me", or "Sam Baker Jan 6" on one line. */
  const senderOf = (t: string, i: number): string | undefined => {
    const after = next(i);
    if (isName(t) && !SHORT_DATE.test(t) && (TO_ME.test(after) || isDate(after, lines.indexOf(after, i + 1)))) return t;
    const words = t.split(/\s+/);
    for (let n = 1; n <= 4 && n < words.length; n++) {
      const name = words.slice(0, n).join(' ');
      if (isName(name) && isDate(words.slice(n).join(' '), i)) return name;
    }
    return undefined;
  };
  // "to Sam" is only a header right under another one; anywhere else it is a wrapped line of the story.
  let inHeader = false;
  const line = (raw: string, i: number): Line => {
    const t = lines[i];
    if (!thread || !t) return { text: raw, role: 'body' };
    const address = t.search(EMAIL) >= 0;
    if (FIELD_LINE.test(t) || (address && (/>$/.test(t) || /wrote:$/i.test(t) || t.replace(ADDRESSED, '').trim() === ''))) return { text: t, role: 'header' };
    if (isDate(t, i) || CLIENT_LINE.test(t) || TO_ME.test(t) || (inHeader && TO_LINE.test(t))) return { text: t, role: 'drop' };
    const sender = senderOf(t, i);
    if (sender) return { text: t, role: 'header', sender };
    return { text: raw, role: 'body' };
  };
  return raws.map((raw, i) => {
    const l = line(raw, i);
    if (lines[i]) inHeader = l.role !== 'body';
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
    if (l.sender) add(l.sender);
    if (l.role === 'body') {
      if (l.text.trim()) messages[messages.length - 1].push(unquote(l.text));
      continue;
    }
    // Headers and "Show quoted text" both end a message, so the line before may be a sign-off.
    if (messages[messages.length - 1].length) messages.push([]);
    const to = /^(?:(?:from|to|cc|bcc):\s*|to )(.+)$/i.exec(l.text);
    if (to) for (const part of to[1].replace(ADDRESSED, '').split(/[,;]/)) if (isName(part.trim())) add(part.trim());
  }
  const signedOff = (body: string[], i: number) => (i > 0 && CLOSING_ALONE.test(body[i - 1]) ? SIGN_OFF.exec(body[i]) : null);
  // A closing and a name make it a letter, even with nothing from an email app.
  const letter = thread || messages.some((body) => body.some((_, i) => signedOff(body, i)));
  for (const body of messages) {
    body.forEach((t, i) => {
      const hello = i === 0 || letter ? GREETING.exec(t) ?? (letter ? INLINE_GREETING.exec(t) : null) : null;
      // GREETING ignores case for "hey", so check the name itself is written as one.
      if (hello && /^\p{Lu}/u.test(hello[1])) add(hello[1]);
      const bare = i === 0 && thread ? BARE_GREETING.exec(t) : null;
      if (bare) add(bare[1]);
      const atEnd = i > 0 && i === body.length - 1 && (thread || CLOSING.test(body[i - 1])) ? SIGN_OFF.exec(t) : null;
      const name = signedOff(body, i) ?? atEnd;
      if (name) add(name[1]);
    });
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
