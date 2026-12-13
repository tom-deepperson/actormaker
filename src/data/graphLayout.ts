/**
 * A small force-directed layout for the notebook diagram: nodes push apart, links pull together.
 * Deterministic (no randomness), so the picture is the same each time it is opened.
 */
export interface Point { x: number; y: number }

export interface LayoutNode { id: string; pos?: Point | null }

const LINK_LENGTH = 110;
const REPULSION = 9000;

/** Positions for every node. Nodes with `pos` stay where they are; the rest settle around them. */
export function layout(nodes: LayoutNode[], links: { from: string; to: string }[], steps = 300): Map<string, Point> {
  const at = new Map<string, Point>();
  // Start on a spiral so no two nodes begin on the same spot; the first node starts in the middle.
  nodes.forEach((n, i) => {
    const angle = i * 2.399963;
    const r = 45 * Math.sqrt(i);
    at.set(n.id, n.pos ? { ...n.pos } : { x: r * Math.cos(angle), y: r * Math.sin(angle) });
  });
  const free = nodes.filter((n) => !n.pos);
  const edges = links.filter((l) => at.has(l.from) && at.has(l.to));
  if (!free.length) return at;

  for (let step = 0; step < steps; step++) {
    const force = new Map<string, Point>(nodes.map((n) => [n.id, { x: 0, y: 0 }]));
    const push = (id: string, x: number, y: number) => {
      const f = force.get(id)!;
      f.x += x;
      f.y += y;
    };
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = at.get(nodes[i].id)!;
        const b = at.get(nodes[j].id)!;
        const dx = a.x - b.x || 0.01;
        const dy = a.y - b.y;
        const d2 = Math.max(100, dx * dx + dy * dy);
        const d = Math.sqrt(d2);
        const s = REPULSION / d2;
        push(nodes[i].id, (dx / d) * s, (dy / d) * s);
        push(nodes[j].id, (-dx / d) * s, (-dy / d) * s);
      }
    }
    for (const l of edges) {
      const a = at.get(l.from)!;
      const b = at.get(l.to)!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const s = (d - LINK_LENGTH) * 0.05;
      push(l.from, (dx / d) * s, (dy / d) * s);
      push(l.to, (-dx / d) * s, (-dy / d) * s);
    }
    const cool = 1 - step / steps;
    for (const n of free) {
      const p = at.get(n.id)!;
      const f = force.get(n.id)!;
      // A weak pull to the middle keeps unlinked notes from drifting off.
      const x = f.x - p.x * 0.01;
      const y = f.y - p.y * 0.01;
      const len = Math.sqrt(x * x + y * y);
      const max = 20 * cool + 0.5;
      const k = len > max ? max / len : 1;
      p.x += x * k;
      p.y += y * k;
    }
  }
  return at;
}
