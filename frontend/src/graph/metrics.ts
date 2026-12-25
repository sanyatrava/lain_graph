import type { MNode } from '../types';
import { FONT } from '../theme';
import { cleanLabel, shorten } from './labels';

export interface Metrics {
  /** «Пилюля» (корень и группы) или точка */
  pill: boolean;
  /** Размер вместе с подписью, нужен раскладке */
  w: number;
  h: number;
  /** Смещение центра узла от верха блока */
  cy: number;
  /** Радиус точки */
  r: number;
  text: string;
  fs: number;
  weight: number;
}

let measureCtx: CanvasRenderingContext2D | null = null;

export function textWidth(text: string, size: number, weight = 400): number {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * size * 0.6;
  measureCtx.font = `${weight} ${size}px ${FONT}`;
  return measureCtx.measureText(text).width;
}

export function nodeMetrics(n: MNode, isRoot: boolean): Metrics {
  if (isRoot) {
    const text = shorten(cleanLabel(n.label), 28);
    const tw = textWidth(text, 14, 700);
    return { pill: true, w: tw + 52, h: 36, cy: 18, r: 18, text, fs: 14, weight: 700 };
  }

  if (n.shared) {
    const text = `${shorten(cleanLabel(n.label), 30)} [${n.shared.length}]`;
    const tw = textWidth(text, 13, 600);
    return { pill: true, w: tw + 48, h: 30, cy: 15, r: 15, text, fs: 13, weight: 600 };
  }

  if (n.kind === 'group') {
    const text = `${n.label} · ${n.count}`;
    const tw = textWidth(text, 12, 600);
    return { pill: true, w: tw + 48, h: 28, cy: 14, r: 14, text, fs: 12, weight: 600 };
  }

  const text = shorten(cleanLabel(n.label), 22);
  // чем больше у узла детей, тем крупнее точка
  const r = n.children.length > 0 ? 6.5 + Math.min(5.5, Math.log2(1 + n.children.length) * 1.4) : 6;
  const tw = textWidth(text, 11);
  return { pill: false, w: Math.max(tw, 2 * r) + 10, h: 2 * r + 20, cy: r, r, text, fs: 11, weight: 400 };
}