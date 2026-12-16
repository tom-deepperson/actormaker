/** Fill the notebook from photos of notes or pasted text: pick, check what gets sent, then review before saving. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { type AiSettings, AiTruncatedError, PROVIDER_NAME, apiKey } from '../ai/client';
import { extractNotebook, loadAiSettings } from '../ai/assistant';
import { type Draft, type DraftEntity, type Me, activeLinks, applyDraft, findMatch } from '../ai/notebookExtract';
import { detectNames, parseNames, redactSource, suggestPlayers, uniqueNames } from '../ai/redact';
import { fileMime, loadScan } from '../ai/scanLoader';
import { type EntryKind, type Notebook, type Unit, KIND_ICON, KIND_LABEL, KINDS, ME, UNITS, nowMinutes } from '../data/notebook';
import { AiSettingsDialog } from './AiSettings';
import { PageThumb } from './ScanScreen';
import { Card, WorkingRow } from './common';

/** Kept by the notebook screen, so a stray Back doesn't throw away what was pasted or read. */
export interface ImportState {
  text: string;
  /** The "never include" field as edited; null = not touched, so it follows the text. */
  names: string | null;
  draft: Draft | null;
}
export const emptyImport: ImportState = { text: '', names: null, draft: null };

interface Props {
  notebook: Notebook;
  me: Me;
  state: ImportState;
  onState: (fn: (s: ImportState) => ImportState) => void;
  /** Saves and leaves the screen. */
  onSave: (fn: (n: Notebook) => Notebook) => void;
  toast: (m: string) => void;
}

const MAX_TEXT = 100_000;
const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
const isPage = (f: File) => fileMime(f).startsWith('image/') || fileMime(f) === 'application/pdf';

