import type { LayoutMode, MNode } from '../types';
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
const widths = new Map<string, number>();
const CLOUD_GROUPS: Record<string, string> = { ip: "IP", mx: "MX", ns: "DNS / NS", security: "SPF", service: "Сервисы", domain: "Домены", subdomain: "Поддомены", redirect: "Редиректы", dev: "DEV", stale: "Архив", prefix: "Сети", asn: "ASN", org: "ORG", email: "EMAIL", geo: "GEO" };

export function textWidth(text: string, size: number, weight = 400): number {
  const key = size + ":" + weight + ":" + text;
  const cached = widths.get(key);
  if (cached !== undefined) return cached;
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * size * 0.6;
  measureCtx.font = `${weight} ${size}px ${FONT}`;
  const w = measureCtx.measureText(text).width;
  if (widths.size >= 12000) widths.clear();
  widths.set(key, w);
  return w;
}

export function nodeMetrics(n: MNode, isRoot: boolean, mode: LayoutMode = "tree"): Metrics {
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

  if (mode === 'cloud' && n.kind === 'group') {
    const text = (CLOUD_GROUPS[n.group] ?? n.label) + ' [' + n.count + ']';
    const r = 11 + Math.min(5, Math.log2(n.count + 1));
    return { pill: false, w: r * 2 + 8, h: r * 2 + 8, cy: r, r, text, fs: 11, weight: 600 };
  }

  if (n.kind === 'group') {
    const text = `${n.label} · ${n.count}`;
    const tw = textWidth(text, 12, 600);
    return { pill: true, w: tw + 48, h: 28, cy: 14, r: 14, text, fs: 12, weight: 600 };
  }

  const text = shorten(cleanLabel(n.label), 22);
  // чем больше у узла детей, тем крупнее точка
  const r = n.children.length > 0 ? 6.5 + Math.min(5.5, Math.log2(1 + n.children.length) * 1.4) : 6;
  if (mode === 'cloud') {
    const dot = n.children.length ? 7 : 5;
    return { pill: false, w: dot * 2 + 8, h: dot * 2 + 8, cy: dot, r: dot, text, fs: 11, weight: 400 };
  }
  const tw = textWidth(text, 11);
  return { pill: false, w: Math.max(tw, 2 * r) + 10, h: 2 * r + 20, cy: r, r, text, fs: 11, weight: 400 };
}