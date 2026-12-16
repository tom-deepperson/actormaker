import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractNotebook } from '../src/ai/assistant';
import { type AiProvider, AiTruncatedError, DEFAULT_AI_SETTINGS } from '../src/ai/client';
import { type Entry, YEAR, DAY, ME, ageAt, emptyNotebook } from '../src/data/notebook';
import { type Me, activeLinks, applyDraft, extractPrompt, findMatch, nameKey, parseExtraction } from '../src/ai/notebookExtract';
import { detectNames, parseNames, redactSource, suggestPlayers } from '../src/ai/redact';

const me: Me = { shown: 'Corvin', secret: 'Mira' };

const THREAD = `Pat Example <pat@example.com>
Attachments
Mon, Jan 5, 5:21 PM
to dmsam

Sam,

Attached the sheet. Call me on 555-010-1234 or see https://example.com/doc?id=9.

-Patty
 One attachment
  •  Scanned by Gmail

Sam Baker <dmsam@example.org>
Tue, Jan 6, 9:50 AM
to me

Hey Patty!

Corvin fits well. The Baker at the Gilded Goose will know more. Greyford fell 15 years ago.
To me the Ash Legion is the bigger threat, and Sam will say so too.
Rook (Robin) and Tess Ironhand (Alex) grew up there.

Lurv,

Sam

On Wed, Jan 7, 2026 at 3:52 PM Pat Example <pat@example.com> wrote:
> Thanks Sam!`;

describe('taking real people out of pasted text', () => {
  const names = detectNames(THREAD, ['Corvin', 'Mira']);

  it('finds the people writing from headers, greetings and sign-offs', () => {
    expect(new Set(names)).toEqual(new Set(['Pat Example', 'Pat', 'Sam Baker', 'Sam', 'Patty']));
  });

  it('suggests players named after their character', () => {
    expect(suggestPlayers(THREAD, names, ['Mira'])).toEqual(['Robin', 'Alex']);
  });

  it('sends no headers, contacts or names, and keeps the story', () => {
    const out = redactSource(THREAD, [...names, 'Robin', 'Alex']);
    expect(out).not.toMatch(/example\.(com|org)|@|555|dmsam|Jan|Gmail|attachment\b|wrote|\bSam\b|\bPat|Robin|Alex/i);
    expect(out).toContain('The Baker at the Gilded Goose will know more. Greyford fell 15 years ago.');
    expect(out).toContain('To me the Ash Legion is the bigger threat');
    expect(out).toContain('Rook and Tess Ironhand grew up there.');
  });

  it('keeps a wrapped story line that starts with "to"', () => {
    const out = redactSource(`${THREAD}\n> They marched from the coast\n> to the Ash Temple beneath the town\n> and back\n> to Greyford`, names);
    expect(out).toContain('to the Ash Temple beneath the town');
    expect(out).toContain('to Greyford');
    expect(out).not.toMatch(/^to (?:me|dmsam)$/m);
  });

  it.each<[string, string, string[]]>([
    ['one message body', 'Hey Patty!\n\nCorvin fits well.\n\nLurv,\n\nSam\nShow quoted text', ['Patty', 'Sam']],
    ['sender and date lines', 'Sam Baker\nJan 6, 2026, 9:50 AM\nto me\n\nHey Patty!\nCorvin fits well.\n\nSam\nShow quoted text\n\nPat Example\n3:52 PM (2 hours ago)\nto Sam\n\nSam,\n\nCorvin fits well.\n\n-Patty', ['Sam Baker', 'Sam', 'Patty', 'Pat Example', 'Pat']],
    ['short dates', 'Sam Baker Jan 6\nto me\n\nCorvin fits well.\n\nPat Example\nYesterday\nto me\n\nCorvin fits well.', ['Sam Baker', 'Sam', 'Pat Example', 'Pat']],
    ['nothing from the app at all', 'Corvin fits well.\n\nHey Patty, one more thing.\n\nThanks again!\nSam\n\nP.S. Bring the map.', ['Patty', 'Sam']],
  ])('finds the writers in mail copied from a phone, with no addresses: %s', (_, text, people) => {
    const found = detectNames(text, ['Corvin']);
    expect(new Set(found)).toEqual(new Set(people));
    const out = redactSource(text, found);
    expect(out).toContain('Corvin fits well.');
    expect(out).not.toMatch(/Sam|Pat|Baker|Example|\bJan\b|Yesterday|[AP]M|to me|quoted/);
  });

  it('does not take list items, headings or wrapped lines of plain notes for people', () => {
    const notes = 'Day 3, Jan 6\nHi Maren, said the guard.\nLove potion\nHealing Draught\n- Greyford\n-Hob\nThe best of the Ash Legion\nOld Maren\nthey rode\nto Greyford\nKingsport';
    expect(detectNames(notes)).toEqual([]);
    expect(redactSource(notes, [])).toBe(notes);
  });

  it("leaves plain notes alone and never blocks the character's own name", () => {
    const notes = 'Met Old Maren.\nShe will sail to Greyford\nAsh Legion\nKingsport';
    expect(detectNames(notes)).toEqual([]);
    expect(redactSource(notes, ['Will'])).toBe(notes);
    expect(detectNames('Hi Corvin,\nCome north.\nCheers,\nSam', ['Corvin'])).toEqual(['Sam']);
  });

  it('reads the edited list', () => {
    expect(parseNames(' Sam, sam ,Pat  Example,,')).toEqual(['Sam', 'Pat Example']);
  });
});

