import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type Force,
  type Simulation,
  type SimulationLinkDatum,
} from 'd3-force';
import type { Model, Point } from '../types';
import type { LayoutResult } from './layout';

const FADE = 0.2; // скорость появления и исчезновения
const MAX_V = 32; // максимальная скорость за тик
const DRIFT_MAX_NODES = 420;
const SETTLE_ALPHA = 0.006;

export interface RNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  a: number;
  vis: boolean;
  parent: string | null;
  ph: number;
  amp: number;
  size: number;
  strength: number;
  restX: number;
  restY: number;
}

interface ForceLink extends SimulationLinkDatum<RNode> {
  distance: number;
  strength: number;
}

/** Якоря удерживают форму ветки даже в конце остывания симуляции */
function anchorForce(): Force<RNode, ForceLink> {
  let nodes: RNode[] = [];
  const force = (alpha: number) => {
    for (const n of nodes) {
      const strength = n.strength * Math.max(alpha, 0.18);
      n.vx += (n.tx - n.x) * strength;
      n.vy += (n.ty - n.y) * strength;
    }
  };
  force.initialize = (next: RNode[]) => { nodes = next; };
  return force;
}

/** Ограничиваем скорость до интеграции d3-force, включая импульс столкновения */
function limitForce(): Force<RNode, ForceLink> {
  let nodes: RNode[] = [];
  const force = () => {
    for (const n of nodes) {
      const speed = Math.hypot(n.vx, n.vy);
      if (speed > MAX_V) {
        n.vx *= MAX_V / speed;
        n.vy *= MAX_V / speed;
      }
    }
  };
  force.initialize = (next: RNode[]) => { nodes = next; };
  return force;
}

/**
 * Раскладка определяет геометрию, d3-force отвечает за движение
 * Длина каждой связи соответствует её расстоянию в раскладке
 */
export class Scene {
  nodes = new Map<string, RNode>();
  private simulation: Simulation<RNode, ForceLink> | null = null;
  private running = false;
  private drift = false;
  private lastDrift = 0;

  clear(): void {
    this.simulation?.stop();
    this.simulation = null;
    this.running = false;
    this.drift = false;
    this.nodes.clear();
  }

  retarget(model: Model, layout: LayoutResult, cloud = false): void {
    const { pos, visible, metrics } = layout;
    const initial = this.nodes.size === 0;
    this.drift = visible.size <= DRIFT_MAX_NODES;
    const roots = new Set(model.roots);

    for (const id of visible) {
      const target = pos.get(id);
      const node = model.nodes.get(id);
      const m = metrics.get(id);
      if (!target || !node || !m) continue;

      const parent = node.parent;
      const isRoot = roots.has(id);
      const size = m.pill ? m.h / 2 + 3 : m.r + 3;
      const strength = isRoot || node.shared ? 0.84 : m.pill ? 0.68 : 0.55;
      const amp = isRoot ? 0.4 : node.shared ? 0.65 : cloud ? 1.4 : 0.8;
      const existing = this.nodes.get(id);

      if (existing) {
        Object.assign(existing, { tx: target.x, ty: target.y, vis: true, parent, size, strength, amp });
        existing.vx *= 0.25;
        existing.vy *= 0.25;
        continue;
      }

      // Новые узлы появляются рядом со своим местом, без общей кучи у родителя
      const from = initial ? target : this.spawnPoint(model, id, pos) ?? target;
      const dx = from.x - target.x;
      const dy = from.y - target.y;
      const shift = Math.min(1, 24 / Math.max(1, Math.hypot(dx, dy)));
      const x = target.x + dx * shift;
      const y = target.y + dy * shift;
      this.nodes.set(id, {
        id, x, y, vx: 0, vy: 0, tx: target.x, ty: target.y,
        a: 0, vis: true, parent, ph: this.seed(id), amp, size, strength, restX: x, restY: y,
      });
    }

    // Исчезающие узлы больше не участвуют в силах и не толкают открытые ветки
    this.nodes.forEach((node, id) => {
      if (visible.has(id)) return;
      node.vis = false;
      node.vx = 0;
      node.vy = 0;
      const target = this.nearestVisibleTarget(model, id, visible, pos);
      if (target) { node.tx = target.x; node.ty = target.y; }
    });

    this.rebuildSimulation(model);
  }

