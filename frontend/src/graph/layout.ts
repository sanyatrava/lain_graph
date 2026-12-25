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
  metrics: Map<string, Metrics>;
  bounds: Bounds;
  /** Порядок, в котором узлам выдаются подписи: сначала самые важные */
  labelOrder: string[];
}

// Два столбца дел, между ними общие сущности
// Размер каждого блока определяется реальной геометрией веток, включая облака
function layoutCases(model: Model, pos: Map<string, Point>, clouds: Cloud[], metrics: Map<string, Metrics>): void {
  if (!model.cases.length) return;
  const junctions = [...model.shared.keys()].filter((id) => !pos.has(id));
  if (model.roots.length < 2 && !junctions.length) return;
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
  const cardW = Math.max(160, ...junctions.map((id) => metrics.get(id)!.w)) + 18;
  const lane = junctions.length ? cardW * cols + 100 : 110;
  const shift = new Map<string, Point>();
  let top = 0;
  for (let i = 0; i < model.roots.length; i += 2) {
    let rowH = 0;
    for (let j = 0; j < 2; j++) {
      const root = model.roots[i + j];
      const b = bounds.get(root);
      if (!b) continue;
      shift.set(root, { x: j === 0 ? -lane / 2 - b.maxX : lane / 2 - b.minX, y: top - b.minY });
      rowH = Math.max(rowH, b.maxY - b.minY);
    }
    top += rowH + 76;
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
  const cursors = Array.from({ length: cols }, () => -Infinity);
  junctions.forEach((id, i) => {
    const col = i % cols;
    const y = Math.max(meanY(id), cursors[col] + 45);
    cursors[col] = y;
    pos.set(id, { x: (col - (cols - 1) / 2) * cardW, y });
  });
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
    const m = nodeMetrics(n, rootSet.has(id));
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

  layoutCases(model, pos, clouds, metrics);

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

  return { visible, kids, pos, clouds, metrics, bounds: { minX, minY, maxX, maxY }, labelOrder };
}