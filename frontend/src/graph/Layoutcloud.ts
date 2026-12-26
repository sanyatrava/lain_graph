import { packSiblings } from 'd3';
import type { Cloud, Model, Point } from '../types';
import type { Metrics } from './metrics';

const GAP = 5; // зазор между соседними облаками
const LEAF_PAD = 3; // запас вокруг точки
const LEAF_GAP = 1; // зазор между точками внутри облака
const SUNFLOWER_MIN = 9; // столько и больше одинаковых точек укладываем «подсолнухом»
const SECTOR_MAX = 24; // до стольких разнородных детей раздаём секторы, больше: «подсолнух»
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Форма для проверки столкновений: круг (точка или облако) или прямоугольник (пилюля) */
type Shape = { kind: 'c'; r: number } | { kind: 'r'; hw: number; hh: number };

interface Item {
  id: string;
  shape: Shape;
  /** Радиус описанного круга: нужен, чтобы посчитать размер родительского облака */
  R: number;
  /** Узел сам является облаком (у него есть раскрытые дети) */
  branch: boolean;
  /** Вес сектора. Считается по данным (сколько всего потомков), а не по раскрытию, поэтому направления стабильны */
  w: number;
  /** Узел вообще не может раскрываться */
  plain: boolean;
}

interface Built {
  R: number;
  cloud?: { x: number; y: number; r: number };
  /** Позиции всех потомков относительно центра узла */
  rel: Map<string, Point>;
}

/** Зазор между двумя формами. Отрицательный значит перекрытие */
function clearance(a: Shape, ax: number, ay: number, b: Shape, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  if (a.kind === 'c' && b.kind === 'c') return Math.hypot(dx, dy) - a.r - b.r;

  if (a.kind === 'r' && b.kind === 'r') {
    const gx = Math.abs(dx) - (a.hw + b.hw);
    const gy = Math.abs(dy) - (a.hh + b.hh);
    return gx > 0 && gy > 0 ? Math.hypot(gx, gy) : Math.max(gx, gy);
  }

  const [rect, circ, ox, oy] = a.kind === 'r' ? [a, b as { kind: 'c'; r: number }, dx, dy] : [b as { kind: 'r'; hw: number; hh: number }, a, -dx, -dy];
  const ex = Math.max(Math.abs(ox) - rect.hw, 0);
  const ey = Math.max(Math.abs(oy) - rect.hh, 0);
  return Math.hypot(ex, ey) - circ.r;
}

function hubShape(hub: Metrics): Shape {
  return hub.pill ? { kind: 'r', hw: hub.w / 2, hh: hub.h / 2 } : { kind: 'c', r: hub.r };
}

/** Минимальное расстояние вдоль луча, при котором форма не задевает сам узел и оставляет зазор pad */
function rayClear(hub: Shape, angle: number, item: Shape, pad: number): number {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const ok = (rho: number) => clearance(hub, 0, 0, item, c * rho, s * rho) >= pad;

  const radius = (s: Shape) => s.kind === 'c' ? s.r : Math.hypot(s.hw, s.hh);
  let lo = 0;
  let hi = radius(hub) + radius(item) + pad;
  for (let k = 0; k < 12; k++) {
    const mid = (lo + hi) / 2;
    if (ok(mid)) hi = mid;
    else lo = mid;
  }
  return hi;
}

/**
 * Размещает детей вокруг узла. Главное свойство: у каждого ребёнка есть своё направление
 * (угол), которое зависит только от его номера и веса среди соседей. Раскрытие ребёнка меняет
 * только расстояние до центра, но не направление, поэтому группы никогда не меняются местами.
 * Если формы пересекаются, наружу сдвигается более крупная, а мелкие остаются у центра.
 */
function placeAround(items: Item[], hub: Metrics): Map<string, Point> {
  const n = items.length;
  const out = new Map<string, Point>();
  if (n === 0) return out;

  const hs = hubShape(hub);
  const th = new Array<number>(n);
  const rho = new Array<number>(n);
  const padOf = (it: Item) => (it.branch ? GAP / 2 : LEAF_GAP + 2);

  const sunflower = (n >= SUNFLOWER_MIN && items.every((it) => it.plain)) || n > SECTOR_MAX;

  if (!sunflower) {
    // каждому ребёнку свой сектор: крупные группы получают больше места, мелкие остаются у центра
    const total = items.reduce((sum, it) => sum + it.w, 0);
    const shift = items[0].w / 2;
    let cum = 0;
    items.forEach((it, i) => {
      th[i] = -Math.PI / 2 + (2 * Math.PI * (cum + it.w / 2 - shift)) / total;
      cum += it.w;
      rho[i] = rayClear(hs, th[i], it.shape, padOf(it));
    });
  } else {
    const unit = Math.max(8, items.reduce((m, it) => Math.min(m, it.R), Infinity));
    const s = unit * 0.52;
    const rho0 = (hub.pill ? hub.h / 2 : hub.r) + unit * 0.5;
    items.forEach((it, i) => {
      th[i] = i * GOLDEN;
      rho[i] = Math.max(Math.sqrt(rho0 * rho0 + s * s * i), rayClear(hs, th[i], it.shape, padOf(it)));
    });
  }

  const px = new Array<number>(n);
  const py = new Array<number>(n);
  const upd = (i: number) => {
    px[i] = Math.cos(th[i]) * rho[i];
    py[i] = Math.sin(th[i]) * rho[i];
  };
  for (let i = 0; i < n; i++) upd(i);

  for (let pass = 0; pass < 64; pass++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        // быстрый отсев по описанным кругам
        const reach = items[i].R + items[j].R + GAP;
        const dx = px[j] - px[i];
        if (dx >= reach || dx <= -reach) continue;
        const dy = py[j] - py[i];
        if (dx * dx + dy * dy >= reach * reach) continue;

        const need = items[i].branch || items[j].branch ? GAP : LEAF_GAP;
        const gap = clearance(items[i].shape, px[i], py[i], items[j].shape, px[j], py[j]);
        if (gap >= need) continue;

        const mover = items[i].R > items[j].R ? i : j;
        rho[mover] += (need - gap) * 0.6 + 0.25;
        upd(mover);
        moved = true;
      }
    }
    if (!moved) break;
  }

  items.forEach((it, i) => out.set(it.id, { x: px[i], y: py[i] }));
  return out;
}

