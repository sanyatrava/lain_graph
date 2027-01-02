import type { Cloud, Model, Point } from '../types';
import type { Metrics } from './metrics';

const TAU = Math.PI * 2;
const GAP = 7;

interface Item {
  id: string;
  r: number;
  count: number;
}

interface Built {
  r: number;
  count: number;
  center: Point;
  spots: Map<string, Point>;
}

function radius(m: Metrics): number {
  return m.pill ? Math.hypot(m.w / 2, m.h / 2) + GAP : m.r + GAP;
}

function angularWidth(r: number, distance: number): number {
  return 2 * Math.asin(Math.min(1, r / distance));
}

/** Радиус кольца, на котором угловые сектора всех детей помещаются без пересечений */
function fitRing(items: Item[], inner: number, span: number): number {
  const max = items.reduce((largest, item) => Math.max(largest, item.r), 0);
  let lo = inner + max + GAP;
  let hi = lo;
  const width = (rho: number) => items.reduce((sum, item) => sum + angularWidth(item.r, rho), 0);
  // Ищем радиус двоичным поиском, не расталкиваем каждую пару на каждом кадре
  while (width(hi) > span) hi *= 1.5;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    if (width(mid) > span) lo = mid;
    else hi = mid;
  }
  return hi;
}

/**
 * Маленькие группы заполняют одно кольцо, большие - несколько
 * Соседним поддеревьям даём отдельные угловые секторы и радиальный зазор
 */
function placeRings(items: Item[], hub: number, center: number, span: number): Map<string, Point> {
  const out = new Map<string, Point>();
  let inner = hub;
  let start = 0;
  let ring = 0;
  while (start < items.length) {
    const left = items.length - start;
    let end = start + 1;
    if (left <= 10) {
      end = items.length;
    } else {
      let max = items[start].r;
      let used = angularWidth(max, inner + max + GAP);
      while (end < items.length) {
        const nextMax = Math.max(max, items[end].r);
        const rho = inner + nextMax + GAP;
        // Крупный следующий сектор не должен отодвигать уже собранное кольцо
        if (nextMax > max * 1.65 && end > start + 1) break;
        const current = nextMax === max ? used : items.slice(start, end).reduce((sum, it) => sum + angularWidth(it.r, rho), 0);
        const next = current + angularWidth(items[end].r, rho);
        if (next > span) break;
        used = next;
        max = nextMax;
        end++;
      }
    }

    const batch = items.slice(start, end);
    const rho = fitRing(batch, inner, span);
    const widths = batch.map((it) => angularWidth(it.r, rho));
    const total = widths.reduce((sum, w) => sum + w, 0);
    const space = (span - total) / batch.length;
    const full = span >= TAU - 0.01;
    let angle = center - span / 2 + (full && ring % 2 ? space * 0.35 + 0.13 : 0);
    batch.forEach((it, i) => {
      angle += (space + widths[i]) / 2;
      out.set(it.id, { x: Math.cos(angle) * rho, y: Math.sin(angle) * rho });
      angle += (space + widths[i]) / 2;
    });
    inner = rho + batch.reduce((max, it) => Math.max(max, it.r), 0);
    start = end;
    ring++;
  }
  return out;
}

/**
 * Радиальные облака с самостоятельным центром каждого раздела
 * В нескольких делах оставляем свободный сектор к общей красной полосе
 */
export function layoutCloud(
  model: Model,
  kids: Map<string, string[]>,
  metrics: Map<string, Metrics>
): { pos: Map<string, Point>; clouds: Cloud[] } {
  const built = new Map<string, Built>();
  const roots = new Set(model.roots);
  const direction = new Map(model.roots.map((root, i) => [root, i % 2 === 0 ? Math.PI : 0]));
  const pos = new Map<string, Point>();

  const build = (id: string): Built => {
    const hub = radius(metrics.get(id)!);
    let r = hub;
    let count = 0;
    const list = kids.get(id) ?? [];
    const items = list.map((child) => {
      const b = build(child);
      return { id: child, r: b.r, count: b.count + 1 };
    });

    // Для корней оставляем разрыв к общей полосе, остальные кольца полностью радиальные
    const fan = roots.has(id) && roots.size > 1;
    const angle = fan ? direction.get(id)! : -Math.PI / 2;
    const discs = placeRings(items, hub, angle, fan ? Math.PI * 1.38 : TAU);
    const spots = new Map<string, Point>();
    let center = { x: 0, y: 0 };
    for (const it of items) {
      const p = discs.get(it.id)!;
      const child = built.get(it.id)!;
      spots.set(it.id, { x: p.x - child.center.x, y: p.y - child.center.y });
      r = Math.max(r, Math.hypot(p.x, p.y) + it.r);
      count += it.count;
    }
    // У одиночной цепочки центр занимаемой области лежит между узлами
    // Иначе каждое звено удваивает радиус всей цепочки
    if (items.length === 1) {
      const p = discs.get(items[0].id)!;
      const d = Math.hypot(p.x, p.y);
      r = (hub + d + items[0].r) / 2;
      center = { x: p.x * (r - hub) / d, y: p.y * (r - hub) / d };
    }
    const result = { r, count, center, spots };
    built.set(id, result);
    return result;
  };

  const clouds: Cloud[] = [];
  const place = (id: string, x: number, y: number): void => {
    pos.set(id, { x, y });
    const b = built.get(id)!;
    // Не рисуем гигантское общее облако для нескольких корней или длинных одиночных цепочек
    if (b.spots.size >= 2 && !(roots.has(id) && roots.size > 1)) clouds.push({ id, x, y, r: b.r, n: b.count });
    for (const [child, p] of b.spots) place(child, x + p.x, y + p.y);
  };

  for (const root of roots) {
    build(root);
    place(root, 0, 0);
  }
  clouds.sort((a, b) => b.r - a.r);
  return { pos, clouds };
}
