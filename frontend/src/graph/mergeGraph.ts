import { unionIds } from './connections';
import type { GraphMeta, GraphPatch, RawGraph, RawNode, SourceStatus } from '../types';

function emptyMeta(): GraphMeta {
  return { sources: {} };
}

/** Добавляет в граф новые узлы и связи, а у существующих узлов обновляет группу, описание и свойства */
export function mergeGraph(base: RawGraph, patch: GraphPatch, protectedId: string): RawGraph {
  const byId = new Map<string, RawNode>();
  for (const n of base.nodes) byId.set(n.id, n);

  const membership = base.meta?.cases && base.meta.investigationId !== undefined ? [base.meta.investigationId] : undefined;
  for (const node of patch.nodes) {
    const p = membership ? { ...node, caseIds: unionIds(node.caseIds, membership) } : node;
    const ex = byId.get(p.id);
    if (!ex) {
      byId.set(p.id, p);
      continue;
    }
    // группа основного домена не меняется (в ответе повтора он приходит как обычный «domain»)
    const keepGroup = p.id === protectedId || ex.group === 'root';
    byId.set(p.id, {
      ...ex,
      caseIds: unionIds(ex.caseIds, p.caseIds),
      group: keepGroup ? ex.group : p.group,
      title: p.title ?? ex.title,
      description: p.description ?? ex.description,
      details: ex.details || p.details ? { ...ex.details, ...p.details } : undefined,
    });
  }

  const keyOf = (l: { source: string; target: string; label: string }) => JSON.stringify([l.source, l.target, l.label]);
  const links = new Map(base.links.map((l) => [keyOf(l), l]));
  for (const l of patch.links) {
    if (!byId.has(l.source) || !byId.has(l.target)) continue;
    const key = keyOf(l);
    links.set(key, { ...l, caseIds: unionIds(links.get(key)?.caseIds, unionIds(l.caseIds, membership)) });
  }

  return { nodes: [...byId.values()], links: [...links.values()], meta: base.meta };
}

export function withSourceStatus(graph: RawGraph, source: string, status: SourceStatus): RawGraph {
  const meta = graph.meta ?? emptyMeta();
  return { ...graph, meta: { ...meta, sources: { ...meta.sources, [source]: status } } };
}

/**
 * Применяет результат повторной попытки источника: вливает данные и обновляет статусы.
 * Для crt.sh пустой ответ (только корень) считается неудачей.
 */
export function applyRetry(
  base: RawGraph,
  source: string,
  patch: GraphPatch,
  ms: number,
  protectedId: string
): RawGraph {
  let next = mergeGraph(base, patch, protectedId);

  const empty = source === 'crt.sh' && patch.nodes.filter((n) => n.id !== protectedId).length === 0;
  const received = patch.status;
  next = withSourceStatus(
    next,
    source,
    empty
      ? { ok: false, message: 'crt.sh снова не вернул поддомены', ms }
      : received
        ? { ...received, ms: received.ms ?? ms }
        : { ok: true, ms }
  );

  // та же ручка могла прогнать HTTP-проверку новых поддоменов
  if (patch.probe && source !== 'probe_http') next = withSourceStatus(next, 'probe_http', patch.probe);
  return next;
}
