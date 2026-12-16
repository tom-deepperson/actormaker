/**
 * The adventure notebook: notes on people, places, things, events and factions, the links between
 * them, and the in-game clock.
 *
 * Time is kept in minutes from the start of the campaign (negative = before it). "24 years ago" is
 * turned into an absolute time when it is saved, so it keeps ageing as the clock moves. The clock
 * itself is the sum of a log (rests and time the DM says passed), so a mis-tapped rest can be removed.
 */
import type { CharacterSheet } from './model';
import type { RestType } from './tracker';

export const HOUR = 60;
export const DAY = 24 * HOUR;
export const YEAR = 365 * DAY;

export const UNITS = { hours: HOUR, days: DAY, weeks: 7 * DAY, months: 30 * DAY, years: YEAR } as const;
export type Unit = keyof typeof UNITS;

export const KINDS = ['person', 'place', 'thing', 'event', 'faction', 'other'] as const;
export type EntryKind = (typeof KINDS)[number];

export const KIND_LABEL: Record<EntryKind, string> = {
  person: 'Person', place: 'Place', thing: 'Thing', event: 'Event', faction: 'Faction', other: 'Other',
};
export const KIND_ICON: Record<EntryKind | 'me', string> = {
  person: '👤', place: '📍', thing: '🗝', event: '⚡', faction: '⚑', other: '✎', me: '★',
};

/** The player character, as a link end and a diagram node. */
export const ME = 'me';

export interface Entry {
  id: string;
  kind: EntryKind;
  name: string;
  notes: string;
  createdAt: number;
  /** Events: when it happened. Null or missing = not known. */
  at?: number | null;
  /** People: when they were born, from the age given. */
  born?: number | null;
  /** Where the node was dragged to on the diagram. */
  pos?: { x: number; y: number } | null;
}

export interface Link { id: string; from: string; to: string; label: string }

export interface TimeStep { id: string; minutes: number; label: string; recordedAt: number }

export interface Notebook {
  slug: string;
  entries: Entry[];
  links: Link[];
  log: TimeStep[];
  /** How far a long rest moves the clock. */
  longRestMinutes: number;
  /** Pinned once, so the character gets older as time passes. `age` is the age it was worked out from. */
  birth: { at: number; age: number } | null;
  /** Set in the notebook when the sheet has no age, or the wrong one. */
  ageOverride?: number | null;
  /** Real people (players, the DM) kept out of notes read by the AI. */
  privateNames?: string[];
}

export const emptyNotebook = (slug: string): Notebook => ({
  slug, entries: [], links: [], log: [], longRestMinutes: DAY, birth: null, ageOverride: null,
});

/** Fill in anything missing (older or hand-edited backups). */
export function normalizeNotebook(n: Partial<Notebook> & { slug: string }): Notebook {
  return {
    ...emptyNotebook(n.slug),
    ...n,
    entries: Array.isArray(n.entries) ? n.entries : [],
    links: Array.isArray(n.links) ? n.links : [],
    log: Array.isArray(n.log) ? n.log : [],
  };
}

export const newId = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------------------------------------------------------------- clock

export const nowMinutes = (n: Notebook): number => n.log.reduce((sum, s) => sum + s.minutes, 0);

/** "Day 1" is the day the campaign started. */
export const dayNumber = (minutes: number): number => Math.floor(minutes / DAY) + 1;

export function passTime(n: Notebook, minutes: number, label: string, recordedAt = Date.now()): Notebook {
  if (!Number.isFinite(minutes) || minutes <= 0) return n;
  return { ...n, log: [...n.log, { id: newId(), minutes: Math.round(minutes), label, recordedAt }] };
}

export const restTime = (n: Notebook, rest: RestType): Notebook =>
  rest === 'short' ? passTime(n, HOUR, 'Short rest') : passTime(n, n.longRestMinutes, 'Long rest');

export const removeStep = (n: Notebook, id: string): Notebook => ({ ...n, log: n.log.filter((s) => s.id !== id) });

/** An absolute time from "`amount` `unit` ago" (or from now). */
export const timeFrom = (now: number, amount: number, unit: Unit, direction: 'ago' | 'ahead'): number =>
  now + Math.round(amount * UNITS[unit]) * (direction === 'ago' ? -1 : 1);

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

export function formatSpan(minutes: number): string {
  const m = Math.abs(minutes);
  if (m < HOUR) return plural(Math.round(m), 'minute');
  if (m < 2 * DAY) return plural(Math.floor(m / HOUR), 'hour');
  if (m < 60 * DAY) return plural(Math.floor(m / DAY), 'day');
  if (m < 2 * YEAR) return plural(Math.floor(m / UNITS.months), 'month');
  return plural(Math.floor(m / YEAR), 'year');
}

