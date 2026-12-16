/** Adventure notebook for one character: Notes, Diagram and Timeline. */
import { useEffect, useState } from 'preact/hooks';
import { loadCharacter, loadNotebook, updateNotebook } from '../data/db';
import { type CharacterSheet, displayName } from '../data/model';
import {
  type Entry, type EntryKind, type Link, type Notebook, type Unit, DAY, HOUR, KIND_ICON, KIND_LABEL, KINDS, ME, UNITS,
  ageAt, bornFor, dayNumber, deleteEntry, formatSpan, formatWhen, linksOf, newId, nowMinutes, passTime, removeStep, saveEntry,
  setAge, setPositions, sheetAge, splitSpan, syncBirth, timeFrom, timeline, undatedEvents,
} from '../data/notebook';
import { sheetTitle } from '../data/viewContext';
import type { SheetSettings } from './SheetScreen';
import { NotebookGraph } from './NotebookGraph';
import { type ImportState, NotebookImport, emptyImport } from './NotebookImport';
import { Card, Dialog, TextField } from './common';

type Tab = 'notes' | 'graph' | 'timeline';
/** The note being edited; `fresh` is one not saved yet. */
type Editing = { entry: Entry; fresh: boolean } | null;
type Change = (fn: (n: Notebook) => Notebook) => void;

const TAB_KEY = 'actormaker.notebookTab';

interface Props {
  slug: string;
  /** Showing "fill from a photo or text" instead of the tabs. */
  adding: boolean;
  settings: SheetSettings;
  onBack: () => void;
  onAdd: () => void;
  toast: (m: string) => void;
}