  step(now: number): boolean {
    let active = false;
    const sim = this.simulation;
    if (sim && this.running) {
      sim.tick(sim.alpha() > 0.15 ? 2 : 1);
      active = true;
      if (sim.alpha() <= SETTLE_ALPHA && sim.nodes().every((n) => Math.hypot(n.vx, n.vy) < 0.12)) {
        this.running = false;
        for (const n of sim.nodes()) {
          n.restX = n.x;
          n.restY = n.y;
          n.vx = 0;
          n.vy = 0;
        }
      }
    }

    // После стабилизации остаётся только тихое покачивание около итоговых точек
    if (!this.running && this.drift && now - this.lastDrift >= 32) {
      this.lastDrift = now;
      const t = now / 1000;
      for (const n of this.nodes.values()) {
        if (!n.vis) continue;
        n.x = n.restX + Math.sin(t * 0.7 + n.ph) * n.amp;
        n.y = n.restY + Math.cos(t * 0.57 + n.ph) * n.amp;
      }
      active = true;
    }

    for (const n of this.nodes.values()) {
      if (!n.vis) {
        n.x += (n.tx - n.x) * 0.2;
        n.y += (n.ty - n.y) * 0.2;
      }
      const target = n.vis ? 1 : 0;
      if (Math.abs(target - n.a) > 0.01) {
        n.a += (target - n.a) * FADE;
        active = true;
      } else {
        n.a = target;
      }
      if (!n.vis && n.a < 0.02) {
        this.nodes.delete(n.id);
        active = true;
      }
    }
    return active;
  }

  private rebuildSimulation(model: Model): void {
    const nodes = [...this.nodes.values()].filter((n) => n.vis);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const links: ForceLink[] = [];
    const seen = new Set<string>();

    const add = (from: string, to: string, strength: number): void => {
      const a = byId.get(from);
      const b = byId.get(to);
      if (!a || !b || a === b) return;
      const key = JSON.stringify([from, to].sort());
      if (seen.has(key)) return;
      seen.add(key);
      links.push({
        source: a,
        target: b,
        distance: Math.max(1, Math.hypot(a.tx - b.tx, a.ty - b.ty)),
        strength,
      });
    };

    for (const e of model.structure) add(e.from, e.to, 0.10);
    for (const e of model.threads) add(e.from, e.to, 0.035);
    for (const e of model.bridges) add(e.from, e.to, 0.025);

    this.simulation?.stop();
    this.simulation = forceSimulation<RNode, ForceLink>(nodes)
      .velocityDecay(0.57)
      .alphaDecay(0.075)
      .alphaMin(SETTLE_ALPHA)
      .alpha(nodes.length ? 0.85 : 0)
      .force('anchor', anchorForce())
      .force('link', forceLink<RNode, ForceLink>(links).distance((l) => l.distance).strength((l) => l.strength))
      .force('charge', forceManyBody<RNode>().strength((n) => n.size > 16 ? -22 : -12).distanceMax(150))
      .force('collide', forceCollide<RNode>().radius((n) => n.size).strength(0.5).iterations(1))
      .force('limit', limitForce())
      .stop();
    this.running = nodes.length > 0;
  }

  private spawnPoint(model: Model, id: string, layout: Map<string, Point>): Point | null {
    let current = model.nodes.get(id)?.parent ?? null;
    const guard = new Set<string>();
    while (current && !guard.has(current)) {
      guard.add(current);
      const node = this.nodes.get(current);
      if (node) return { x: node.x, y: node.y };
      const target = layout.get(current);
      if (target) return target;
      current = model.nodes.get(current)?.parent ?? null;
    }
    return null;
  }

  private nearestVisibleTarget(model: Model, id: string, visible: Set<string>, layout: Map<string, Point>): Point | null {
    let current = model.nodes.get(id)?.parent ?? null;
    const guard = new Set<string>();
    while (current && !guard.has(current)) {
      guard.add(current);
      if (visible.has(current)) return layout.get(current) ?? null;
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
