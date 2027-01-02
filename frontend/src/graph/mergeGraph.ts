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

/** Добавляет данные повтора и использует сохранённый бэкендом статус дела */
export function applyRetry(
  base: RawGraph,
  source: string,
  patch: GraphPatch,
  ms: number,
  protectedId: string
): RawGraph {
  let next = mergeGraph(base, patch, protectedId);
  const meta = next.meta ?? emptyMeta();

  // Ответы параллельных повторов могут прийти не по порядку
  // Новые ноды добавляем, но старый ответ не должен перезаписать новые статусы
  if (patch.runId !== undefined && meta.runId !== undefined && patch.runId < meta.runId) return next;

  if (patch.sources && patch.investigationStatus) {
    return {
      ...next,
      meta: {
        ...meta,
        sources: patch.sources,
        runId: patch.runId ?? meta.runId,
        investigationStatus: patch.investigationStatus,
        cases: meta.cases?.map((c) => c.id === meta.investigationId
          ? { ...c, status: patch.investigationStatus! }
          : c),
      },
    };
  }

  // Демо не обращается к бэку, поэтому использует собственные статусы
  const received = patch.status;
  next = withSourceStatus(next, source, received ? { ...received, ms: received.ms ?? ms } : { ok: true, ms });
  if (patch.probe && source !== 'probe_http') next = withSourceStatus(next, 'probe_http', patch.probe);
  return next;
}
