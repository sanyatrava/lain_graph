import type { Model, Point } from '../types';
import type { Metrics } from './metrics';

const H_GAP = 14; // зазор между обычными соседями
const BRANCH_GAP = 46; // зазор рядом с «крупными» узлами
const V_GAP = 52; // зазор между родителем и детьми
const ROW_GAP = 16; // зазор между рядами
const ROW_MAX = 760; // ширина ряда листьев
const ROW_MAX_BRANCH = 2600; // ширина ряда крупных веток
const CLUSTER_GAP = 220; // зазор между стволами связанных доменов

interface Row {
  kids: string[];
  w: number;
  h: number;
  branch: boolean;
}

interface Info {
  sw: number;
  sh: number;
  rows: Row[];
}

/**
 * «Древо»: корень сверху, вниз расходятся группы, под ними их узлы, под узлами их дети.
 * Крупные ветки стоят рядом друг с другом, листья переносятся рядами.
 * Связанные домены получают свой ствол правее основного.
 */
export function layoutTree(
  model: Model,
  kids: Map<string, string[]>,
  metrics: Map<string, Metrics>
): Map<string, Point> {
  const pos = new Map<string, Point>();
  let right = 0;
  let first = true;

  for (const root of model.roots) {
    const info = new Map<string, Info>();
    const box = (id: string): Metrics => metrics.get(id)!;
    // «крупный» узел определяется по модели, а не по текущему раскрытию:
    // иначе при раскрытии менялись бы зазоры и переносы рядов, и соседи прыгали бы
    const isBranch = (id: string) => (model.nodes.get(id)?.children.length ?? 0) > 0;
    const gap = (a: string, b: string) => (isBranch(a) || isBranch(b) ? BRANCH_GAP : H_GAP);

    const measure = (id: string) => {
      const b = box(id);
      // порядок детей никогда не меняется: раскрытие не перемешивает узлы
      const list = kids.get(id) ?? [];
      list.forEach(measure);

      const rows: Row[] = [];
      let cur: Row = { kids: [], w: 0, h: 0, branch: false };
      for (const k of list) {
        const ki = info.get(k)!;
        const kb = isBranch(k);
        const prev = cur.kids[cur.kids.length - 1];
        const limit = cur.branch || kb ? ROW_MAX_BRANCH : ROW_MAX;
        if (cur.kids.length > 0 && cur.w + gap(prev, k) + ki.sw > limit) {
          rows.push(cur);
          cur = { kids: [], w: 0, h: 0, branch: false };
        }
        const last = cur.kids[cur.kids.length - 1];
        cur.w += (last !== undefined ? gap(last, k) : 0) + ki.sw;
        cur.h = Math.max(cur.h, ki.sh);
        cur.branch = cur.branch || kb;
        cur.kids.push(k);
      }
      if (cur.kids.length > 0) rows.push(cur);

      const blockW = rows.reduce((m, r) => Math.max(m, r.w), 0);
      const blockH = rows.reduce((s, r) => s + r.h, 0) + Math.max(rows.length - 1, 0) * ROW_GAP;
      info.set(id, {
        sw: Math.max(b.w, blockW),
        sh: b.h + (rows.length > 0 ? V_GAP + blockH : 0),
        rows,
      });
    };
    measure(root);

    const place = (id: string, cx: number, top: number) => {
      const b = box(id);
      const inf = info.get(id)!;
      pos.set(id, { x: cx, y: top + b.cy });
      let rowTop = top + b.h + V_GAP;
      for (const r of inf.rows) {
        let cursor = cx - r.w / 2;
        r.kids.forEach((k, i) => {
          const sw = info.get(k)!.sw;
          place(k, cursor + sw / 2, rowTop);
          cursor += sw + (i < r.kids.length - 1 ? gap(k, r.kids[i + 1]) : 0);
        });
        rowTop += r.h + ROW_GAP;
      }
    };

    const sw = info.get(root)!.sw;
    const cx = first ? 0 : right + CLUSTER_GAP + sw / 2;
    place(root, cx, 0);
    right = cx + sw / 2;
    first = false;
  }

  return pos;
}