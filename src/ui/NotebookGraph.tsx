/** The notebook as a network diagram: drag notes to arrange them, drag the background to pan, pinch or scroll to zoom. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { layout, type Point } from '../data/graphLayout';
import { type EntryKind, type Notebook, KIND_ICON, ME } from '../data/notebook';

interface Props {
  notebook: Notebook;
  myName: string;
  onOpen: (entryId: string) => void;
  onPositions: (pos: Record<string, Point | null>) => void;
}

interface View { x: number; y: number; k: number }

const clampZoom = (k: number) => Math.min(3, Math.max(0.3, k));
const short = (s: string) => (s.length > 18 ? `${s.slice(0, 17)}…` : s);

export function NotebookGraph({ notebook, myName, onOpen, onPositions }: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [dragged, setDragged] = useState<{ id: string; at: Point } | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<{ node: string | null; start: Point; moved: boolean; offset: Point }>({ node: null, start: { x: 0, y: 0 }, moved: false, offset: { x: 0, y: 0 } });

  const nodes: { id: string; name: string; kind: EntryKind | 'me'; pos?: Point | null }[] = [
    { id: ME, name: myName, kind: ME },
    ...notebook.entries,
  ];
  const shape = nodes.map((n) => `${n.id}:${n.pos?.x ?? ''},${n.pos?.y ?? ''}`).join('|') + notebook.links.map((l) => `${l.from}>${l.to}`).join('|');
  // Recomputed only when notes, links or pinned positions change.
  const positions = useMemo(() => layout(nodes, notebook.links), [shape]);
  const posOf = (id: string): Point => (dragged?.id === id ? dragged.at : positions.get(id)!);

  const fit = () => {
    const box = svg.current?.getBoundingClientRect();
    if (!box || !box.width) return;
    const pts = [...positions.values()];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const [minX, maxX, minY, maxY] = [Math.min(...xs) - 60, Math.max(...xs) + 60, Math.min(...ys) - 40, Math.max(...ys) + 50];
    const k = clampZoom(Math.min(1.4, box.width / (maxX - minX), box.height / (maxY - minY)));
    setView({ k, x: box.width / 2 - ((minX + maxX) / 2) * k, y: box.height / 2 - ((minY + maxY) / 2) * k });
  };
  useLayoutEffect(fit, [notebook.entries.length]);

  const local = (e: { clientX: number; clientY: number }): Point => {
    const box = svg.current!.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  /** Zoom by `factor`, keeping the screen point `c` still. */
  const zoom = (factor: number, c?: Point) => {
    const box = svg.current!.getBoundingClientRect();
    const at = c ?? { x: box.width / 2, y: box.height / 2 };
    setView((v) => {
      const k = clampZoom(v.k * factor);
      return { k, x: at.x - ((at.x - v.x) / v.k) * k, y: at.y - ((at.y - v.y) / v.k) * k };
    });
  };

  useEffect(() => {
    const el = svg.current!;
    // Added by hand: the listener must not be passive, or the page scrolls while zooming.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, local(e));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const down = (e: PointerEvent) => {
    const p = local(e);
    svg.current!.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size > 1) {
      gesture.current = { ...gesture.current, node: null, moved: true };
      setDragged(null);
      return;
    }
    const node = (e.target as Element).closest('[data-node]')?.getAttribute('data-node') ?? null;
    const world = { x: (p.x - view.x) / view.k, y: (p.y - view.y) / view.k };
    const at = node ? positions.get(node)! : world;
    gesture.current = { node, start: p, moved: false, offset: { x: at.x - world.x, y: at.y - world.y } };
  };

  const move = (e: PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (pointers.current.size > 1) {
      const other = [...pointers.current].find(([id]) => id !== e.pointerId)![1];
      const was = Math.hypot(prev.x - other.x, prev.y - other.y);
      const is = Math.hypot(p.x - other.x, p.y - other.y);
      if (was > 0) zoom(is / was, { x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 });
      return;
    }
    if (!g.moved && Math.hypot(p.x - g.start.x, p.y - g.start.y) < 6) return;
    g.moved = true;
    if (g.node && g.node !== ME) {
      setDragged({ id: g.node, at: { x: (p.x - view.x) / view.k + g.offset.x, y: (p.y - view.y) / view.k + g.offset.y } });
    } else {
      setView((v) => ({ ...v, x: v.x + p.x - prev.x, y: v.y + p.y - prev.y }));
    }
  };

  const up = (e: PointerEvent) => {
    if (!pointers.current.delete(e.pointerId) || pointers.current.size) return;
    const g = gesture.current;
    if (dragged) {
      // Pin every note where it is now, so moving one doesn't reshuffle the others.
      const all: Record<string, Point> = {};
      for (const n of notebook.entries) all[n.id] = posOf(n.id);
      onPositions(all);
      setDragged(null);
    } else if (!g.moved && g.node && g.node !== ME && e.type === 'pointerup') {
      onOpen(g.node);
    }
  };

  const pinned = notebook.entries.some((e) => e.pos);
  // Too small to read when zoomed out, and they hide the lines.
  const showLabels = view.k >= 0.65;

  return (
    <div class="graph">
      <svg ref={svg} role="img" aria-label="Network diagram of your notes" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto">
            <path class="arrow" d="M0 0L10 5L0 10z" />
          </marker>
        </defs>
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {notebook.links.map((l) => {
            if (!positions.has(l.from) || !positions.has(l.to)) return null;
            const a = posOf(l.from);
            const b = posOf(l.to);
            // Stop at the target's circle so the arrowhead shows.
            const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
            const stop = Math.max(0, 1 - (l.to === ME ? 24 : 20) / d);
            return (
              <g key={l.id}>
                <line class="edge" x1={a.x} y1={a.y} x2={a.x + (b.x - a.x) * stop} y2={a.y + (b.y - a.y) * stop} marker-end="url(#arrow)" />
                {l.label && showLabels && <text class="edge-label" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 3}>{short(l.label)}</text>}
              </g>
            );
          })}
          {nodes.map((n) => {
            const p = posOf(n.id);
            return (
              <g key={n.id} class={`node kind-${n.kind}`} data-node={n.id} transform={`translate(${p.x} ${p.y})`}>
                <circle r={n.kind === ME ? 22 : 18} />
                <text class="node-icon" dy="0.35em">{KIND_ICON[n.kind]}</text>
                <text class="node-label" y={n.kind === ME ? 37 : 33}>{short(n.name)}</text>
              </g>
            );
          })}
        </g>
      </svg>
      {!showLabels && notebook.links.some((l) => l.label) && <div class="graph-hint tiny muted">Zoom in to read the links</div>}
      <div class="graph-tools">
        <button class="icon" aria-label="Zoom in" onClick={() => zoom(1.3)}>+</button>
        <button class="icon" aria-label="Zoom out" onClick={() => zoom(1 / 1.3)}>−</button>
        <button class="small" onClick={fit}>Fit</button>
        {pinned && (
          <button class="small" onClick={() => onPositions(Object.fromEntries(notebook.entries.map((e) => [e.id, null])))}>Tidy up</button>
        )}
      </div>
    </div>
  );
}
