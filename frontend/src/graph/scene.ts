import type { Model, Point } from '../types';
import type { LayoutResult } from './layout';

const DRIFT_MAX_NODES = 420;
export const SETTLE_MS = 440;
const FADE_MS = 180;

export interface RNode {
  id: string;
  x: number;
  y: number;
  tx: number;
  ty: number;
  a: number;
  vis: boolean;
  ph: number;
  amp: number;
  fromX: number;
  fromY: number;
  fromAlpha: number;
}

/** Плавное торможение с точным достижением цели за отведённое время */
function ease(t: number): number {
  return 1 - (1 - t) ** 3;
}

/**
 * Раскладка уже рассчитала места без пересечений
 * Двигаемся к ним по времени, а не ждём остывания второй симуляции
 */
export class Scene {
  nodes = new Map<string, RNode>();
  private started: number | null = null;
  private running = false;
  private duration = SETTLE_MS;
  private drift = false;
  private lastDrift = 0;
  private settledAt = 0;

  clear(): void {
    this.running = false;
    this.started = null;
    this.drift = false;
    this.nodes.clear();
  }

  retarget(model: Model, layout: LayoutResult, cloud = false, reducedMotion = false): void {
    const { pos, visible } = layout;
    const initial = this.nodes.size === 0;
    this.started = null;
    this.duration = reducedMotion ? 0 : initial ? 180 : SETTLE_MS;
    this.running = true;
    this.drift = !reducedMotion && visible.size <= DRIFT_MAX_NODES;
    const roots = new Set(model.roots);

    for (const id of visible) {
      const target = pos.get(id);
      const n = model.nodes.get(id);
      if (!target || !n) continue;
      const amp = roots.has(id) ? 0.35 : n.shared ? 0.6 : cloud ? 1.0 : 0.7;
      const current = this.nodes.get(id);
      if (current) {
        // При повторном раскрытии продолжаем из текущего положения без скачка
        Object.assign(current, { fromX: current.x, fromY: current.y, fromAlpha: current.a, tx: target.x, ty: target.y, vis: true, amp });
      } else {
        const from = initial ? target : this.spawnPoint(model, id, pos) ?? target;
        const dx = from.x - target.x;
        const dy = from.y - target.y;
        const shift = Math.min(1, 22 / Math.max(1, Math.hypot(dx, dy)));
        const x = target.x + dx * shift;
        const y = target.y + dy * shift;
        this.nodes.set(id, { id, x, y, tx: target.x, ty: target.y, a: 0, vis: true, amp, ph: this.seed(id), fromX: x, fromY: y, fromAlpha: 0 });
      }
    }

    for (const [id, n] of this.nodes) {
      if (visible.has(id)) continue;
      const parent = this.spawnPoint(model, id, pos) ?? n;
      const dx = parent.x - n.x, dy = parent.y - n.y;
      const shift = Math.min(1, 24 / Math.max(1, Math.hypot(dx, dy)));
      Object.assign(n, { fromX: n.x, fromY: n.y, fromAlpha: n.a, tx: n.x + dx * shift, ty: n.y + dy * shift, vis: false });
    }
  }

  step(now: number): boolean {
    if (this.running) {
      if (this.started === null) this.started = now;
      const elapsed = Math.max(0, now - this.started);
      const t = this.duration ? Math.min(1, elapsed / this.duration) : 1;
      const fade = this.duration ? Math.min(1, elapsed / FADE_MS) : 1;
      const e = ease(t);
      for (const [id, n] of this.nodes) {
        n.x = n.fromX + (n.tx - n.fromX) * e;
        n.y = n.fromY + (n.ty - n.fromY) * e;
        n.a = n.fromAlpha + ((n.vis ? 1 : 0) - n.fromAlpha) * ease(fade);
        if (!n.vis && fade === 1) this.nodes.delete(id);
      }
      if (t === 1) {
        this.running = false;
        this.settledAt = now;
      }
      return true;
    }

    // Едва заметное движение после остановки, включая общие сущности
    if (this.drift && now - this.lastDrift >= 40) {
      this.lastDrift = now;
      const t = now / 1000;
      const fade = Math.min(1, (now - this.settledAt) / 350);
      for (const n of this.nodes.values()) {
        n.x = n.tx + Math.sin(t * 0.68 + n.ph) * n.amp * fade;
        n.y = n.ty + Math.cos(t * 0.54 + n.ph) * n.amp * fade;
      }
      return true;
    }
    return false;
  }

  private spawnPoint(model: Model, id: string, layout: Map<string, Point>): Point | null {
    let current = model.nodes.get(id)?.parent ?? null;
    const guard = new Set<string>();
    while (current && !guard.has(current)) {
      guard.add(current);
      const node = this.nodes.get(current);
      if (node) return node;
      const target = layout.get(current);
      if (target) return target;
      current = model.nodes.get(current)?.parent ?? null;
    }
    return null;
  }

  private seed(value: string): number {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
    return ((hash >>> 0) / 4294967295) * Math.PI * 2;
  }
}
