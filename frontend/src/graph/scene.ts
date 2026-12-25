import type { Model, Point } from '../types';

const SPRING_K = 0.075; // жёсткость пружины
const SPRING_DAMP = 0.82; // затухание
const FADE = 0.15; // скорость появления и исчезновения
const DRIFT_MAX_NODES = 700; // при большем числе узлов лёгкое покачивание отключается
const MAX_V = 18;

export interface RNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  /** Прозрачность: 0 скрыт, 1 виден */
  a: number;
  vis: boolean;
  /** Родитель: дети тянутся за ним, поэтому облако двигается целиком и с запаздыванием */
  parent: string | null;
  /** Параметры лёгкого покачивания */
  ph: number;
  freq: number;
  amp: number;
  /** Насколько узел «лёгкий»: листья реагируют на движение сильнее, чем крупные узлы */
  light: number;
  /** Примерный радиус тела для локального раздвижения соседей */
  size: number;
}

/**
 * Анимированные позиции узлов. Раскладка задаёт цели, сцена подводит к ним узлы мягкими пружинами.
 * Дети следуют за родителем с запаздыванием, а в покое узлы чуть покачиваются, как облачка.
 * Новые узлы вылетают из родителя, свёрнутые уезжают в него и гаснут.
 */
export class Scene {
  nodes = new Map<string, RNode>();
  private drift = false;

  clear(): void {
    this.nodes.clear();
  }

  retarget(model: Model, layout: Map<string, Point>, visible: Set<string>, cloud = false): void {
    this.drift = cloud && visible.size <= DRIFT_MAX_NODES;

    for (const id of visible) {
      const t = layout.get(id);
      if (!t) continue;
      const n = model.nodes.get(id);
      const parent = n?.parent ?? null;
      const isRoot = parent === null;
      const hub = !!n && (n.kind === 'group' || n.children.length > 0);
      const size = isRoot ? 34 : n?.kind === 'group' ? 23 : n?.children.length ? 17 : 10;

      const existing = this.nodes.get(id);
      if (existing) {
        existing.tx = t.x;
        existing.ty = t.y;
        existing.vis = true;
        existing.parent = parent;
        existing.size = size;
        continue;
      }
      const from = this.spawnPoint(model, id, layout) ?? t;
      this.nodes.set(id, {
        id,
        x: from.x,
        y: from.y,
        vx: 0,
        vy: 0,
        tx: t.x,
        ty: t.y,
        a: 0,
        vis: true,
        parent,
        ph: Math.random() * Math.PI * 2,
        freq: 0.55 + Math.random() * 0.5,
        amp: isRoot ? 0 : hub ? 0.65 : 1.1,
        light: isRoot ? 0.15 : hub ? 0.45 : 1,
        size,
      });
    }

    this.nodes.forEach((r, id) => {
      if (visible.has(id)) return;
      r.vis = false;
      const target = this.nearestVisibleTarget(model, id, visible, layout);
      if (target) {
        r.tx = target.x;
        r.ty = target.y;
      }
    });
  }

  /** Лёгкий толчок всем узлам (например, при перетаскивании холста): узлы чуть отстают и возвращаются */
  impulse(dx: number, dy: number): void {
    this.nodes.forEach((r) => {
      r.vx = Math.max(-MAX_V, Math.min(MAX_V, r.vx - dx * 0.2 * r.light));
      r.vy = Math.max(-MAX_V, Math.min(MAX_V, r.vy - dy * 0.2 * r.light));
    });
  }

  /** Откуда вылетает новый узел: текущая позиция ближайшего предка */
  private spawnPoint(model: Model, id: string, layout: Map<string, Point>): Point | null {
    let cur = model.nodes.get(id)?.parent ?? null;
    const guard = new Set<string>();
    while (cur && !guard.has(cur)) {
      guard.add(cur);
      const r = this.nodes.get(cur);
      if (r) return { x: r.x, y: r.y };
      const t = layout.get(cur);
      if (t) return t;
      cur = model.nodes.get(cur)?.parent ?? null;
    }
    return null;
  }

  private nearestVisibleTarget(
    model: Model,
    id: string,
    visible: Set<string>,
    layout: Map<string, Point>
  ): Point | null {
    let cur = model.nodes.get(id)?.parent ?? null;
    const guard = new Set<string>();
    while (cur && !guard.has(cur)) {
      guard.add(cur);
      if (visible.has(cur)) return layout.get(cur) ?? null;
      cur = model.nodes.get(cur)?.parent ?? null;
    }
    return null;
  }

  /** Один шаг анимации. Возвращает true, пока что-то движется (в том числе покачивание) */
  step(now: number): boolean {
    const t = now / 1000;
    let active = false;

    const visible = [...this.nodes.values()].filter((node) => node.vis && node.a > 0.25);
    if (this.drift && visible.length <= 360) {
      for (let i = 0; i < visible.length; i++) {
        const a = visible[i];
        for (let j = i + 1; j < visible.length; j++) {
          const b = visible[j];
          if (!a.parent || a.parent !== b.parent) continue;
          let dx = b.x - a.x;
          let dy = b.y - a.y;
          let distance = Math.hypot(dx, dy);
          if (distance < 0.01) {
            dx = Math.cos((i + 1) * 2.1);
            dy = Math.sin((j + 1) * 1.7);
            distance = 1;
          }
          const minimum = Math.min(a.size + b.size + 2, Math.hypot(a.tx - b.tx, a.ty - b.ty));
          if (distance >= minimum) continue;
          const push = Math.min(1.8, (minimum - distance) * 0.035);
          const nx = dx / distance;
          const ny = dy / distance;
          a.vx -= nx * push * a.light;
          a.vy -= ny * push * a.light;
          b.vx += nx * push * b.light;
          b.vy += ny * push * b.light;
          active = true;
        }
      }
    }

    // Map хранит родителей раньше детей, поэтому родитель уже обновлён к моменту ребёнка
    this.nodes.forEach((r, id) => {
      const p = r.parent ? this.nodes.get(r.parent) : undefined;
      let gx = p ? p.x + (r.tx - p.tx) : r.tx;
      let gy = p ? p.y + (r.ty - p.ty) : r.ty;
      if (this.drift && r.vis) {
        gx += Math.sin(t * r.freq + r.ph) * r.amp;
        gy += Math.cos(t * r.freq * 0.83 + r.ph * 1.3) * r.amp;
      }

      const dx = gx - r.x;
      const dy = gy - r.y;
      r.vx = Math.max(-MAX_V, Math.min(MAX_V, (r.vx + dx * SPRING_K) * SPRING_DAMP));
      r.vy = Math.max(-MAX_V, Math.min(MAX_V, (r.vy + dy * SPRING_K) * SPRING_DAMP));
      r.x += r.vx;
      r.y += r.vy;

      const target = r.vis ? 1 : 0;
      r.a += (target - r.a) * FADE;

      if (!r.vis && r.a < 0.02) {
        this.nodes.delete(id);
        active = true;
        return;
      }
      if (
        (this.drift && r.vis) ||
        Math.abs(dx) > 0.2 ||
        Math.abs(dy) > 0.2 ||
        Math.abs(r.vx) > 0.05 ||
        Math.abs(r.vy) > 0.05 ||
        Math.abs(target - r.a) > 0.01
      ) {
        active = true;
      }
    });
    return active;
  }
}
