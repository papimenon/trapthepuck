import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import Graph from 'graphology';
import Sigma from 'sigma';
import { NodeCircleProgram } from 'sigma/rendering';
import { NodeSquareProgram } from '@sigma/node-square';
import type { ChangeSet } from '../domain/changes';
import type { View } from '../domain/view';

export interface CompareState { a: string; b: string; shared: Set<string>; onlyA: Set<string>; onlyB: Set<string> }
export type HoverInfo = { kind: 'node' | 'edge'; id: string; x: number; y: number };

export interface NetworkProps {
  view: View;
  domainKey: string;
  selectedId: string | null;
  compare: CompareState | null;
  changes: ChangeSet | null;
  /** node id → performance.now() timestamp at which it started fading in */
  appearAt: Map<string, number>;
  onSelect: (id: string | null) => void;
  renderTooltip: (h: HoverInfo) => ReactNode;
  exportRef: MutableRefObject<(() => Promise<string | null>) | null>;
}

const FADE_MS = 1500;
const DIM = 'rgba(100,116,139,0.14)';
const COMPARE_COLORS = { shared: '#fbbf24', a: '#2dd4bf', b: '#c084fc' };

function rgba(hex: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1]!, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

export function NetworkView(props: NetworkProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const sigmaRef = useRef<Sigma | null>(null);
  const graphRef = useRef<Graph>(new Graph({ multi: false, type: 'undirected' }));
  const propsRef = useRef(props);
  propsRef.current = props;
  const [hover, setHover] = useState<HoverInfo | null>(null);

  // --- create sigma once ---
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const graph = graphRef.current;
    const sigma = new Sigma(graph, container, {
      renderEdgeLabels: false,
      enableEdgeEvents: true,
      defaultNodeType: 'circle',
      defaultEdgeType: 'line',
      nodeProgramClasses: { circle: NodeCircleProgram, square: NodeSquareProgram },
      labelColor: { color: '#d6e0f0' },
      labelFont: 'Inter, system-ui, sans-serif',
      labelSize: 12,
      labelWeight: '600',
      labelRenderedSizeThreshold: 12,
      labelDensity: 1,
      labelGridCellSize: 90,
      zIndex: true,
      minCameraRatio: 0.15,
      maxCameraRatio: 6,
      defaultDrawNodeHover: () => { /* custom tooltip + overlay ring replace sigma's hover box */ },
      nodeReducer: (id, data) => reduceNode(id, data as NodeData, propsRef.current),
      edgeReducer: (id, data) => reduceEdge(id, data, propsRef.current, graph),
    });
    sigmaRef.current = sigma;

    const localPos = (e: { event: { x: number; y: number } }) => ({ x: e.event.x, y: e.event.y });
    sigma.on('clickNode', ({ node }) => propsRef.current.onSelect(node));
    sigma.on('clickStage', () => propsRef.current.onSelect(null));
    sigma.on('enterNode', (e) => setHover({ kind: 'node', id: e.node, ...localPos(e) }));
    sigma.on('leaveNode', () => setHover(null));
    sigma.on('enterEdge', (e) => setHover({ kind: 'edge', id: e.edge, ...localPos(e) }));
    sigma.on('leaveEdge', () => setHover(null));
    sigma.getMouseCaptor().on('mousemovebody', (e: { x: number; y: number }) => {
      setHover((h) => (h ? { ...h, x: e.x, y: e.y } : h));
    });
    sigma.on('afterRender', () => drawOverlay(sigma, overlayRef.current, propsRef.current));

    const ro = new ResizeObserver(() => { sigma.resize(); sigma.refresh(); });
    ro.observe(container);

    props.exportRef.current = () =>
      new Promise((resolve) => {
        sigma.once('afterRender', () => {
          try {
            const { width, height } = sigma.getDimensions();
            const out = document.createElement('canvas');
            const dpr = window.devicePixelRatio || 1;
            out.width = width * dpr;
            out.height = height * dpr;
            const ctx = out.getContext('2d');
            if (!ctx) return resolve(null);
            ctx.fillStyle = '#070b14';
            ctx.fillRect(0, 0, out.width, out.height);
            const layers = sigma.getCanvases();
            for (const k of ['edges', 'nodes', 'labels']) {
              const c = layers[k];
              if (c) ctx.drawImage(c, 0, 0, out.width, out.height);
            }
            if (overlayRef.current) ctx.drawImage(overlayRef.current, 0, 0, out.width, out.height);
            ctx.scale(dpr, dpr);
            ctx.fillStyle = 'rgba(214,224,240,0.85)';
            ctx.font = '600 12px system-ui, sans-serif';
            ctx.fillText('Follow the Money — Trace the capital. Find the future.', 14, height - 26);
            ctx.fillStyle = 'rgba(251,191,36,0.9)';
            ctx.fillText('Illustrative sample data — not real-world facts', 14, height - 10);
            resolve(out.toDataURL('image/png'));
          } catch {
            resolve(null);
          }
        });
        sigma.refresh();
      });

    return () => {
      ro.disconnect();
      sigma.kill();
      sigmaRef.current = null;
      props.exportRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- sync the graph with the view (instant redraw; no layout re-run) ---
  const { view } = props;
  useEffect(() => {
    const graph = graphRef.current;
    graph.clear();
    for (const n of view.nodes) {
      graph.addNode(n.id, {
        x: n.x, y: n.y, size: n.size, color: n.color, label: n.label, type: n.kind === 'startup' ? 'square' : 'circle',
        kind: n.kind, unknown: n.unknown, value: n.value,
      });
    }
    for (const e of view.edges) {
      if (!graph.hasNode(e.investorId) || !graph.hasNode(e.startupId)) continue;
      graph.addEdgeWithKey(e.id, e.investorId, e.startupId, {
        size: e.size, role: e.role, alpha: e.alpha, disputed: e.disputed, color: '#94a3b8',
      });
    }
    // Label the largest nodes by default.
    const top = [...view.nodes].sort((a, b) => b.size - a.size).slice(0, 7);
    for (const n of top) graph.setNodeAttribute(n.id, 'topLabel', true);
    sigmaRef.current?.refresh();
  }, [view]);

  // refit the camera when switching domain
  useEffect(() => {
    sigmaRef.current?.getCamera().animatedReset({ duration: 300 });
  }, [props.domainKey]);

  // --- cheap re-style on selection / compare / changes ---
  useEffect(() => {
    sigmaRef.current?.refresh({ skipIndexation: true });
  }, [props.selectedId, props.compare, props.changes]);

  // --- fade-in animation for newly promoted entities ---
  useEffect(() => {
    if (props.appearAt.size === 0) return;
    let raf = 0;
    const tick = () => {
      sigmaRef.current?.refresh({ skipIndexation: true });
      const now = performance.now();
      if ([...props.appearAt.values()].some((t) => now - t < FADE_MS)) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [props.appearAt, view]);

  const sizeLabel = `${view.nodes.filter((n) => n.kind === 'investor').length} investors and ${view.nodes.filter((n) => n.kind === 'startup').length} startups, ${view.edges.length} funding links`;
  return (
    <div className="network-wrap">
      <div ref={containerRef} className="network" role="img" aria-label={`Funding network: ${sizeLabel}. Use the Table tab for an accessible version of this data.`} />
      <canvas ref={overlayRef} className="overlay" aria-hidden="true" />
      {hover && (
        <div className="tooltip" style={{ left: Math.min(hover.x + 14, (containerRef.current?.clientWidth ?? 800) - 300), top: hover.y + 14 }} role="status">
          {props.renderTooltip(hover)}
        </div>
      )}
      <div className="map-controls">
        <button type="button" onClick={() => sigmaRef.current?.getCamera().animatedZoom({ factor: 1.5 })} aria-label="Zoom in">+</button>
        <button type="button" onClick={() => sigmaRef.current?.getCamera().animatedUnzoom({ factor: 1.5 })} aria-label="Zoom out">−</button>
        <button type="button" onClick={() => sigmaRef.current?.getCamera().animatedReset()} aria-label="Fit to screen">⤢</button>
      </div>
    </div>
  );
}

// ---------- styling reducers ----------
type NodeData = Record<string, unknown> & { color: string; label: string; size: number; zIndex?: number; forceLabel?: boolean };

function appearAlpha(p: NetworkProps, ids: string[]): number {
  let a = 1;
  const now = performance.now();
  for (const id of ids) {
    const t = p.appearAt.get(id);
    if (t !== undefined) a = Math.min(a, Math.max(0, Math.min(1, (now - t) / FADE_MS)));
  }
  return a;
}

function reduceNode(id: string, data: NodeData, p: NetworkProps): Partial<NodeData> {
  const out: Partial<NodeData> = { ...data };
  const graphNeighbors = (sel: string) => (p.view.edges.filter((e) => e.investorId === sel || e.startupId === sel).flatMap((e) => [e.investorId, e.startupId]));
  let alpha = appearAlpha(p, [id]);
  let color = data.color;
  let dim = false;

  if (p.compare) {
    const c = p.compare;
    if (id === c.a) color = COMPARE_COLORS.a;
    else if (id === c.b) color = COMPARE_COLORS.b;
    else if (c.shared.has(id)) color = COMPARE_COLORS.shared;
    else if (c.onlyA.has(id)) color = COMPARE_COLORS.a;
    else if (c.onlyB.has(id)) color = COMPARE_COLORS.b;
    else dim = true;
    if (!dim) out.forceLabel = true;
  } else if (p.selectedId) {
    const near = new Set(graphNeighbors(p.selectedId));
    if (id === p.selectedId || near.has(id)) out.forceLabel = true;
    else dim = true;
  }
  if (p.changes && !dim) {
    const isNew = p.changes.newStartups.has(id) || p.changes.newInvestors.has(id);
    if (!isNew) alpha *= 0.35;
    else out.forceLabel = true;
  }
  if (data['topLabel'] && !p.selectedId && !p.compare) out.forceLabel = true;
  out.color = dim ? DIM : alpha < 1 ? rgba(color, alpha) : color;
  if (dim) out.label = '';
  out.zIndex = dim ? 0 : id === p.selectedId ? 3 : 1;
  return out;
}

function reduceEdge(id: string, data: Record<string, unknown>, p: NetworkProps, graph: Graph): Record<string, unknown> {
  const out: Record<string, unknown> = { ...data };
  if (!graph.hasEdge(id)) return out;
  const [s, t] = [graph.source(id), graph.target(id)];
  const role = data['role'] as string;
  let alpha = (data['alpha'] as number) * appearAlpha(p, [s, t]);
  let size = data['size'] as number;
  const lead = role === 'lead';
  let touched = true;
  if (p.compare) touched = [p.compare.a, p.compare.b].some((x) => x === s || x === t);
  else if (p.selectedId) touched = p.selectedId === s || p.selectedId === t;
  if (!touched) alpha = 0.04;
  else if (p.selectedId || p.compare) { alpha = Math.max(alpha, 0.55); size += 0.8; }
  if (p.changes) {
    if (p.changes.newEdges.has(id)) { alpha = 1; size += 1; } else alpha *= 0.3;
  }
  out['color'] = lead ? rgba('#5eead4', alpha) : rgba('#9fb0c8', alpha * 0.55);
  out['size'] = lead ? size : Math.max(0.6, size * 0.75);
  out['zIndex'] = touched ? 1 : 0;
  return out;
}

// ---------- overlay: rounded squares, dashed outlines, markers ----------
function drawOverlay(sigma: Sigma, canvas: HTMLCanvasElement | null, p: NetworkProps) {
  if (!canvas) return;
  const { width, height } = sigma.getDimensions();
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const graph = sigma.getGraph();

  const nodePos = new Map<string, { x: number; y: number; r: number }>();
  graph.forEachNode((id, attrs) => {
    const d = sigma.getNodeDisplayData(id);
    if (!d || d.hidden) return;
    const v = sigma.framedGraphToViewport(d);
    const r = sigma.scaleSize(d.size);
    nodePos.set(id, { x: v.x, y: v.y, r });
    const isStartup = attrs['kind'] === 'startup';
    const unknown = attrs['unknown'] === true;
    const dimmed = d.color === DIM;
    ctx.save();
    ctx.lineWidth = unknown ? 1.8 : 1.2;
    ctx.strokeStyle = dimmed ? 'rgba(148,163,184,0.12)' : unknown ? 'rgba(226,232,240,0.95)' : 'rgba(226,232,240,0.28)';
    if (unknown) ctx.setLineDash([4, 3]);
    const pad = unknown ? 2.5 : 1;
    ctx.beginPath();
    if (isStartup) ctx.roundRect(v.x - r - pad, v.y - r - pad, (r + pad) * 2, (r + pad) * 2, Math.max(3, r * 0.38));
    else ctx.arc(v.x, v.y, r + pad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const isNew = p.changes && (p.changes.newStartups.has(id) || p.changes.newInvestors.has(id));
    const ring = (color: string, extra: number, w: number) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      if (isStartup) ctx.roundRect(v.x - r - extra, v.y - r - extra, (r + extra) * 2, (r + extra) * 2, Math.max(4, r * 0.45));
      else ctx.arc(v.x, v.y, r + extra, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    };
    if (isNew) ring('#fbbf24', 5, 2);
    if (id === p.selectedId) ring('#ffffff', 5, 2);
    if (p.compare && (id === p.compare.a || id === p.compare.b)) ring(id === p.compare.a ? COMPARE_COLORS.a : COMPARE_COLORS.b, 6, 2.5);
  });

  // warning markers on disputed edges
  graph.forEachEdge((id, attrs, s, t) => {
    if (attrs['disputed'] !== true) return;
    const a = nodePos.get(s);
    const b = nodePos.get(t);
    const ed = sigma.getEdgeDisplayData(id);
    if (!a || !b || !ed || ed.hidden) return;
    if (ed.color.endsWith('0.040)')) return; // dimmed
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    ctx.save();
    ctx.fillStyle = '#fbbf24';
    ctx.strokeStyle = '#0a1020';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(mx, my - 7);
    ctx.lineTo(mx + 7, my + 6);
    ctx.lineTo(mx - 7, my + 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0a1020';
    ctx.font = '700 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('!', mx, my + 4.5);
    ctx.restore();
  });
}
