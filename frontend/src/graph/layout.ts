import type { Bounds, Cloud, LayoutMode, Model, Point } from '../types';
import { layoutCloud } from './Layoutcloud';
import { layoutTree } from './Layouttree';
import type { Metrics } from './metrics';
import { nodeMetrics } from './metrics';
import { visibleKids } from './model';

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