/**
 * Внутри ветки дочерние облака собираются вокруг родителя
 * Для нескольких доменов облака групп упаковываются с внешней стороны корней
 */
export function layoutCloud(
  model: Model,
  kids: Map<string, string[]>,
  metrics: Map<string, Metrics>
): { pos: Map<string, Point>; clouds: Cloud[] } {
  const built = new Map<string, Built>();
  const directions = new Map(model.roots.length > 1 ? model.roots.map((root, i) => [root, i % 2 === 0 ? -1 : 1]) : []);

  /** Сколько всего узлов в поддереве по данным модели, независимо от того, что сейчас раскрыто */
  const descMemo = new Map<string, number>();
  const desc = (id: string): number => {
    const cached = descMemo.get(id);
    if (cached !== undefined) return cached;
    let c = 1;
    for (const ch of model.nodes.get(id)?.children ?? []) c += desc(ch);
    descMemo.set(id, c);
    return c;
  };

  const build = (id: string): Built => {
    const cached = built.get(id);
    if (cached) return cached;

    const hub = metrics.get(id)!;
    const list = kids.get(id) ?? [];
    const subs = new Map<string, Built>();
    const items: Item[] = list.map((c) => {
      const mc = metrics.get(c)!;
      const plain = (model.nodes.get(c)?.children.length ?? 0) === 0;
      const w = 1 + Math.sqrt(desc(c) - 1);

      if ((kids.get(c)?.length ?? 0) > 0) {
        const b = build(c);
        subs.set(c, b);
        return { id: c, shape: { kind: 'c', r: b.R }, R: b.R, branch: true, w, plain };
      }
      if (mc.pill) {
        const hw = mc.w / 2 + 2;
        const hh = mc.h / 2 + 4;
        return { id: c, shape: { kind: 'r', hw, hh }, R: Math.hypot(hw, hh), branch: false, w, plain };
      }
      const r = mc.r + LEAF_PAD;
      return { id: c, shape: { kind: 'c', r }, R: r, branch: false, w, plain };
    });

    const rel = new Map<string, Point>();
    let R = hub.pill ? Math.hypot(hub.w / 2, hub.h / 2) + 8 : hub.r + 10;

    let cloud: Built['cloud'];
    if (items.length > 0) {
      const direction = directions.get(id);
      let spots: Map<string, Point>;
      if (direction !== undefined) {
        // Собираем облака групп вокруг общего центра с внешней стороны домена
        const packed = packSiblings(items.map((item) => ({ id: item.id, r: item.R + 7 })));
        const r = Math.max(...packed.map((item) => Math.hypot(item.x, item.y) + item.r)) + 6;
        const x = direction * (hub.w / 2 + r + 14);
        cloud = { x, y: 0, r };
        spots = new Map(packed.map((item) => [item.id, { x: x + item.x, y: item.y }]));
      } else {
        spots = placeAround(items, hub);
      }

      for (const it of items) {
        const p = spots.get(it.id)!;
        rel.set(it.id, p);
        const sub = subs.get(it.id);
        if (sub) sub.rel.forEach((q, d) => rel.set(d, { x: p.x + q.x, y: p.y + q.y }));
        R = Math.max(R, Math.hypot(p.x, p.y) + it.R + GAP / 2);
      }
    }

    const b: Built = { R, rel, cloud };
    built.set(id, b);
    return b;
  };

  const pos = new Map<string, Point>();
  const clouds: Cloud[] = [];
  for (const root of model.roots) {
    const b = build(root);
    pos.set(root, { x: 0, y: 0 });
    b.rel.forEach((p, id) => pos.set(id, p));
  }

  built.forEach((b, id) => {
    const p = pos.get(id);
    if (p && b.rel.size) clouds.push({ id, x: p.x + (b.cloud?.x ?? 0), y: p.y + (b.cloud?.y ?? 0), r: b.cloud?.r ?? b.R, n: b.rel.size });
  });
  clouds.sort((a, b) => b.r - a.r);

  return { pos, clouds };
}