/** A whole number and unit for `minutes`, to prefill the "how long ago" fields; rounds down like `formatSpan`. */
export function splitSpan(minutes: number): { amount: number; unit: Unit } {
  const m = Math.abs(minutes);
  const unit: Unit = m >= 2 * YEAR || (m > 0 && m % YEAR === 0) ? 'years' : m >= 60 * DAY ? 'months' : m >= 2 * DAY || m === 0 ? 'days' : 'hours';
  return { amount: Math.floor(m / UNITS[unit]), unit };
}

export function formatWhen(at: number, now: number): string {
  if (at === now) return 'just now';
  return at < now ? `${formatSpan(now - at)} ago` : `in ${formatSpan(at - now)}`;
}

// ---------------------------------------------------------------- age and birth

/** The first number in the sheet's free-text age ("22", "Sample age (93)."). */
export function sheetAge(sheet: CharacterSheet): number | null {
  const raw = sheet.appearance?.age;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const m = /\d[\d,]*/.exec(String(raw));
  const age = m ? Number(m[0].replace(/,/g, '')) : NaN;
  return Number.isFinite(age) && age > 0 ? age : null;
}

/**
 * Pin the birth from the sheet's age. The first time, that age is taken as the age when the campaign
 * started; if the sheet's age later changes, it is the age today. Returns `n` itself if nothing changes.
 */
export function syncBirth(n: Notebook, age: number | null): Notebook {
  if (n.ageOverride != null) return n;
  if (age === null) return n.birth ? { ...n, birth: null } : n;
  if (n.birth?.age === age) return n;
  return { ...n, birth: { at: bornFor(age, n.birth ? nowMinutes(n) : 0), age } };
}

/** "I am `age` years old today"; null goes back to the sheet's age. */
export function setAge(n: Notebook, age: number | null, fromSheet: number | null): Notebook {
  if (age === null) return syncBirth({ ...n, ageOverride: null, birth: null }, fromSheet);
  return { ...n, ageOverride: age, birth: { at: bornFor(age, nowMinutes(n)), age } };
}

export const ageAt = (born: number, when: number): number => Math.floor((when - born) / YEAR);

/**
 * When someone who is `age` at `when` was born. The birthday isn't known, so it is put half a year
 * from it: "3 days ago" is then still the same age, and the next birthday is months off.
 */
export const bornFor = (age: number, when: number): number => when - Math.round((age + 0.5) * YEAR);

// ---------------------------------------------------------------- entries and links

/** Add or replace an entry together with its links (both directions). */
export function saveEntry(n: Notebook, entry: Entry, links: Link[]): Notebook {
  const exists = n.entries.some((e) => e.id === entry.id);
  const entries = exists ? n.entries.map((e) => (e.id === entry.id ? entry : e)) : [...n.entries, entry];
  const ids = new Set([ME, ...entries.map((e) => e.id)]);
  const others = n.links.filter((l) => l.from !== entry.id && l.to !== entry.id);
  return { ...n, entries, links: [...others, ...links.filter((l) => ids.has(l.from) && ids.has(l.to) && l.from !== l.to)] };
}

export const deleteEntry = (n: Notebook, id: string): Notebook => ({
  ...n,
  entries: n.entries.filter((e) => e.id !== id),
  links: n.links.filter((l) => l.from !== id && l.to !== id),
});

export const linksOf = (n: Notebook, id: string): Link[] => n.links.filter((l) => l.from === id || l.to === id);

export const setPositions = (n: Notebook, pos: Record<string, { x: number; y: number } | null>): Notebook => ({
  ...n,
  entries: n.entries.map((e) => (e.id in pos ? { ...e, pos: pos[e.id] } : e)),
});

// ---------------------------------------------------------------- timeline

export interface TimelineItem {
  key: string;
  at: number;
  title: string;
  detail: string;
  icon: string;
  /** Set when tapping it should open a note. */
  entryId?: string;
}

/** Dated events and every known birth (the character's and people's), oldest first. */
export function timeline(n: Notebook, myName: string): TimelineItem[] {
  const items: TimelineItem[] = [];
  if (n.birth) items.push({ key: ME, at: n.birth.at, title: `${myName} is born`, detail: '', icon: KIND_ICON.me });
  for (const e of n.entries) {
    if (e.kind === 'event' && e.at != null) {
      items.push({ key: e.id, at: e.at, title: e.name, detail: e.notes, icon: KIND_ICON.event, entryId: e.id });
    } else if (e.kind === 'person' && e.born != null) {
      items.push({ key: e.id, at: e.born, title: `${e.name} is born`, detail: '', icon: KIND_ICON.person, entryId: e.id });
    }
  }
  return items.sort((a, b) => a.at - b.at);
}

export const undatedEvents = (n: Notebook): Entry[] => n.entries.filter((e) => e.kind === 'event' && e.at == null);
