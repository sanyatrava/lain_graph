import type { Bounds, Cloud, LayoutMode, Model, Point } from '../types';
import { layoutCloud } from './Layoutcloud';
import { layoutTree } from './Layouttree';
import type { Metrics } from './metrics';
import { nodeMetrics } from './metrics';
import { visibleKids } from './model';
import { evidenceOrder } from './connections';

export interface LayoutResult {
  visible: Set<string>;
  kids: Map<string, string[]>;
  pos: Map<string, Point>;
  /** Облака (только в режиме «Облака»): нужны, чтобы нарисовать их свечение */
  clouds: Cloud[];
  /** Точка входа дела в центральную полосу красных нитей */
  casePorts: Map<string, number>;
  metrics: Map<string, Metrics>;
  bounds: Bounds;
  /** Порядок, в котором узлам выдаются подписи: сначала самые важные */
  labelOrder: string[];
}

// Домены стоят корнями к центру, ветки направлены наружу
// В средней полосе остаются только общие сущности и красные нити
function layoutCases(model: Model, pos: Map<string, Point>, clouds: Cloud[], metrics: Map<string, Metrics>, mode: LayoutMode): Map<string, number> {
  const junctions = [...model.shared.keys()].filter((id) => !pos.has(id));
  const ports = new Map<string, number>();
  if (model.roots.length < 2 && !junctions.length) return ports;

  const leftRoots = new Set(model.roots.filter((_, i) => i % 2 === 0));
  if (mode === 'tree') {
    pos.forEach((p, id) => {
      const root = model.nodes.get(id)!.cluster;
      const origin = pos.get(root);
      if (origin && leftRoots.has(root)) pos.set(id, { x: 2 * origin.x - p.x, y: p.y });
    });
  }

  const bounds = new Map<string, Bounds>();
  const include = (id: string, x: number, y: number, hw: number, hh: number) => {
    const root = model.nodes.get(id)?.cluster;
    if (!root) return;
    const b = bounds.get(root) ?? { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    b.minX = Math.min(b.minX, x - hw);
    b.maxX = Math.max(b.maxX, x + hw);
    b.minY = Math.min(b.minY, y - hh);
    b.maxY = Math.max(b.maxY, y + hh);
    bounds.set(root, b);
  };

  pos.forEach((p, id) => {
    const m = metrics.get(id)!;
    include(id, p.x, p.y, m.w / 2, m.h / 2);
  });
  for (const c of clouds) include(c.id, c.x, c.y, c.r, c.r);

  const cols = Math.min(3, Math.max(1, Math.ceil(junctions.length / 16)));
  const cardW = junctions.reduce((max, id) => Math.max(max, metrics.get(id)!.w), 120) + 24;
  const lane = junctions.length ? cardW * cols + 140 : 96;
  const shift = new Map<string, Point>();
  let bottom = 0;
  for (let i = 0; i < model.roots.length; i += 2) {
    const pair = model.roots.slice(i, i + 2);
    const above = Math.max(...pair.map((root) => pos.get(root)!.y - bounds.get(root)!.minY));
    const below = Math.max(...pair.map((root) => bounds.get(root)!.maxY - pos.get(root)!.y));
    const y = i === 0 ? 0 : bottom + above + 100;
    pair.forEach((root, j) => {
      const b = bounds.get(root)!;
      shift.set(root, { x: j === 0 ? -lane / 2 - b.maxX : lane / 2 - b.minX, y: y - pos.get(root)!.y });
      ports.set(root, j === 0 ? -lane / 2 + 8 : lane / 2 - 8);
    });
    bottom = y + below;
  }
  pos.forEach((p, id) => {
    const d = shift.get(model.nodes.get(id)!.cluster);
    if (d) pos.set(id, { x: p.x + d.x, y: p.y + d.y });
  });
  for (const c of clouds) {
    const d = shift.get(model.nodes.get(c.id)!.cluster);
    if (d) { c.x += d.x; c.y += d.y; }
  }

  const rootOf = new Map(model.cases.map((c) => [c.id, c.domain]));
  const meanY = (id: string) => {
    const ys = (model.shared.get(id) ?? []).map((caseId) => pos.get(rootOf.get(caseId) ?? '')?.y).filter((y): y is number => y !== undefined);
    return ys.length ? ys.reduce((sum, y) => sum + y, 0) / ys.length : 0;
  };
  junctions.sort((a, b) => meanY(a) - meanY(b) || evidenceOrder(model.nodes.get(a)!.raw!, model.nodes.get(b)!.raw!));

  // Общие улики центрируются относительно связанных доменов
  // Если несколько улик претендуют на одно место, раздвигаем их в обе стороны
  for (let col = 0; col < cols; col++) {
    const ids = junctions.filter((_, i) => i % cols === col);
    const gap = 48;
    const blocks: { start: number; count: number; mean: number }[] = [];
    ids.forEach((id, i) => {
      blocks.push({ start: i, count: 1, mean: meanY(id) - i * gap });
      while (blocks.length > 1) {
        const last = blocks[blocks.length - 1];
        const prev = blocks[blocks.length - 2];
        if (prev.mean <= last.mean) break;
        prev.mean = (prev.mean * prev.count + last.mean * last.count) / (prev.count + last.count);
        prev.count += last.count;
        blocks.pop();
      }
    });
    for (const block of blocks) {
      for (let i = block.start; i < block.start + block.count; i++) {
        pos.set(ids[i], { x: (col - (cols - 1) / 2) * cardW, y: block.mean + i * gap });
      }
    }
  }
  return ports;
}

/**
 * Считает раскладку для видимой части графа.
 * `metricsCache` хранит размеры узлов между вызовами, чтобы анимация ухода узлов не теряла их.
 */
export function computeLayout(
  model: Model,
  expanded: Set<string>,
  mode: LayoutMode,
  metricsCache: Map<string, Metrics>
): LayoutResult {
  const { visible, kids } = visibleKids(model, expanded);
  const rootSet = new Set(model.roots);

  const metrics = new Map<string, Metrics>();
  visible.forEach((id) => {
    const n = model.nodes.get(id);
    if (!n) return;
    const m = nodeMetrics(n, rootSet.has(id), mode);
    metrics.set(id, m);
    metricsCache.set(id, m);
  });

  let pos: Map<string, Point>;
  let clouds: Cloud[] = [];
  if (mode === 'cloud') {
    const res = layoutCloud(model, kids, metrics);
    pos = res.pos;
    clouds = res.clouds;
  } else {
    pos = layoutTree(model, kids, metrics);
  }

  const casePorts = layoutCases(model, pos, clouds, metrics, mode);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  pos.forEach((p, id) => {
    const m = metrics.get(id);
    const hw = (m ? m.w : 20) / 2;
    const hh = (m ? m.h : 20) / 2;
    minX = Math.min(minX, p.x - hw);
    maxX = Math.max(maxX, p.x + hw);
    minY = Math.min(minY, p.y - hh);
    maxY = Math.max(maxY, p.y + hh);
  });
  for (const c of clouds) {
    minX = Math.min(minX, c.x - c.r);
    maxX = Math.max(maxX, c.x + c.r);
    minY = Math.min(minY, c.y - c.r);
    maxY = Math.max(maxY, c.y + c.r);
  }
  if (!Number.isFinite(minX)) {
    minX = -100;
    maxX = 100;
    minY = -100;
    maxY = 100;
  }

  const labelOrder = [...visible]
    .filter((id) => {
      const m = metrics.get(id);
      return m !== undefined && !m.pill;
    })
    .sort((a, b) => {
      const da = model.adj.get(a)?.length ?? 0;
      const db = model.adj.get(b)?.length ?? 0;
      if (da !== db) return db - da;
      return (model.nodes.get(a)?.depth ?? 0) - (model.nodes.get(b)?.depth ?? 0);
    });

  return { visible, kids, pos, clouds, casePorts, metrics, bounds: { minX, minY, maxX, maxY }, labelOrder };
}