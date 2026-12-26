import type { Model, Point } from '../types';
import type { Metrics } from './metrics';

const NODE_GAP = 32; // место для линий между уровнями
const ROW_GAP = 18; // зазор между соседними ветками
const LEAF_GAP = 12; // зазор внутри группы листьев

interface Row {
  ids: string[];
  w: number;
  h: number;
}

interface Info {
  w: number;
  h: number;
  rows: Row[];
}

/**
 * Ветки растут горизонтально, каждая получает свой ряд
 * Большие группы конечных узлов укладываются компактными блоками
 */
export function layoutTree(
  model: Model,
  kids: Map<string, string[]>,
  metrics: Map<string, Metrics>
): Map<string, Point> {
  const pos = new Map<string, Point>();
  const info = new Map<string, Info>();

  const measure = (id: string): Info => {
    const node = metrics.get(id)!;
    const children = kids.get(id) ?? [];
    children.forEach(measure);

    const rows: Row[] = [];
    let leaves: string[] = [];
    const row = (ids: string[]): Row => ({
      ids,
      w: ids.reduce((sum, child) => sum + info.get(child)!.w, 0) + (ids.length - 1) * LEAF_GAP,
      h: Math.max(...ids.map((child) => info.get(child)!.h)),
    });
    const flush = () => {
      if (!leaves.length) return;
      const avgW = leaves.reduce((sum, child) => sum + info.get(child)!.w, 0) / leaves.length;
      const avgH = leaves.reduce((sum, child) => sum + info.get(child)!.h, 0) / leaves.length;
      const cols = leaves.length < 5 ? 1 : Math.min(4, Math.max(2, Math.ceil(Math.sqrt(leaves.length * avgH / avgW))));
      for (let i = 0; i < leaves.length; i += cols) rows.push(row(leaves.slice(i, i + cols)));
      leaves = [];
    };
    for (const child of children) {
      // Свернутые ветки тоже сохраняют свой отдельный ряд
      if (model.nodes.get(child)!.children.length || metrics.get(child)!.pill) {
        flush();
        rows.push(row([child]));
      } else {
        leaves.push(child);
      }
    }
    flush();

    const childH = rows.reduce((sum, item) => sum + item.h, 0) + Math.max(0, rows.length - 1) * ROW_GAP;
    const childW = rows.reduce((max, item) => Math.max(max, item.w), 0);
    const box = {
      w: node.w + (rows.length ? NODE_GAP + childW : 0),
      h: Math.max(node.h, childH),
      rows,
    };
    info.set(id, box);
    return box;
  };

  const place = (id: string, left: number, centerY: number): void => {
    const node = metrics.get(id)!;
    const { rows } = info.get(id)!;
    pos.set(id, { x: left + node.w / 2, y: centerY });
    if (!rows.length) return;

    const childH = rows.reduce((sum, row) => sum + row.h, 0) + (rows.length - 1) * ROW_GAP;
    let top = centerY - childH / 2;
    for (const row of rows) {
      let x = left + node.w + NODE_GAP;
      for (const child of row.ids) {
        place(child, x, top + row.h / 2);
        x += info.get(child)!.w + LEAF_GAP;
      }
      top += row.h + ROW_GAP;
    }
  };

  // Каждый домен сначала раскладывается вокруг собственного корня
  // Общие координаты и направление веток задаются в layoutCases
  for (const root of model.roots) {
    measure(root);
    place(root, -metrics.get(root)!.w / 2, 0);
  }

  return pos;
}