const note = (id: string, f: Partial<Entry> = {}): Entry => ({ id, kind: 'place', name: id, notes: '', createdAt: 0, ...f });
const reply = (o: object) => '```json\n' + JSON.stringify(o) + '\n```';

describe('reading the reply', () => {
  const raw = reply({
    entities: [
      { key: 'a', kind: 'place', name: 'Greyford', notes: 'Burned. Ask sam@example.org.' },
      { key: 'b', kind: 'event', name: 'Fall of Greyford', notes: 'Mira lost her family; Sam said so.', when: { amount: '15', unit: 'year', direction: 'ago' } },
      { key: 'c', kind: 'person', name: 'Corvin / Mira', notes: 'the hero' },
      { key: 'd', kind: 'person', name: 'Sam' },
      { key: 'e', kind: 'deity', name: 'Robin' },
      { key: 'f', kind: 'person', name: 'Rook', notes: 'Robin plays this thief.', age: 30 },
      { key: 'g', kind: 'place', name: 'The Greyford', notes: 'River town.' },
    ],
    links: [
      { from: 'c', to: 'b', label: 'survived' }, { from: 'Mira', to: 'a', label: 'from' }, { from: 'f', to: 'g', label: 'grew up in' },
      { from: 'f', to: 'a', label: 'grew up in' }, { from: 'f', to: 'Ash Legion', label: 'hunted by' },
      { from: 'a', to: 'nowhere', label: 'x' }, { from: 'd', to: 'a', label: 'x' }, { from: 'a', to: 'g', label: 'self' },
    ],
    players: ['Robin'],
    leftOut: ['Snacks'],
  });
  const nb = { ...emptyNotebook('t'), entries: [note('old', { kind: 'faction', name: 'The Ash Legion' })] };
  const d = parseExtraction(raw, me, nb, ['Sam']);
  const by = (n: string) => d.entities.find((e) => e.name === n)!;

  it('drops blocked people, unticks likely ones, and never makes a note for the character', () => {
    expect(d.entities.map((e) => [e.name, e.include])).toEqual([['Greyford', true], ['Fall of Greyford', true], ['Robin', false], ['Rook', true]]);
    expect(d.leftOut).toEqual(['One name on your never-include list', 'Snacks']);
    expect(JSON.stringify(d)).not.toMatch(/Mira|Sam\b|@/);
    expect(by('Fall of Greyford').notes).toBe('Corvin lost her family; a player said so.');
    expect(by('Rook').notes).toBe('a player plays this thief.');
    expect(by('Robin').kind).toBe('other');
  });

  it('joins repeats and resolves link ends by key, name or existing note', () => {
    expect(by('Greyford').notes).toContain('River town.');
    const g = by('Greyford').key;
    expect(d.links.map((l) => [l.from, l.label, l.to])).toEqual([
      [ME, 'survived', by('Fall of Greyford').key], [ME, 'from', g], [by('Rook').key, 'grew up in', g], [by('Rook').key, 'hunted by', 'old'],
    ]);
  });

  it('saves ticked notes and their links, with times from the chosen anchor', () => {
    const off = { ...d, entities: d.entities.map((e) => (e.name === 'Rook' ? { ...e, include: false } : e)) };
    expect(activeLinks(off)).toHaveLength(2);
    const out = applyDraft(nb, off, 10 * DAY);
    expect(out.entries.map((e) => e.name)).toEqual(['The Ash Legion', 'Greyford', 'Fall of Greyford']);
    expect(out.entries[2].at).toBe(10 * DAY - 15 * YEAR);
    expect(out.links).toHaveLength(2);
    const all = applyDraft(nb, d, 0);
    expect(ageAt(all.entries.find((e) => e.name === 'Rook')!.born!, 0)).toBe(30);
  });

  it('adding the same thing twice changes nothing more', () => {
    const once = applyDraft(nb, d, 0);
    const twice = applyDraft(once, d, 0);
    expect(twice.entries).toEqual(once.entries);
    expect(twice.links).toEqual(once.links);
  });

  it('rejects a reply that is not JSON', () => {
    expect(() => parseExtraction('Sorry, I cannot.', me, nb, [])).toThrow(/couldn't be read/);
  });
});

describe('matching existing notes', () => {
  const entries = [note('e', { name: 'Holy Empire of Amar', notes: 'Big.\nAlso called: Amar, The Empire' })];
  it('ignores "the", case and accents, and knows other names', () => {
    expect(nameKey('  The Élder’s Gate! ')).toBe('elders gate');
    expect(findMatch(entries, { name: 'amar', aliases: [] })?.id).toBe('e');
    expect(findMatch(entries, { name: 'Sun Empire', aliases: ['empire'] })?.id).toBe('e');
    expect(findMatch(entries, { name: 'Amar', aliases: [], separate: true })).toBeUndefined();
    expect(findMatch(entries, { name: 'Amarth', aliases: [] })).toBeUndefined();
  });

  it('keeps what an existing note already says', () => {
    const n = { ...emptyNotebook('t'), entries: [note('w', { kind: 'event', name: 'War', at: -5, notes: 'Mine.' })] };
    const d = parseExtraction(reply({ entities: [{ key: 'x', kind: 'event', name: 'The War', notes: 'New fact.', when: { amount: 2, unit: 'years' } }] }), me, n, []);
    expect(applyDraft(n, d, 0).entries).toEqual([note('w', { kind: 'event', name: 'War', at: -5, notes: 'Mine.\nNew fact.' , born: undefined })]);
  });
});

describe('prompt', () => {
  it('names the character, existing notes and the material', () => {
    const p = extractPrompt(me, [note('x', { name: 'Greyford' })], 'the text', true);
    expect(p).toContain('"Corvin" or "Mira"');
    expect(p).toContain('- Greyford (place)');
    expect(p).toContain('<<<\nthe text\n>>>');
    expect(p).toContain('crossed-out');
    expect(extractPrompt({ shown: 'Brin', secret: null }, [], 't', false)).not.toMatch(/crossed-out|is a secret|Already in/);
  });
});

describe.each<[AiProvider, (t: string) => object, object]>([
  ['gemini', (t) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: t }] } }] }), { candidates: [{ finishReason: 'MAX_TOKENS' }] }],
  ['openai', (t) => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: t }] }] }), { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }],
  ['anthropic', (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] }), { stop_reason: 'max_tokens', content: [] }],
])('asking %s', (provider, answer, cutOff) => {
  afterEach(() => vi.unstubAllGlobals());
  const settings = { ...DEFAULT_AI_SETTINGS, provider, geminiKey: 'k', openaiKey: 'k', anthropicKey: 'k' };
  const names = ['Pat Example', 'Pat', 'Patty', 'Sam Baker', 'Sam', 'Robin', 'Alex'];
  const page = { mimeType: 'image/jpeg', base64: 'QUJD', fileName: 'page-1.jpg' };
  const ask = () => extractNotebook(settings, me, emptyNotebook('t'), redactSource(THREAD, names), [page], names);

  it('sends the picture and cleaned text once, with no web search', async () => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(answer(reply({ entities: [{ key: 'a', kind: 'place', name: 'Greyford' }] })))));
    vi.stubGlobal('fetch', fetched);
    expect((await ask()).entities.map((e) => e.name)).toEqual(['Greyford']);
    expect(fetched).toHaveBeenCalledTimes(1);
    const body = String(fetched.mock.calls[0][1].body);
    expect(JSON.parse(body)).not.toHaveProperty('tools');
    expect(body).toContain('QUJD');
    expect(body).toContain('Greyford fell 15 years ago');
    // "Rook (Sam)" is the prompt's own made-up example.
    expect(body.split('Material:')[1]).not.toMatch(/@|example\.|555|Pat|Sam|Robin|Alex/);
  });

  it('says so when the answer is cut off', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(cutOff)));
    await expect(ask()).rejects.toBeInstanceOf(AiTruncatedError);
  });
});