export function NotebookScreen({ slug, adding, settings, onBack, onAdd, toast }: Props) {
  const [sheet, setSheet] = useState<CharacterSheet | null>(null);
  const [notebook, setNotebook] = useState<Notebook | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(() => (sessionStorage.getItem(TAB_KEY) as Tab | null) ?? 'notes');
  const [editing, setEditing] = useState<Editing>(null);
  const [importing, setImporting] = useState<ImportState>(emptyImport);
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  useEffect(() => {
    void (async () => {
      const row = await loadCharacter(slug);
      if (!row) return setError('Character not found on this device.');
      const stored = await loadNotebook(slug);
      const age = sheetAge(row.sheet);
      // Only write when the birth needs pinning, so just looking doesn't create a notebook.
      const next = syncBirth(stored, age) === stored ? stored : await updateNotebook(slug, (n) => syncBirth(n, age));
      setSheet(row.sheet);
      setNotebook(next);
    })().catch(fail);
  }, [slug]);

  const change: Change = (fn) => void updateNotebook(slug, fn).then(setNotebook, fail);
  const pick = (t: Tab) => {
    setTab(t);
    sessionStorage.setItem(TAB_KEY, t);
  };
  const myName = sheet ? sheetTitle(sheet, settings.ctx) : '';
  const add = (kind: EntryKind) => setEditing({ entry: { id: newId(), kind, name: '', notes: '', createdAt: Date.now() }, fresh: true });
  const open = (id: string) => {
    const entry = notebook?.entries.find((e) => e.id === id);
    if (entry) setEditing({ entry, fresh: false });
  };

  if (adding) {
    const alias = sheet?.identity?.cultAlias?.trim();
    const name = sheet ? displayName(sheet) : '';
    return (
      <>
        <header class="topbar">
          <div class="topbar-row">
            <button class="icon ghost" aria-label="Back to the notebook" onClick={onBack}>←</button>
            <h1>{importing.draft ? 'Check what was found' : 'Add from photo or text'}</h1>
          </div>
        </header>
        <main>
          {error && <div class="banner warn">{error}</div>}
          {notebook && sheet && (
            <NotebookImport
              notebook={notebook}
              me={{ shown: alias || name, secret: alias && alias !== name ? name : null }}
              state={importing}
              onState={setImporting}
              onSave={(fn) => {
                updateNotebook(slug, fn).then((next) => {
                  setNotebook(next);
                  setImporting(emptyImport);
                  toast('Added to your notebook.');
                  onBack();
                }, fail);
              }}
              toast={toast}
            />
          )}
        </main>
      </>
    );
  }

  return (
    <>
      <header class="topbar">
        <div class="topbar-row">
          <button class="icon ghost" aria-label="Back to the sheet" onClick={onBack}>←</button>
          <h1>Notebook{myName && ` · ${myName}`}</h1>
          {notebook && <span class="tag">Day {dayNumber(nowMinutes(notebook))}</span>}
        </div>
        <div class="tabs" role="tablist">
          {([['notes', 'Notes'], ['graph', 'Diagram'], ['timeline', 'Timeline']] as [Tab, string][]).map(([t, label]) => (
            <button key={t} aria-pressed={tab === t} onClick={() => pick(t)}>{label}</button>
          ))}
        </div>
      </header>
      <main>
        {error && <div class="banner warn">{error}</div>}
        {notebook && sheet && (
          <button class="wide" onClick={onAdd}>{importing.draft ? '✨ Finish checking what was found' : '✨ Add from a photo or text'}</button>
        )}
        {notebook && sheet && tab === 'notes' && <NotesTab notebook={notebook} onAdd={add} onOpen={open} />}
        {notebook && sheet && tab === 'graph' && (
          <>
            {notebook.entries.length === 0 && <div class="banner small">Add notes, then link them to each other or to yourself, and they appear here.</div>}
            <NotebookGraph notebook={notebook} myName={myName} onOpen={open} onPositions={(p) => change((n) => setPositions(n, p))} />
            <button class="primary" onClick={() => add('person')}>+ Add note</button>
            <div class="tiny muted">Tap a note to open it and its links. Drag to arrange; drag the background to move around.</div>
          </>
        )}
        {notebook && sheet && tab === 'timeline' && (
          <TimelineTab
            notebook={notebook}
            fromSheet={sheetAge(sheet)}
            myName={myName}
            onAdd={() => add('event')}
            onOpen={open}
            change={change}
          />
        )}
      </main>
      {editing && notebook && (
        <EntryDialog
          key={editing.entry.id}
          notebook={notebook}
          myName={myName}
          editing={editing}
          onClose={() => setEditing(null)}
          onSave={(entry, links) => {
            change((n) => saveEntry(n, entry, links));
            setEditing(null);
          }}
          onDelete={() => {
            change((n) => deleteEntry(n, editing.entry.id));
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

/** A second line under a note's name: kind, and when or how old. */
function subtitle(e: Entry, now: number): string {
  const extra =
    e.kind === 'event' ? (e.at != null ? formatWhen(e.at, now) : 'time unknown') : e.kind === 'person' && e.born != null ? `age ${ageAt(e.born, now)}` : '';
  return [KIND_LABEL[e.kind], extra].filter(Boolean).join(' · ');
}

function NotesTab({ notebook, onAdd, onOpen }: { notebook: Notebook; onAdd: (k: EntryKind) => void; onOpen: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<EntryKind | null>(null);
  const now = nowMinutes(notebook);
  const q = query.trim().toLowerCase();
  const shown = notebook.entries
    .filter((e) => (!kind || e.kind === kind) && (!q || `${e.name}\n${e.notes}`.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <Card title="Add a note">
        <div class="kind-grid">
          {KINDS.map((k) => (
            <button key={k} onClick={() => onAdd(k)}>{KIND_ICON[k]} {KIND_LABEL[k]}</button>
          ))}
        </div>
      </Card>
      {notebook.entries.length > 0 && (
        <>
          <input type="search" aria-label="Search notes" placeholder="Search notes" value={query} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
          <div class="chips board-chips">
            <button aria-pressed={kind === null} onClick={() => setKind(null)}>All ({notebook.entries.length})</button>
            {KINDS.filter((k) => notebook.entries.some((e) => e.kind === k)).map((k) => (
              <button key={k} aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>{KIND_LABEL[k]}</button>
            ))}
          </div>
          <div class="stack">
            {shown.map((e) => (
              <button class="list-item" key={e.id} onClick={() => onOpen(e.id)}>
                <span class={`badge kind-${e.kind}`}>{KIND_ICON[e.kind]}</span>
                <div class="grow">
                  <div class="title">{e.name}</div>
                  <div class="small muted">{subtitle(e, now)}</div>
                  {e.notes && <div class="small ellipsis">{e.notes}</div>}
                </div>
                <span class="muted">›</span>
              </button>
            ))}
            {!shown.length && <div class="small muted">Nothing matches.</div>}
          </div>
        </>
      )}
    </>
  );
}

const num = (s: string): number | null => {
  const n = s.trim() === '' ? NaN : Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

function UnitSelect({ value, onChange }: { value: Unit; onChange: (u: Unit) => void }) {
  return (
    <select aria-label="Unit" value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value as Unit)}>
      {(Object.keys(UNITS) as Unit[]).map((u) => (
        <option key={u} value={u}>{u}</option>
      ))}
    </select>
  );
}

function EntryDialog({ notebook, myName, editing, onClose, onSave, onDelete }: {
  notebook: Notebook;
  myName: string;
  editing: NonNullable<Editing>;
  onClose: () => void;
  onSave: (e: Entry, links: Link[]) => void;
  onDelete: () => void;
}) {
  const { entry, fresh } = editing;
  const now = nowMinutes(notebook);
  const initial = entry.at != null ? splitSpan(now - entry.at) : { amount: null, unit: 'years' as Unit };
  const [kind, setKind] = useState(entry.kind);
  const [name, setName] = useState(entry.name);
  const [notes, setNotes] = useState(entry.notes);
  const [amount, setAmount] = useState(initial.amount === null ? '' : String(initial.amount));
  const [unit, setUnit] = useState<Unit>(initial.unit);
  const [direction, setDirection] = useState<'ago' | 'ahead'>(entry.at != null && entry.at > now ? 'ahead' : 'ago');
  const [timeTouched, setTimeTouched] = useState(false);
  const [age, setAgeText] = useState(entry.born != null ? String(ageAt(entry.born, now)) : '');
  const [ageTouched, setAgeTouched] = useState(false);
  const [links, setLinks] = useState<Link[]>(() => linksOf(notebook, entry.id));
  const [target, setTarget] = useState('');
  const [label, setLabel] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const nameOf = (id: string) => (id === ME ? `${myName} (you)` : notebook.entries.find((e) => e.id === id)?.name ?? '?');
  const others = notebook.entries.filter((e) => e.id !== entry.id).sort((a, b) => a.name.localeCompare(b.name));
  const newLink = (): Link | null => (target ? { id: newId(), from: entry.id, to: target, label: label.trim() } : null);
  const addLink = () => {
    const l = newLink();
    if (!l) return;
    setLinks([...links, l]);
    setTarget('');
    setLabel('');
  };
  const time = (setter: () => void) => {
    setter();
    setTimeTouched(true);
  };

  const save = () => {
    const n = num(amount);
    // Untouched fields keep the stored time exactly: what was shown is rounded.
    const at = !timeTouched ? entry.at ?? null : n === null ? null : timeFrom(now, n, unit, direction);
    const a = num(age);
    const born = !ageTouched ? entry.born ?? null : a === null ? null : bornFor(a, now);
    // A link picked but not yet added still counts.
    const pending = newLink();
    onSave(
      { ...entry, kind, name: name.trim(), notes: notes.trim(), at: kind === 'event' ? at : null, born: kind === 'person' ? born : null },
      pending ? [...links, pending] : links,
    );
  };

  return (
    <Dialog
      title={fresh ? `New ${KIND_LABEL[kind].toLowerCase()}` : KIND_LABEL[kind]}
      onClose={onClose}
      actions={
        <>
          <button onClick={onClose}>Cancel</button>
          <button class="primary" disabled={!name.trim()} onClick={save}>Save</button>
        </>
      }
    >
      <div class="seg">
        {KINDS.map((k) => (
          <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>
        ))}
      </div>
      <TextField label={kind === 'event' ? 'What happened' : 'Name'} value={name} onInput={setName} />

      {kind === 'event' && (
        <div class="stack" style={{ gap: 4 }}>
          <div class="small muted">How long ago did it happen?</div>
          <div class="time-row">
            <input aria-label="How long" inputMode="decimal" placeholder="e.g. 24" value={amount} onInput={(e) => time(() => setAmount((e.target as HTMLInputElement).value))} />
            <UnitSelect value={unit} onChange={(u) => time(() => setUnit(u))} />
            <select aria-label="Past or future" value={direction} onChange={(e) => time(() => setDirection((e.target as HTMLSelectElement).value as 'ago' | 'ahead'))}>
              <option value="ago">ago</option>
              <option value="ahead">from now</option>
            </select>
          </div>
          <div class="row">
            <button class="small" onClick={() => time(() => { setAmount('0'); setDirection('ago'); })}>Just now</button>
            <span class="tiny muted">Leave empty if the DM didn't say.</span>
          </div>
        </div>
      )}
      {kind === 'person' && (
        <label class="field">
          Age now, in years (optional; adds their birth to the timeline)
          <input
            inputMode="numeric"
            value={age}
            onInput={(e) => {
              setAgeText((e.target as HTMLInputElement).value);
              setAgeTouched(true);
            }}
          />
        </label>
      )}

      <label class="field">
        Notes
        <textarea class="prose" value={notes} onInput={(e) => setNotes((e.target as HTMLTextAreaElement).value)} />
      </label>

      <div class="small muted">Links</div>
      {links.length > 0 && (
        <ul class="plain">
          {links.map((l) => (
            <li key={l.id} class="row between">
              <span class="grow small">
                {l.from === entry.id ? '→ ' : '← '}
                <b>{nameOf(l.from === entry.id ? l.to : l.from)}</b>
                {l.label && <span class="muted"> · {l.label}</span>}
              </span>
              <button class="small ghost" aria-label={`Remove link to ${nameOf(l.from === entry.id ? l.to : l.from)}`} onClick={() => setLinks(links.filter((x) => x.id !== l.id))}>✕</button>
            </li>
          ))}
        </ul>
      )}
      <select aria-label="Link to" value={target} onChange={(e) => setTarget((e.target as HTMLSelectElement).value)}>
        <option value="">Link to…</option>
        <option value={ME}>{myName} (you)</option>
        {others.map((e) => (
          <option key={e.id} value={e.id}>{e.name} ({KIND_LABEL[e.kind].toLowerCase()})</option>
        ))}
      </select>
      {target && (
        <div class="row" style={{ flexWrap: 'nowrap' }}>
          <input aria-label="How they are connected" placeholder="How? e.g. lives in, owes money to" value={label} onInput={(e) => setLabel((e.target as HTMLInputElement).value)} />
          <button onClick={addLink}>Add</button>
        </div>
      )}
      {target && <div class="tiny muted">Reads as: {name.trim() || 'this note'} <b>{label.trim() || '→'}</b> {nameOf(target)}</div>}

      {!fresh &&
        (!confirmDelete ? (
          <button class="danger wide" onClick={() => setConfirmDelete(true)}>Delete note…</button>
        ) : (
          <div class="banner warn stack">
            <div class="small">Delete this note and its links? This can't be undone.</div>
            <div class="row">
              <button class="danger fill small" onClick={onDelete}>Delete</button>
              <button class="small" onClick={() => setConfirmDelete(false)}>Keep it</button>
            </div>
          </div>
        ))}
    </Dialog>
  );
}

function TimelineTab({ notebook, fromSheet, myName, onAdd, onOpen, change }: {
  notebook: Notebook;
  fromSheet: number | null;
  myName: string;
  onAdd: () => void;
  onOpen: (id: string) => void;
  change: Change;
}) {
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<Unit>('days');
  const [ageDialog, setAgeDialog] = useState(false);
  const now = nowMinutes(notebook);
  const items = timeline(notebook, myName);
  const past = items.filter((i) => i.at <= now);
  const future = items.filter((i) => i.at > now);
  const undated = undatedEvents(notebook);
  const birth = notebook.birth;
  const n = num(amount);
  const pass = (minutes: number) => change((nb) => passTime(nb, minutes, 'Time passed'));

  const row = (i: (typeof items)[number]) => {
    const myAge = birth && i.key !== ME && i.at >= birth.at ? ageAt(birth.at, i.at) : null;
    const meta = [formatWhen(i.at, now), i.at >= 0 ? `Day ${dayNumber(i.at)}` : null, myAge !== null ? `${i.at > now ? "you'll be" : 'you were'} ${myAge}` : birth && i.at < birth.at ? 'before you were born' : null];
    const body = (
      <>
        <div class="tiny muted">{meta.filter(Boolean).join(' · ')}</div>
        <div class="strong">{i.icon} {i.title}</div>
        {i.detail && <div class="small tl-detail">{i.detail}</div>}
      </>
    );
    return (
      <li key={i.key}>
        {i.entryId ? <button class="tl-item" onClick={() => onOpen(i.entryId!)}>{body}</button> : <div class="tl-item">{body}</div>}
      </li>
    );
  };

  return (
    <>
      <Card title={`Day ${dayNumber(now)}`} right={<button class="small ghost" onClick={() => setAgeDialog(true)}>{birth ? `Age ${ageAt(birth.at, now)}` : 'Set age…'}</button>}>
        <div class="small muted">Rests move this on by themselves. Add time when the DM says it passes.</div>
        <div class="row" style={{ marginTop: 8 }}>
          <button class="small" onClick={() => pass(HOUR)}>+1 hour</button>
          <button class="small" onClick={() => pass(8 * HOUR)}>+8 hours</button>
          <button class="small" onClick={() => pass(DAY)}>+1 day</button>
        </div>
        <div class="time-row" style={{ marginTop: 8 }}>
          <input aria-label="Time passed" inputMode="decimal" placeholder="Amount" value={amount} onInput={(e) => setAmount((e.target as HTMLInputElement).value)} />
          <UnitSelect value={unit} onChange={setUnit} />
          <button
            disabled={!n}
            onClick={() => {
              pass(n! * UNITS[unit]);
              setAmount('');
            }}
          >
            Pass time
          </button>
        </div>
        <label class="check small" style={{ marginTop: 10 }}>
          <input type="checkbox" checked={notebook.longRestMinutes === DAY} onChange={(e) => change((nb) => ({ ...nb, longRestMinutes: (e.target as HTMLInputElement).checked ? DAY : 8 * HOUR }))} />
          A long rest counts as a full day (off: 8 hours)
        </label>
        {notebook.log.length > 0 && (
          <details class="log">
            <summary class="small">Time log ({notebook.log.length})</summary>
            <ul class="plain">
              {[...notebook.log].reverse().map((s) => (
                <li key={s.id} class="row between">
                  <span class="small grow">
                    {s.label} · {formatSpan(s.minutes)}
                    <span class="muted"> · {new Date(s.recordedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                  </span>
                  <button class="small ghost" aria-label={`Remove ${s.label} from the clock`} onClick={() => change((nb) => removeStep(nb, s.id))}>Remove</button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <button class="primary" onClick={onAdd}>+ Add event</button>

      {items.length === 0 && <div class="small muted">No dated events yet.</div>}
      <ol class="timeline">
        {past.map(row)}
        <li class="tl-now">Now · Day {dayNumber(now)}</li>
        {future.map(row)}
      </ol>

      {undated.length > 0 && (
        <Card title="Time unknown">
          <ul class="plain">
            {undated.map((e) => (
              <li key={e.id}><button class="link" onClick={() => onOpen(e.id)}>{e.name}</button></li>
            ))}
          </ul>
        </Card>
      )}

      {ageDialog && <AgeDialog notebook={notebook} fromSheet={fromSheet} onClose={() => setAgeDialog(false)} change={change} />}
    </>
  );
}

function AgeDialog({ notebook, fromSheet, onClose, change }: { notebook: Notebook; fromSheet: number | null; onClose: () => void; change: Change }) {
  const [text, setText] = useState(notebook.birth ? String(ageAt(notebook.birth.at, nowMinutes(notebook))) : '');
  const n = num(text);
  const apply = (age: number | null) => {
    change((nb) => setAge(nb, age, fromSheet));
    onClose();
  };
  return (
    <Dialog
      title="Your age"
      onClose={onClose}
      actions={
        <>
          <button onClick={onClose}>Cancel</button>
          <button class="primary" disabled={!n} onClick={() => apply(Math.floor(n!))}>Save</button>
        </>
      }
    >
      <label class="field">
        Age today, in years
        <input inputMode="numeric" value={text} onInput={(e) => setText((e.target as HTMLInputElement).value)} />
      </label>
      <div class="tiny muted">
        {fromSheet === null ? 'Your sheet has no age.' : `Your sheet says ${fromSheet}, taken as your age when the campaign started.`} Your birth on the timeline follows this.
      </div>
      {notebook.ageOverride != null && fromSheet !== null && <button class="small" onClick={() => apply(null)}>Use the sheet's age</button>}
    </Dialog>
  );
}
