import type { Bounds } from '../types';

export interface Camera {
  x: number;
  y: number;
  k: number;
}

export interface CamAnim {
  from: Camera;
  to: Camera;
  t0: number;
  dur: number;
}

export const MIN_ZOOM = 0.04;
export const MAX_ZOOM = 6;

export const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));

/** Камера, при которой граница целиком помещается в экран */
export function fitCamera(b: Bounds, w: number, h: number, pad = 70): Camera {
  const bw = Math.max(1, b.maxX - b.minX);
  const bh = Math.max(1, b.maxY - b.minY);
  pad = Math.min(pad, Math.max(12, Math.min(w, h) * 0.13));
  const k = clamp(Math.min((w - pad * 2) / bw, (h - pad * 2) / bh, 1.4), MIN_ZOOM, MAX_ZOOM);
  return { k, x: w / 2 - ((b.minX + b.maxX) / 2) * k, y: h / 2 - ((b.minY + b.maxY) / 2) * k };
}

/** Камера с узлом в центре экрана */
export function centerCamera(px: number, py: number, k: number, w: number, h: number): Camera {
  return { k, x: w / 2 - px * k, y: h / 2 - py * k };
}

export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/** Возвращает true, пока анимация идёт */
export function stepCamera(cam: Camera, anim: CamAnim | null, now: number): { active: boolean; done: boolean } {
  if (!anim) return { active: false, done: false };
  const t = Math.min(1, (now - anim.t0) / anim.dur);
  const s = easeInOut(t);
  cam.k = anim.from.k + (anim.to.k - anim.from.k) * s;
  cam.x = anim.from.x + (anim.to.x - anim.from.x) * s;
  cam.y = anim.from.y + (anim.to.y - anim.from.y) * s;
  return { active: true, done: t >= 1 };
}