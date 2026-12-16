import { describe, expect, it } from 'vitest';
import { layout } from '../src/data/graphLayout';
import {
  type Entry, DAY, HOUR, ME, YEAR, ageAt, dayNumber, deleteEntry, emptyNotebook, formatWhen, nowMinutes,
  passTime, removeStep, restTime, saveEntry, setAge, sheetAge, splitSpan, syncBirth, timeFrom, timeline, undatedEvents,
} from '../src/data/notebook';
import { sheet } from './helpers';

const note = (id: string, fields: Partial<Entry> = {}): Entry => ({ id, kind: 'place', name: id, notes: '', createdAt: 0, ...fields });
const start = emptyNotebook('t');

describe('clock', () => {
  it('rests and passed time move it; removing a step takes it back', () => {
    let n = restTime(restTime(start, 'short'), 'long');
    expect(nowMinutes(n)).toBe(HOUR + DAY);
    expect(dayNumber(nowMinutes(n))).toBe(2);
    n = removeStep(n, n.log[1].id);
    expect(nowMinutes(n)).toBe(HOUR);
    expect(nowMinutes(restTime({ ...start, longRestMinutes: 8 * HOUR }, 'long'))).toBe(8 * HOUR);
    expect(passTime(start, 0, 'x')).toBe(start);
  });

  it('"24 years ago" is stored as a fixed time that keeps ageing', () => {
    const at = timeFrom(0, 24, 'years', 'ago');
    expect(formatWhen(at, 0)).toBe('24 years ago');
    expect(formatWhen(at, YEAR)).toBe('25 years ago');
    expect(formatWhen(timeFrom(0, 3, 'days', 'ahead'), DAY)).toBe('in 2 days');
    expect(formatWhen(timeFrom(0, 18, 'months', 'ago'), 0)).toBe('18 months ago');
    expect(formatWhen(0, 0)).toBe('just now');
  });
});

describe('editing a time', () => {
  it('prefills whole years even after some days have passed', () => {
    expect(splitSpan(24 * YEAR + 25 * HOUR)).toEqual({ amount: 24, unit: 'years' });
    expect(splitSpan(3 * DAY)).toEqual({ amount: 3, unit: 'days' });
    expect(splitSpan(0)).toEqual({ amount: 0, unit: 'days' });
    expect(splitSpan(-5 * HOUR)).toEqual({ amount: 5, unit: 'hours' });
  });
});

describe('age and birth', () => {
  it('reads the number out of a free-text age', () => {
    const age = (v: unknown) => sheetAge(sheet({ appearance: { age: v } }));
    expect(age('22')).toBe(22);
    expect(age('Sample age (93).')).toBe(93);
    expect(age('1,200 years')).toBe(1200);
    expect(age('unknown')).toBeNull();
    expect(sheetAge(sheet())).toBeNull();
  });

  it('pins the birth, so the character gets older as time passes', () => {
    let n = passTime(syncBirth(start, 22), YEAR, 'downtime');
    expect(syncBirth(n, 22)).toBe(n);
    expect(n.birth).toEqual({ at: -22.5 * YEAR, age: 22 });
    // Just before the campaign started they were already that age.
    expect(ageAt(n.birth!.at, -3 * DAY)).toBe(22);
    expect(ageAt(n.birth!.at, nowMinutes(n))).toBe(23);
    // A sheet updated to a new age means that age today.
    n = syncBirth(n, 30);
    expect(ageAt(n.birth!.at, nowMinutes(n))).toBe(30);
  });

  it('a notebook first opened after time has passed still counts from the campaign start', () => {
    expect(syncBirth(passTime(start, YEAR, 'x'), 20).birth!.at).toBe(-20.5 * YEAR);
  });

  it('an age set by hand wins until it is cleared', () => {
    const n = setAge(syncBirth(start, 22), 40, 22);
    expect(syncBirth(n, 22).birth!.age).toBe(40);
    expect(setAge(n, null, 22).birth).toEqual({ at: -22.5 * YEAR, age: 22 });
  });
});

describe('notes, links and timeline', () => {
  const link = (from: string, to: string) => ({ id: `${from}-${to}`, from, to, label: '' });
  let n = saveEntry(start, note('town'), [link('town', ME)]);
  n = saveEntry(n, note('war', { kind: 'event', at: -24 * YEAR }), [link('war', 'town')]);
  n = saveEntry(n, note('elder', { kind: 'person', born: -80 * YEAR }), []);
  n = saveEntry(n, note('rumor', { kind: 'event', at: null }), []);
  n = syncBirth(n, 22);

  it('saving a note keeps links between other notes and drops links to nothing', () => {
    expect(n.links.map((l) => l.id)).toEqual(['town-me', 'war-town']);
    expect(saveEntry(n, note('town'), [link('town', 'gone')]).links).toEqual([]);
  });

  it('deleting a note removes its links', () => {
    expect(deleteEntry(n, 'town').links).toEqual([]);
  });

  it('lists births and dated events oldest first', () => {
    expect(timeline(n, 'Mira').map((i) => i.title)).toEqual(['elder is born', 'war', 'Mira is born']);
    expect(undatedEvents(n).map((e) => e.id)).toEqual(['rumor']);
  });
});

describe('diagram layout', () => {
  it('keeps dragged notes in place and separates the rest', () => {
    const p = layout([{ id: 'a', pos: { x: 5, y: 5 } }, { id: 'b' }, { id: 'c' }], [{ from: 'a', to: 'b' }]);
    expect(p.get('a')).toEqual({ x: 5, y: 5 });
    const b = p.get('b')!;
    const c = p.get('c')!;
    expect(Math.hypot(b.x - c.x, b.y - c.y)).toBeGreaterThan(40);
  });
});

describe('a busy diagram', () => {
  it('leaves room for every name, around pinned notes too', () => {
    const nodes = Array.from({ length: 45 }, (_, i) => ({ id: `n${i}`, pos: i === 3 ? { x: 20, y: 10 } : null }));
    const links = nodes.slice(1).map((n, i) => ({ from: n.id, to: `n${i % 4}` }));
    const at = layout(nodes, links);
    expect(at.get('n3')).toEqual({ x: 20, y: 10 });
    const pts = [...at.values()];
    const overlaps = pts.flatMap((a, i) => pts.slice(i + 1).filter((b) => Math.abs(a.x - b.x) < 100 && Math.abs(a.y - b.y) < 55));
    expect(overlaps).toHaveLength(0);
  });
});