export function NotebookImport({ notebook, me, state, onState, onSave, toast }: Props) {
  const [files, setFiles] = useState<File[]>([]);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ai, setAi] = useState<AiSettings | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => void loadAiSettings().then(setAi), [showSettings]);
  useEffect(() => () => abort.current?.abort(), []);

  const { text } = state;
  const saved = notebook.privateNames ?? [];
  const found = useMemo(() => {
    const mine = [me.shown, me.secret ?? ''].filter(Boolean);
    const writers = detectNames(text, mine);
    return uniqueNames([...saved, ...writers, ...suggestPlayers(text, writers, mine)]).join(', ');
  }, [text, me.shown, me.secret, saved.join()]);
  const nameField = state.names ?? found;
  const names = parseNames(nameField);
  const sent = useMemo(() => redactSource(text, names), [text, nameField]);

  const add = (list: FileList | null) => {
    if (!list?.length) return;
    const all = [...list];
    setFiles((cur) => [...cur, ...all.filter((f) => isPage(f) && !cur.some((c) => c.name === f.name && c.size === f.size && c.lastModified === f.lastModified))]);
    // Text files go in the box, where names are found and taken out before anything is sent.
    for (const f of all.filter((x) => !isPage(x))) {
      void f.text().then((t) => onState((s) => ({ ...s, text: s.text.trim() ? `${s.text}\n\n${t}` : t })), () => setError(`Couldn't read ${f.name}.`));
    }
  };

  const run = async () => {
    const settings = ai ?? (await loadAiSettings());
    if (!apiKey(settings)) {
      setShowSettings(true);
      return;
    }
    if (sent.length > MAX_TEXT) {
      setError(`That's too much text for one go (${Math.round(sent.length / 1000)}k characters; the limit is ${MAX_TEXT / 1000}k). Split it up.`);
      return;
    }
    const ctl = new AbortController();
    abort.current = ctl;
    setError(null);
    try {
      setStage(files.length ? 'Preparing the pages' : 'Reading');
      const { attachments } = await loadScan(files);
      if (ctl.signal.aborted) return;
      setStage(`Finding people, places and events with ${PROVIDER_NAME[settings.provider]}`);
      // File names can hold a real name too.
      const pages = attachments.map((a, i) => ({ ...a, fileName: `page-${i + 1}.${a.mimeType === 'application/pdf' ? 'pdf' : 'jpg'}` }));
      const draft = await extractNotebook(settings, me, notebook, sent, pages, names, ctl.signal);
      if (!draft.entities.length && !draft.links.length) {
        setError(files.length ? 'No story notes found there. Try a sharper photo, with the whole page in frame.' : 'No story notes found in that text.');
        return;
      }
      onState((s) => ({ ...s, draft }));
      window.scrollTo({ top: 0 });
    } catch (e) {
      if (e instanceof AiTruncatedError) setError('There was too much to write down in one go. Split the text or pages into smaller parts and add them one at a time.');
      else if (!isAbort(e)) setError((e as Error).message || 'Reading failed.');
    } finally {
      if (abort.current === ctl) {
        abort.current = null;
        setStage(null);
      }
    }
  };

  if (state.draft) {
    return (
      <Review
        draft={state.draft}
        notebook={notebook}
        me={me}
        onDraft={(draft) => onState((s) => ({ ...s, draft }))}
        onDiscard={() => onState((s) => ({ ...s, draft: null }))}
        onSave={(draft, anchor) =>
          onSave((n) => ({ ...applyDraft(n, draft, anchor), privateNames: uniqueNames([...names, ...draft.players]) }))
        }
      />
    );
  }

  const busy = stage !== null;
  const ready = files.length > 0 || sent.length > 0;
  return (
    <>
      <Card title="Photo of your notes">
        <p class="small muted" style={{ marginTop: 0 }}>Handwriting, maps and boxes with arrows all work. Flat page, good light.</p>
        <div class="row" style={{ flexWrap: 'nowrap' }}>
          <label class={`btn grow ${busy ? 'disabled' : ''}`}>
            📷 {files.length ? 'Add page' : 'Take photo'}
            <input type="file" accept="image/*" capture="environment" class="hidden" disabled={busy}
              onChange={(e) => { const i = e.target as HTMLInputElement; add(i.files); i.value = ''; }} />
          </label>
          <label class={`btn grow ${busy ? 'disabled' : ''}`}>
            Choose files
            <input type="file" multiple accept="image/*,application/pdf,.pdf,.txt,.md,text/plain" class="hidden" disabled={busy}
              onChange={(e) => { const i = e.target as HTMLInputElement; add(i.files); i.value = ''; }} />
          </label>
        </div>
        {files.length > 0 && (
          <>
            <div class="pages" style={{ marginTop: 10 }}>
              {files.map((f, i) => (
                <PageThumb key={`${f.name}-${f.size}-${f.lastModified}`} file={f} disabled={busy} onRemove={() => setFiles((cur) => cur.filter((_, j) => j !== i))} />
              ))}
            </div>
            <div class="banner warn small" style={{ marginTop: 10 }}>
              Pictures and PDFs are sent as they are: names on the page can't be covered up first. They are left out of your notes afterwards.
            </div>
          </>
        )}
      </Card>

      <Card title="Text">
        <label class="field">
          Paste an email, chat or session notes
          <textarea class="prose" style={{ minHeight: 160 }} value={text} readOnly={busy}
            onInput={(e) => { const v = (e.target as HTMLTextAreaElement).value; onState((s) => ({ ...s, text: v })); }} />
        </label>
        {text.trim() && (
          <details class="log">
            <summary class="small">See exactly what gets sent</summary>
            <div class="pre small sent-text">{sent || 'Nothing left to send.'}</div>
          </details>
        )}
      </Card>

      <Card title="Never include">
        <label class="field">
          Real people, separated by commas
          <textarea class="prose" style={{ minHeight: 62 }} value={nameField} readOnly={busy} placeholder="e.g. your name, the DM, other players"
            onInput={(e) => { const v = (e.target as HTMLTextAreaElement).value; onState((s) => ({ ...s, names: v })); }} />
        </label>
        <div class="tiny muted" style={{ marginTop: 6 }}>
          Found in email headers, greetings, sign-offs and "Character (Player)". Remove any that belong in the story. These names, email
          addresses, phone numbers and links are taken out of the text on this device before it is sent.
        </div>
        {state.names !== null && <button class="small" style={{ marginTop: 8 }} onClick={() => onState((s) => ({ ...s, names: null }))}>Find names again</button>}
      </Card>

      {error && <div class="banner warn small" role="alert">{error}</div>}
      {busy ? (
        <Card>
          <WorkingRow label={stage} hint="this can take a minute or two" onCancel={() => { abort.current?.abort(); abort.current = null; setStage(null); }} />
        </Card>
      ) : (
        <button class="primary wide" style={{ minHeight: 52 }} disabled={!ready} onClick={() => void run()}>Find notes and links</button>
      )}
      <div class="tiny muted">
        {ai && !apiKey(ai) ? 'Needs an AI key. ' : ai ? `Sent to ${PROVIDER_NAME[ai.provider]} with your key. ` : ''}
        Nothing is added until you've checked it. <button class="link" onClick={() => setShowSettings(true)}>AI settings</button>
      </div>
      {showSettings && <AiSettingsDialog onClose={() => setShowSettings(false)} toast={toast} />}
    </>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function Review({ draft, notebook, me, onDraft, onDiscard, onSave }: {
  draft: Draft;
  notebook: Notebook;
  me: Me;
  onDraft: (d: Draft) => void;
  onDiscard: () => void;
  onSave: (d: Draft, anchor: number) => void;
}) {
  const now = nowMinutes(notebook);
  const [anchor, setAnchor] = useState(now);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const dated = draft.entities.some((e) => e.include && (e.when || e.age !== null));
  const entities = draft.entities.filter((e) => e.include && e.name.trim());
  const links = activeLinks(draft);
  const live = new Set(links.map((l) => l.key));
  const patch = (key: string, p: Partial<DraftEntity>) => onDraft({ ...draft, entities: draft.entities.map((e) => (e.key === key ? { ...e, ...p } : e)) });
  const nameOf = (ref: string) =>
    ref === ME ? `${me.shown} (you)` : draft.entities.find((e) => e.key === ref)?.name ?? notebook.entries.find((e) => e.id === ref)?.name ?? '?';
  const off = new Set(draft.entities.filter((e) => !e.include || !e.name.trim()).map((e) => e.key));

  return (
    <>
      <div class="banner small">Untick what you don't want and tap a name to fix it. Nothing is in your notebook yet.</div>
      {dated && now > 0 && (
        <Card title={'"Years ago" counts from'}>
          <div class="seg">
            <button aria-pressed={anchor === now} onClick={() => setAnchor(now)}>Now</button>
            <button aria-pressed={anchor === 0} onClick={() => setAnchor(0)}>Start of the campaign</button>
          </div>
        </Card>
      )}

      {KINDS.filter((k) => draft.entities.some((e) => e.kind === k)).map((k) => (
        <Card key={k} title={`${KIND_ICON[k]} ${KIND_LABEL[k]}`}>
          <ul class="plain">
            {draft.entities.filter((e) => e.kind === k).map((e) => (
              <EntityRow
                key={e.key}
                e={e}
                notebook={notebook}
                open={openKey === e.key}
                onOpen={() => setOpenKey(openKey === e.key ? null : e.key)}
                onPatch={(p) => patch(e.key, p)}
              />
            ))}
          </ul>
        </Card>
      ))}

      {draft.links.length > 0 && (
        <Card title="Links">
          <ul class="plain">
            {draft.links.map((l) => (
              <li key={l.key}>
                <label class="check small">
                  <input
                    type="checkbox"
                    checked={live.has(l.key)}
                    disabled={off.has(l.from) || off.has(l.to)}
                    onChange={(ev) => onDraft({ ...draft, links: draft.links.map((x) => (x.key === l.key ? { ...x, include: (ev.target as HTMLInputElement).checked } : x)) })}
                  />
                  <span class={live.has(l.key) ? '' : 'muted'}><b>{nameOf(l.from)}</b> {l.label || '→'} <b>{nameOf(l.to)}</b></span>
                </label>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {(draft.leftOut.length > 0 || draft.players.length > 0) && (
        <Card>
          <details>
            <summary class="small">Left out on purpose</summary>
            <ul class="small" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
              {draft.leftOut.map((t) => <li key={t}>{t}</li>)}
              {draft.players.length > 0 && <li>Players: {draft.players.join(', ')}. They join your never-include list when you save.</li>}
            </ul>
          </details>
        </Card>
      )}

      <div class="import-bar">
        <button onClick={onDiscard}>Back to the text</button>
        <button class="primary grow" disabled={!entities.length && !links.length} onClick={() => onSave(draft, anchor)}>
          Add {count(entities.length, 'note')}, {count(links.length, 'link')}
        </button>
      </div>
    </>
  );
}

function EntityRow({ e, notebook, open, onOpen, onPatch }: {
  e: DraftEntity;
  notebook: Notebook;
  open: boolean;
  onOpen: () => void;
  onPatch: (p: Partial<DraftEntity>) => void;
}) {
  const match = findMatch(notebook.entries, e);
  const time = e.kind === 'event' ? (e.when ? whenText(e.when) : 'time unknown') : e.kind === 'person' && e.age !== null ? `age ${e.age}` : '';
  const value = (ev: Event) => (ev.target as HTMLInputElement).value;
  const when = e.when ?? { amount: 0, unit: 'years' as Unit, direction: 'ago' as const };
  return (
    <li>
      <div class="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
        <label class="check"><input type="checkbox" aria-label={`Include ${e.name}`} checked={e.include} onChange={(ev) => onPatch({ include: (ev.target as HTMLInputElement).checked })} /></label>
        <div class={`grow ${e.include ? '' : 'muted'}`}>
          <button class="link" aria-expanded={open} onClick={onOpen}>{e.name || 'No name'} {open ? '▾' : '▸'}</button>
          <div>
            {time && <span class="tag">{time}</span>} {match && <span class="tag">adds to “{match.name}”</span>} {e.warning && <span class="tag secret">{e.warning}</span>}
          </div>
          {!open && e.notes && <div class="small pre">{e.notes}</div>}
        </div>
      </div>
      {open && (
        <div class="stack" style={{ padding: '8px 0 8px 30px' }}>
          <label class="field">Name<input value={e.name} onInput={(ev) => onPatch({ name: value(ev) })} /></label>
          <label class="field">
            Type
            <select value={e.kind} onChange={(ev) => onPatch({ kind: value(ev) as EntryKind })}>
              {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </label>
          {e.kind === 'event' && (
            <div class="time-row">
              <input aria-label="How long" inputMode="decimal" placeholder="Unknown" value={e.when ? String(e.when.amount) : ''}
                onChange={(ev) => { const t = value(ev).trim(); const n = Number(t); onPatch({ when: t && Number.isFinite(n) && n >= 0 ? { ...when, amount: n } : null }); }} />
              <select aria-label="Unit" value={when.unit} disabled={!e.when} onChange={(ev) => onPatch({ when: { ...when, unit: value(ev) as Unit } })}>
                {Object.keys(UNITS).map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
              <select aria-label="Past or future" value={when.direction} disabled={!e.when} onChange={(ev) => onPatch({ when: { ...when, direction: value(ev) as 'ago' | 'ahead' } })}>
                <option value="ago">ago</option>
                <option value="ahead">from now</option>
              </select>
            </div>
          )}
          <label class="field">Notes<textarea class="prose" style={{ minHeight: 80 }} value={e.notes} onInput={(ev) => onPatch({ notes: value(ev) })} /></label>
          {e.aliases.length > 0 && <div class="tiny muted">Also called: {e.aliases.join(', ')}</div>}
          {(match || e.separate) && (
            <label class="check small">
              <input type="checkbox" checked={!!e.separate} onChange={(ev) => onPatch({ separate: (ev.target as HTMLInputElement).checked })} />
              Make a separate note instead of adding to the existing one
            </label>
          )}
        </div>
      )}
    </li>
  );
}

function whenText(w: NonNullable<DraftEntity['when']>): string {
  if (w.amount === 0) return 'now';
  const unit = w.amount === 1 ? w.unit.replace(/s$/, '') : w.unit;
  return w.direction === 'ago' ? `${w.amount} ${unit} ago` : `in ${w.amount} ${unit}`;
}
