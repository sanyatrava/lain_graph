import type { Edge, LayoutMode, Model } from '../types';
import { getGroup } from '../groups';
import { FONT, THEME } from '../theme';
import { hexToRgb, rgba } from '../utils/color';
import type { Camera } from './camera';
import type { LayoutResult } from './layout';
import type { Metrics } from './metrics';
import { textWidth } from './metrics';
import type { RNode, Scene } from './scene';

export interface DrawParams {
  w: number;
  h: number;
  dpr: number;
  cam: Camera;
  scene: Scene;
  model: Model;
  layout: LayoutResult | null;
  metrics: Map<string, Metrics>;
  mode: LayoutMode;
  expanded: Set<string>;
  selectedId: string | null;
  hoverId: string | null;
}

export interface DrawResult {
  selected: { x: number; y: number } | null;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/* ───────────── Спрайты свечения ───────────── */

const sprites = new Map<string, HTMLCanvasElement>();

function spriteFor(color: string): HTMLCanvasElement {
  const cached = sprites.get(color);
  if (cached) return cached;

  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (g) {
    const m = size / 2;
    const [r, gr, b] = hexToRgb(color);

    const glow = g.createRadialGradient(m, m, size * 0.1, m, m, m);
    glow.addColorStop(0, `rgba(${r},${gr},${b},0.5)`);
    glow.addColorStop(1, `rgba(${r},${gr},${b},0)`);
    g.fillStyle = glow;
    g.fillRect(0, 0, size, size);

    g.beginPath();
    g.arc(m, m, size * 0.24, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
    g.beginPath();
    g.arc(m - size * 0.05, m - size * 0.05, size * 0.1, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,255,255,0.32)';
    g.fill();
  }
  sprites.set(color, c);
  return c;
}

/* ───────────── Хелперы рисования ───────────── */

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function tracePath(
  ctx: CanvasRenderingContext2D,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  curved: boolean
): void {
  ctx.moveTo(ax, ay);
  if (curved) {
    const mx = (ax + bx) / 2;
    ctx.bezierCurveTo(mx, ay, mx, by, bx, by);
  } else {
    ctx.lineTo(bx, by);
  }
}

function overlaps(a: Rect, list: Rect[]): boolean {
  for (const o of list) {
    if (a.x < o.x + o.w + 2 && a.x + a.w + 2 > o.x && a.y < o.y + o.h + 2 && a.y + a.h + 2 > o.y) return true;
  }
  return false;
}

function cloudSeed(id: string): number {
  let value = 2166136261;
  for (let i = 0; i < id.length; i++) value = Math.imul(value ^ id.charCodeAt(i), 16777619);
  return (value >>> 0) / 4294967295;
}

function traceCloud(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, id: string): void {
  const count = 14;
  const seed = cloudSeed(id);
  const points = Array.from({ length: count }, (_, i) => {
    const angle = (i / count) * Math.PI * 2;
    const wobble = 0.88 + 0.1 * Math.sin(seed * 19 + i * 2.37) + 0.035 * Math.cos(seed * 7 + i);
    return { x: x + Math.cos(angle) * r * wobble, y: y + Math.sin(angle) * r * wobble };
  });
  const first = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i <= count; i++) {
    const point = points[i % count];
    const next = points[(i + 1) % count];
    ctx.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
  }
  ctx.closePath();
}

/** Размер узла для проверки попадания и подписей */
export function badgeCenter(r: RNode, m: Metrics): { x: number; y: number } {
  return { x: r.x + m.r + 3, y: r.y - m.r - 3 };
}

/* ───────────── Главная функция ───────────── */

export function drawScene(ctx: CanvasRenderingContext2D, p: DrawParams): DrawResult {
  const { w, h, dpr, cam, scene, model, layout, metrics, mode, expanded, selectedId, hoverId } = p;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = THEME.canvas;
  ctx.fillRect(0, 0, w, h);
  const grid = mode === 'cloud' ? 32 : 44;
  ctx.fillStyle = 'rgba(127,153,176,0.12)';
  const startX = (cam.x % grid + grid) % grid;
  const startY = (cam.y % grid + grid) % grid;
  for (let x = startX; x < w; x += grid) {
    for (let y = startY; y < h; y += grid) ctx.fillRect(x, y, 1, 1);
  }
  ctx.strokeStyle = 'rgba(112,139,160,0.035)';
  ctx.beginPath();
  for (let x = startX; x < w; x += grid * 4) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  for (let y = startY; y < h; y += grid * 4) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();
  if (!layout) return { selected: null };

  const curved = mode === 'tree';
  const rn = (id: string): RNode | undefined => scene.nodes.get(id);
  const colorOf = (id: string): string => getGroup(model.nodes.get(id)?.group ?? '').color;
  const rootSet = new Set(model.roots);
  const onScreen = (x: number, y: number, margin = 30): boolean => {
    const sx = x * cam.k + cam.x, sy = y * cam.k + cam.y;
    return sx >= -margin && sx <= w + margin && sy >= -margin && sy <= h + margin;
  };

  ctx.save();
  ctx.translate(cam.x, cam.y);
  ctx.scale(cam.k, cam.k);
  ctx.lineCap = 'round';

  /* облака: у каждого узла с раскрытыми детьми своё свечение, размер которого зависит от числа потомков */
  if (mode === 'cloud') {
    for (const c of layout.clouds) {
      const hub = rn(c.id);
      if (!hub || hub.a < 0.05) continue;
      const origin = layout.pos.get(c.id)!;
      const cx = hub.x + c.x - origin.x;
      const cy = hub.y + c.y - origin.y;
      if (!onScreen(cx, cy, c.r * cam.k + 8)) continue;
      const color = colorOf(c.id);
      const isRootCloud = rootSet.has(c.id);
      const strength = Math.min(1, Math.log10(c.n + 1) / 2.4) * (isRootCloud ? 0.45 : 1);
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, c.r);
      g.addColorStop(0, rgba(color, 0.025 + 0.075 * strength));
      g.addColorStop(0.65, rgba(color, 0.016 + 0.035 * strength));
      g.addColorStop(1, rgba(color, 0));
      ctx.globalAlpha = hub.a;
      traceCloud(ctx, cx, cy, c.r, c.id);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.save();
      if (!isRootCloud) {
        ctx.lineWidth = 1 / cam.k;
        ctx.strokeStyle = rgba(color, 0.05 + 0.09 * strength);
        ctx.setLineDash([2 / cam.k, 8 / cam.k]);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  /* рёбра иерархии, цветом группы потомка */
  ctx.lineWidth = Math.max(0.8, 1.1 / cam.k);
  for (const e of model.structure) {
    const a = rn(e.from);
    const b = rn(e.to);
    if (!a || !b) continue;
    const alpha = Math.min(a.a, b.a);
    if (alpha < 0.03) continue;
    ctx.strokeStyle = rgba(colorOf(e.to), (mode === "cloud" ? 0.28 : 0.47) * alpha);
    ctx.beginPath();
    tracePath(ctx, a.x, a.y, b.x, b.y, curved);
    ctx.stroke();
  }

  /* прочие связи: тонко и едва заметно */
  ctx.lineWidth = Math.max(0.6, 0.8 / cam.k);
  ctx.strokeStyle = rgba('#a0afc3', cam.k < 0.5 ? 0.055 : 0.12);
  ctx.beginPath();
  for (const e of model.cross) {
    const a = rn(e.from);
    const b = rn(e.to);
    if (!a || !b || a.a < 0.5 || b.a < 0.5) continue;
    if (model.shared.has(e.from) || model.shared.has(e.to)) continue;
    tracePath(ctx, a.x, a.y, b.x, b.y, false);
  }
  ctx.stroke();

  ctx.strokeStyle = rgba(THEME.thread, cam.k < 0.5 ? 0.10 : 0.20);
  ctx.setLineDash([3 / cam.k, 4 / cam.k]);
  ctx.beginPath();
  for (const e of model.cross) {
    if (!model.shared.has(e.from) && !model.shared.has(e.to)) continue;
    const a = rn(e.from);
    const b = rn(e.to);
    if (a && b && a.a > 0.5 && b.a > 0.5) tracePath(ctx, a.x, a.y, b.x, b.y, false);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  /* мосты к связанным доменам */
  ctx.setLineDash([6 / cam.k, 5 / cam.k]);
  ctx.lineWidth = Math.max(1, 1.4 / cam.k);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath();
  for (const e of model.bridges) {
    if (e.label.startsWith('cross-investigation')) continue;
    const a = rn(e.from);
    const b = rn(e.to);
    if (!a || !b || a.a < 0.5 || b.a < 0.5) continue;
    tracePath(ctx, a.x, a.y, b.x, b.y, false);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  /* Красная нить от дела к общей сущности, без дублирующих прямых линий между корнями */
  const activeThread = selectedId && (model.shared.has(selectedId) || model.threads.some((e) => e.from === selectedId));
  for (const e of model.threads) {
    const a = rn(e.from);
    const b = rn(e.to);
    if (!a || !b || a.a < 0.3 || b.a < 0.3) continue;
    const active = selectedId === e.from || selectedId === e.to;
    const alpha = active ? 0.95 : activeThread ? 0.18 : 0.62;
    const ma = metrics.get(a.id);
    const mb = metrics.get(b.id);
    const side = b.x >= a.x ? 1 : -1;
    const ax = a.x + side * ((ma?.w ?? 12) / 2 + 3);
    const bx = b.x - side * ((mb?.w ?? 12) / 2 + 3);
    ctx.beginPath();
    if ((bx - ax) * side > 0) {
      // Сначала выводим нить горизонтально из дела в свободную центральную полосу
      const portA = mode === 'cloud' ? layout.casePorts.get(a.id) : undefined;
      const portB = mode === 'cloud' ? layout.casePorts.get(b.id) : undefined;
      const x1 = portA === undefined ? ax : Math.max(0, Math.min(Math.abs(bx - ax), (portA - (layout.pos.get(a.id)?.x ?? a.x) + a.x - ax) * side)) * side + ax;
      const x2 = portB === undefined ? bx : bx - Math.max(0, Math.min(Math.abs(bx - x1), (bx - (portB - (layout.pos.get(b.id)?.x ?? b.x) + b.x)) * side)) * side;
      ctx.moveTo(ax, a.y);
      ctx.lineTo(x1, a.y);
      const mid = (x1 + x2) / 2;
      ctx.bezierCurveTo(mid, a.y, mid, b.y, x2, b.y);
      ctx.lineTo(bx, b.y);
    } else {
      const vertical = b.y >= a.y ? 1 : -1;
      const ay = a.y + vertical * ((ma?.h ?? 12) / 2 + 3);
      const by = b.y - vertical * ((mb?.h ?? 12) / 2 + 3);
      ctx.moveTo(a.x, ay);
      ctx.bezierCurveTo(a.x, (ay + by) / 2, b.x, (ay + by) / 2, b.x, by);
    }
    ctx.strokeStyle = rgba(THEME.thread, alpha * Math.min(a.a, b.a));
    ctx.lineWidth = (active ? 2.4 : 1.45) / cam.k;
    ctx.stroke();
  }

  /* подсветка связей выбранного узла (остальное не затемняется) */
  const hi: { e: Edge; a: RNode; b: RNode }[] = [];
  const neighborIds = new Set<string>();
  if (selectedId) {
    for (const e of model.adj.get(selectedId) ?? []) {
      const a = rn(e.from);
      const b = rn(e.to);
      if (!a || !b || a.a < 0.4 || b.a < 0.4) continue;
      hi.push({ e, a, b });
      neighborIds.add(e.from === selectedId ? e.to : e.from);
    }
  }
  if (selectedId) {
    for (const e of model.threads) {
      if (e.from === selectedId) neighborIds.add(e.to);
      if (e.to === selectedId) neighborIds.add(e.from);
    }
  }
  if (hi.length > 0) {
    ctx.lineWidth = Math.max(1.5, 2 / cam.k);
    ctx.strokeStyle = THEME.accent;
    ctx.beginPath();
    for (const { a, b } of hi) tracePath(ctx, a.x, a.y, b.x, b.y, false);
    ctx.stroke();

    ctx.fillStyle = THEME.accent;
    const as = Math.max(7, 9 / cam.k);
    for (const { a, b } of hi) {
      const mb = metrics.get(b.id);
      const rad = mb ? (mb.pill ? Math.min(mb.w, mb.h) / 2 : mb.r) : 6;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const ex = b.x - Math.cos(ang) * (rad + 2);
      const ey = b.y - Math.sin(ang) * (rad + 2);
      ctx.beginPath();
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - Math.cos(ang - 0.4) * as, ey - Math.sin(ang - 0.4) * as);
      ctx.lineTo(ex - Math.cos(ang + 0.4) * as, ey - Math.sin(ang + 0.4) * as);
      ctx.closePath();
      ctx.fill();
    }
  }

  /* Точки: режим облаков показывает компактные кольца и выделенные центры групп */
  scene.nodes.forEach((r) => {
    const m = metrics.get(r.id);
    const n = model.nodes.get(r.id);
    if (!m || !n || m.pill || r.a < 0.03 || !onScreen(r.x, r.y)) return;
    const color = colorOf(r.id);
    ctx.globalAlpha = r.a;
    if (mode === 'cloud') {
      const hub = n.kind === 'group';
      const rad = Math.max(m.r, 2.4 / cam.k);
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
      ctx.fillStyle = hub ? rgba(color, 0.12) : THEME.raised;
      ctx.fill();
      ctx.lineWidth = (hub ? 1.65 : 0.85) / cam.k;
      ctx.strokeStyle = rgba(color, hub ? 0.90 : 0.65);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(r.x, r.y, Math.max(hub ? rad * 0.38 : rad * 0.34, 1.0 / cam.k), 0, Math.PI * 2);
      ctx.fillStyle = rgba(color, hub ? 0.96 : 0.88);
      ctx.fill();
      if (hub && cam.k >= 0.25) {
        ctx.beginPath();
        ctx.arc(r.x, r.y, rad + 4, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(color, 0.24);
        ctx.lineWidth = 0.8 / cam.k;
        ctx.stroke();
      }
    } else {
      const size = m.r / 0.24;
      ctx.drawImage(spriteFor(color), r.x - size / 2, r.y - size / 2, size, size);
    }
  });
  ctx.globalAlpha = 1;

  /* кольца: выбранный, соседи, под курсором */
  const ring = (id: string, color: string, extra: number, width: number): void => {
    const r = rn(id);
    const m = metrics.get(id);
    if (!r || !m) return;
    ctx.lineWidth = width / cam.k;
    ctx.strokeStyle = color;
    ctx.beginPath();
    if (m.pill) {
      roundRect(ctx, r.x - m.w / 2 - extra, r.y - m.h / 2 - extra, m.w + extra * 2, m.h + extra * 2, m.h / 2 + extra);
    } else {
      ctx.arc(r.x, r.y, m.r + extra, 0, Math.PI * 2);
    }
    ctx.stroke();
  };
  neighborIds.forEach((id) => ring(id, rgba(model.shared.has(id) || model.shared.has(selectedId ?? '') ? THEME.thread : THEME.accent, 0.95), 3.5, 1.6));
  if (hoverId && hoverId !== selectedId) ring(hoverId, 'rgba(255,255,255,0.7)', 3, 1.4);
  if (selectedId) ring(selectedId, '#ffffff', 4.5, 2);

  /* значки «+» и «−» у точек, у которых есть дети */
  scene.nodes.forEach((r) => {
    const m = metrics.get(r.id);
    const n = model.nodes.get(r.id);
    if (!m || !n || m.pill || n.children.length === 0 || r.a < 0.4 || !onScreen(r.x, r.y)) return;
    if (mode === "cloud" && (n.kind === "group" || (cam.k < 0.55 && r.id !== hoverId && r.id !== selectedId))) return;
    const bc = badgeCenter(r, m);
    const open = expanded.has(r.id);
    ctx.globalAlpha = r.a;
    ctx.beginPath();
    ctx.arc(bc.x, bc.y, 4.6, 0, Math.PI * 2);
    ctx.fillStyle = THEME.raised;
    ctx.fill();
    ctx.lineWidth = 1 / cam.k;
    ctx.strokeStyle = colorOf(r.id);
    ctx.stroke();
    ctx.lineWidth = 1.2 / cam.k;
    ctx.strokeStyle = '#e6ebf2';
    ctx.beginPath();
    ctx.moveTo(bc.x - 2, bc.y);
    ctx.lineTo(bc.x + 2, bc.y);
    if (!open) {
      ctx.moveTo(bc.x, bc.y - 2);
      ctx.lineTo(bc.x, bc.y + 2);
    }
    ctx.stroke();
  });
  ctx.globalAlpha = 1;

  /* пилюли: корни и группы */
  const pills: Rect[] = [];
  scene.nodes.forEach((r) => {
    const m = metrics.get(r.id);
    const n = model.nodes.get(r.id);
    if (!m || !n || !m.pill || !onScreen(r.x, r.y, m.w * cam.k / 2 + 25)) return;
    const color = n.shared ? THEME.thread : colorOf(r.id);
    const isRoot = rootSet.has(r.id);
    const left = r.x - m.w / 2;
    const top = r.y - m.h / 2;
    ctx.globalAlpha = r.a;

    if (isRoot || n.shared) {
      ctx.shadowColor = rgba(color, 0.65);
      ctx.shadowBlur = 10;
    }
    roundRect(ctx, left, top, m.w, m.h, n.shared || isRoot ? 4 : 7);
    ctx.fillStyle = n.shared ? '#23151b' : 'rgba(21,26,33,0.97)';
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = (r.id === selectedId ? 2 : 1.2) / cam.k;
    ctx.strokeStyle = r.id === selectedId ? '#ffffff' : rgba(color, n.shared || expanded.has(r.id) ? 0.95 : 0.65);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(left + 15, r.y, isRoot ? 7 : 5.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    if (cam.k * m.fs >= 4.5) {
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.font = `${m.weight} ${m.fs}px ${FONT}`;
      ctx.fillStyle = THEME.text;
      ctx.fillText(m.text, left + 28, r.y + 0.5);
      if (n.children.length > 0) {
        ctx.textAlign = 'right';
        ctx.fillStyle = expanded.has(r.id) ? THEME.muted : color;
        ctx.fillText(expanded.has(r.id) ? '▾' : '▸', left + m.w - 12, r.y + 0.5);
      }
    }
    ctx.globalAlpha = 1;

    pills.push({ x: r.x * cam.k + cam.x - (m.w * cam.k) / 2, y: r.y * cam.k + cam.y - (m.h * cam.k) / 2, w: m.w * cam.k, h: m.h * cam.k });
  });
  ctx.restore();

  /* ───── экранный слой: подписи без перекрытий ───── */
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = `11px ${FONT}`;
  ctx.textBaseline = 'top';

  const placed: Rect[] = [...pills];
  const drawn = new Set<string>();

  const labelFor = (id: string, forced: boolean): void => {
    if (drawn.has(id)) return;
    const r = rn(id);
    const m = metrics.get(id);
    if (!r || !m || m.pill || r.a < 0.5) return;

    const sx = r.x * cam.k + cam.x;
    const sy = r.y * cam.k + cam.y;
    if (sx < -60 || sx > w + 60 || sy < -30 || sy > h + 30) return;

    const tw = textWidth(m.text, 11);
    const rad = Math.max(m.r * cam.k, 3);
    let rect: Rect;
    if (mode === 'tree' || model.nodes.get(id)?.kind === 'group') {
      rect = { x: sx - tw / 2 - 2, y: sy + rad + 3, w: tw + 4, h: 14 };
    } else {
      // подпись уходит от центра своего облака
      const parentId = model.nodes.get(id)?.parent;
      const parent = parentId ? rn(parentId) : undefined;
      const cx = parent ? parent.x * cam.k + cam.x : sx;
      rect =
        sx >= cx
          ? { x: sx + rad + 4, y: sy - 7, w: tw + 4, h: 14 }
          : { x: sx - rad - 4 - tw - 4, y: sy - 7, w: tw + 4, h: 14 };
    }
    if (!forced && overlaps(rect, placed)) {
      if (mode !== 'cloud' || model.nodes.get(id)?.kind !== 'group') return;
      // Название группы важнее подписи отдельной точки, пробуем соседнюю сторону
      const candidates = [
        { ...rect, y: sy - rad - 17 },
        { ...rect, x: sx + rad + 4, y: sy - 7 },
        { ...rect, x: sx - rad - tw - 8, y: sy - 7 },
      ];
      const next = candidates.find((candidate) => !overlaps(candidate, placed));
      if (!next) return;
      rect = next;
    }

    placed.push(rect);
    drawn.add(id);
    ctx.textAlign = 'left';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(14,17,21,0.95)';
    ctx.strokeText(m.text, rect.x + 2, rect.y + 1);
    ctx.fillStyle = forced ? '#ffffff' : model.nodes.get(id)?.kind === "group" ? colorOf(id) : '#aeb8c4';
    ctx.fillText(m.text, rect.x + 2, rect.y + 1);
  };

  if (selectedId) labelFor(selectedId, true);
  if (hoverId) labelFor(hoverId, true);
  neighborIds.forEach((id) => labelFor(id, true));

  // При отдалении сохраняем читаемые названия дел и общих сущностей
  if (cam.k < 0.65) {
    const important = [...model.roots, ...model.shared.keys()];
    ctx.font = `600 11px ${FONT}`;
    for (const id of new Set(important)) {
      const r = rn(id);
      const m = metrics.get(id);
      if (!r || !m || r.a < 0.5) continue;
      const sx = r.x * cam.k + cam.x;
      const sy = r.y * cam.k + cam.y;
      if (sx < -120 || sx > w + 120 || sy < -20 || sy > h + 20) continue;
      const tw = textWidth(m.text, 11, 600);
      const rect = { x: sx - tw / 2 - 3, y: sy + m.h * cam.k / 2 + 3, w: tw + 6, h: 14 };
      if (overlaps(rect, placed) && id !== selectedId) continue;
      placed.push(rect);
      ctx.fillStyle = 'rgba(14,17,21,0.95)';
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.fillStyle = model.shared.has(id) ? THEME.thread : THEME.text;
      ctx.textAlign = 'left';
      ctx.fillText(m.text, rect.x + 3, rect.y + 1);
    }
    // Названия раскрытых групп остаются видимыми даже если текст внутри пилюли мелкий
    ctx.font = `600 10px ${FONT}`;
    for (const [id, r] of scene.nodes) {
      const n = model.nodes.get(id);
      const m = metrics.get(id);
      if (n?.kind !== 'group' || !m || !m.pill || r.a < 0.5 || cam.k * m.fs >= 6) continue;
      const sx = r.x * cam.k + cam.x;
      const sy = r.y * cam.k + cam.y;
      if (sx < -120 || sx > w + 120 || sy < -20 || sy > h + 20) continue;
      const text = m.text;
      const tw = textWidth(text, 10, 600);
      const rect = { x: sx - tw / 2 - 3, y: sy + m.h * cam.k / 2 + 3, w: tw + 6, h: 13 };
      if (overlaps(rect, placed)) continue;
      placed.push(rect);
      ctx.fillStyle = 'rgba(14,17,21,0.90)';
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
      ctx.fillStyle = rgba(colorOf(id), 0.9);
      ctx.textAlign = 'left';
      ctx.fillText(text, rect.x + 3, rect.y + 1);
    }
    ctx.font = `11px ${FONT}`;
  }

  if (mode === "cloud") {
    for (const id of layout.labelOrder) if (model.nodes.get(id)?.kind === "group") labelFor(id, false);
  }

  if (cam.k >= (mode === "cloud" ? 0.65 : 0.3)) {
    let budget = mode === "cloud" ? (cam.k < 1 ? 80 : 180) : cam.k < 0.45 ? 90 : cam.k < 0.75 ? 180 : 320;
    for (const id of layout.labelOrder) {
      if (budget <= 0) break;
      if (drawn.has(id)) continue;
      if (cam.k < 0.45 && (model.adj.get(id)?.length ?? 0) < 2) continue;
      labelFor(id, false);
      budget--;
    }
  }

  /* названия связей на подсвеченных рёбрах */
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 10px ${FONT}`;
  let count = 0;
  for (const { e, a, b } of hi) {
    if (!e.label || count > 24) continue;
    const mx = ((a.x + b.x) / 2) * cam.k + cam.x;
    const my = ((a.y + b.y) / 2) * cam.k + cam.y;
    const tw = textWidth(e.label, 10, 600);
    const rect = { x: mx - tw / 2 - 5, y: my - 8, w: tw + 10, h: 16 };
    if (overlaps(rect, placed)) continue;
    placed.push(rect);
    roundRect(ctx, rect.x, rect.y, rect.w, rect.h, 5);
    ctx.fillStyle = 'rgba(21,26,33,0.92)';
    ctx.fill();
    ctx.strokeStyle = rgba(THEME.accent, 0.6);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = THEME.accent;
    ctx.fillText(e.label, mx, my + 0.5);
    count++;
  }

  const sel = selectedId ? rn(selectedId) : undefined;
  return {
    selected: sel && sel.a > 0.4 ? { x: sel.x * cam.k + cam.x, y: sel.y * cam.k + cam.y } : null,
  };
}
