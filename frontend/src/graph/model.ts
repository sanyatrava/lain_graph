import type { Edge, MNode, Model, RawGraph, RawNode } from '../types';
import { getGroup } from '../groups';
import { addOwnershipNodes, correlate, localizeContext, orderCases, scopeNetwork } from './connections';

/** Если у узла этих групп есть собственные дети, он считается «связанным доменом» и получает свой ствол или лук */
const RELATED_GROUPS = new Set(['domain', 'related']);

/** Группы с таким числом узлов и меньше раскрыты по умолчанию */
const AUTO_EXPAND_MAX = 14;

export const EMPTY_MODEL: Model = {
  nodes: new Map(),
  roots: [],
  primary: '',
  cases: [],
  connections: [],
  shared: new Map(),
  threads: [],
  structure: [],
  cross: [],
  bridges: [],
  links: [],
  adj: new Map(),
  byGroup: new Map(),
};

/** `primaryId`: домен, который искали. Он становится основным корнем, даже если у него нет группы root */
export function buildModel(raw: RawGraph, primaryId?: string): Model {
  /* 1. Узлы и связи без дублей */
  const ownership = localizeContext(scopeNetwork(addOwnershipNodes(raw), raw.meta?.investigationId));
  const { shared, connections } = correlate(ownership);
  const cases = orderCases(ownership.meta?.cases ?? [], connections, raw.meta?.investigationId);
  const caseRoot = new Map(cases.map((c) => [c.id, c.domain]));
  const rawById = new Map<string, RawNode>();
  for (const n of ownership.nodes) {
    if (!rawById.has(n.id)) rawById.set(n.id, n);
  }

  const seen = new Set<string>();
  const links: Edge[] = [];
  for (const l of ownership.links) {
    if (l.label.startsWith('cross-investigation') || l.source === l.target || !rawById.has(l.source) || !rawById.has(l.target)) continue;
    const key = `${l.source}|${l.target}|${l.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ from: l.source, to: l.target, label: l.label, caseIds: l.caseIds });
  }

  const ids = [...rawById.keys()];
  if (ids.length === 0) return EMPTY_MODEL;

  const out = new Map<string, Edge[]>();
  const inn = new Map<string, Edge[]>();
  const adj = new Map<string, Edge[]>();
  for (const id of ids) {
    out.set(id, []);
    inn.set(id, []);
    adj.set(id, []);
  }
  for (const l of links) {
    out.get(l.from)!.push(l);
    inn.get(l.to)!.push(l);
    adj.get(l.from)!.push(l);
    adj.get(l.to)!.push(l);
  }

  /* 2. Корни: основной домен и связанные домены со своей структурой */
  const wanted = primaryId ? primaryId.trim().toLowerCase() : '';
  const primary =
    (wanted && rawById.has(wanted) ? wanted : undefined) ?? ids.find((id) => rawById.get(id)!.group === 'root') ?? ids[0];
  const roots: string[] = [primary];
  for (const c of cases) if (rawById.has(c.domain) && !roots.includes(c.domain)) roots.push(c.domain);
  if (!cases.length) {
    for (const id of ids) {
      if (id === primary) continue;
      const g = rawById.get(id)!.group;
      if (g === 'root' || (RELATED_GROUPS.has(g) && out.get(id)!.length > 0)) roots.push(id);
    }
  }
  const rootSet = new Set(roots);
  const junctions = new Set([...shared.keys()].filter((id) => !rootSet.has(id)));

  /* 3. Иерархия: обход в ширину сразу от всех корней */
  const parent = new Map<string, string | null>();
  const kids = new Map<string, string[]>();
  for (const id of ids) kids.set(id, []);
  for (const r of roots) parent.set(r, null);

  // Общая сущность не принадлежит одной ветке, её место между делами
  for (const id of junctions) parent.set(id, null);

  const owner = new Map<string, string>(roots.map((id) => [id, id]));
  const rootCase = new Map(cases.map((c) => [c.domain, c.id]));
  const allowed = (id: string, root: string, edge?: Edge) => {
    const caseId = rootCase.get(root);
    const membership = rawById.get(id)?.caseIds;
    return caseId === undefined || ((!membership || membership.includes(caseId)) && (!edge?.caseIds || edge.caseIds.includes(caseId)));
  };
  const attach = (id: string, p: string, root: string) => {
    parent.set(id, p);
    kids.get(p)!.push(id);
    owner.set(id, root);
  };

  const queue = [...roots];
  for (let q = 0; q < queue.length; q++) {
    const cur = queue[q];
    const root = owner.get(cur)!;
    for (const e of [...out.get(cur)!].sort((a, b) => a.to.localeCompare(b.to))) {
      if (parent.has(e.to) || !allowed(e.to, root, e)) continue;
      attach(e.to, cur, root);
      queue.push(e.to);
    }
  }

  // Если путь прерван общей сущностью, продолжаем от реального соседа внутри того же дела
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of ids) {
      if (parent.has(id)) continue;
      const candidates = [...inn.get(id)!, ...out.get(id)!];
      for (const e of candidates) {
        const p = e.from === id ? e.to : e.from;
        const root = owner.get(p);
        if (!root || !allowed(id, root, e)) continue;
        attach(id, p, root);
        changed = true;
        break;
      }
    }
  }
  for (const id of ids) {
    if (!parent.has(id)) {
      const root = rawById.get(id)!.caseIds?.map((caseId) => caseRoot.get(caseId)).find((r) => r && rootSet.has(r)) ?? primary;
      attach(id, root, root);
    }
  }

  /* 4. Модельные узлы */
  const nodes = new Map<string, MNode>();
  for (const id of ids) {
    const r = rawById.get(id)!;
    nodes.set(id, {
      id,
      label: r.label,
      group: r.group,
      kind: 'node',
      raw: r,
      parent: parent.get(id) ?? null,
      children: [],
      depth: 0,
      cluster: '',
      count: 0,
      shared: shared.get(id),
    });
  }

  /* 5. Узлы-группы: «от домена всё расходится вниз по группам» */
  for (const id of ids) {
    const kidIds = kids.get(id)!.sort((a, b) => {
      const an = rawById.get(a)!;
      const bn = rawById.get(b)!;
      return getGroup(an.group).order - getGroup(bn.group).order || an.label.localeCompare(bn.label) || a.localeCompare(b);
    });
    if (kidIds.length === 0) continue;

    const byGroup = new Map<string, string[]>();
    for (const k of kidIds) {
      const g = nodes.get(k)!.group;
      const list = byGroup.get(g);
      if (list) list.push(k);
      else byGroup.set(g, [k]);
    }

    const isRoot = rootSet.has(id);
    const node = nodes.get(id)!;
    if (!isRoot && byGroup.size < 2) {
      node.children = [...kidIds];
      continue;
    }

    const sorted = [...byGroup.entries()].sort((a, b) => getGroup(a[0]).order - getGroup(b[0]).order);
    const children: string[] = [];
    for (const [g, members] of sorted) {
      if (!isRoot && members.length < 2) {
        children.push(...members);
        continue;
      }
      const gid = `grp:${id}:${g}`;
      nodes.set(gid, {
        id: gid,
        label: getGroup(g).title,
        group: g,
        kind: 'group',
        parent: id,
        children: [...members],
        depth: 0,
        cluster: '',
        count: members.length,
      });
      for (const m of members) nodes.get(m)!.parent = gid;
      children.push(gid);
    }
    node.children = children;
  }

  /* 6. Глубина и принадлежность к кластеру */
  const structure: Edge[] = [];
  for (const r of roots) {
    const stack: string[] = [r];
    nodes.get(r)!.depth = 0;
    nodes.get(r)!.cluster = r;
    while (stack.length) {
      const cur = stack.pop()!;
      const n = nodes.get(cur)!;
      for (const c of n.children) {
        const child = nodes.get(c)!;
        child.depth = n.depth + 1;
        child.cluster = r;
        structure.push({ from: cur, to: c, label: '' });
        stack.push(c);
      }
    }
  }

  // Нитки обозначают присутствие одной сущности в нескольких делах, а не новый DNS-факт
  const threads: Edge[] = [];
  for (const [id, caseIds] of shared) {
    for (const caseId of caseIds) {
      const root = caseRoot.get(caseId);
      if (root && root !== id && rootSet.has(root)) threads.push({ from: root, to: id, label: 'Общая сущность' });
    }
  }

  /* 7. Классификация настоящих связей */
  const cross: Edge[] = [];
  const bridges: Edge[] = [];
  for (const e of links) {
    const inHierarchy = parent.get(e.to) === e.from || parent.get(e.from) === e.to;
    if (inHierarchy) continue;
    if (rootSet.has(e.to) && nodes.get(e.from)!.cluster !== e.to) bridges.push(e);
    else cross.push(e);
  }

  const byGroup = new Map<string, string[]>();
  for (const id of ids) {
    const g = nodes.get(id)!.group;
    const list = byGroup.get(g);
    if (list) list.push(id);
    else byGroup.set(g, [id]);
  }

  return { nodes, roots, primary, cases, connections, shared, threads, structure, cross, bridges, links, adj, byGroup };
}

/** Цепочка предков от ближайшего родителя до корня */
export function ancestors(model: Model, id: string): string[] {
  const chain: string[] = [];
  let cur = model.nodes.get(id)?.parent ?? null;
  const guard = new Set<string>();
  while (cur && !guard.has(cur)) {
    guard.add(cur);
    chain.push(cur);
    cur = model.nodes.get(cur)?.parent ?? null;
  }
  return chain;
}

/** По умолчанию раскрыты корни и небольшие группы */
export function defaultExpanded(model: Model): Set<string> {
  const set = new Set<string>(model.roots);
  model.nodes.forEach((n) => {
    if (n.kind === 'group' && n.count <= AUTO_EXPAND_MAX && (!model.cases.length || n.cluster === model.primary)) set.add(n.id);
    // Раскрываем короткие пути до общих улик, но не сотни соседних веток
    if (n.shared) {
      for (const e of model.adj.get(n.id) ?? []) {
        const other = model.nodes.get(e.from === n.id ? e.to : e.from);
        if (!other) continue;
        const path = ancestors(model, other.id);
        if (path.every((id) => (model.nodes.get(id)?.children.length ?? 0) <= AUTO_EXPAND_MAX)) path.forEach((id) => set.add(id));
      }
    }
  });
  return set;
}

export function allExpandable(model: Model): Set<string> {
  const set = new Set<string>();
  model.nodes.forEach((n) => {
    if (n.children.length > 0) set.add(n.id);
  });
  return set;
}

/** Видимые узлы и их видимые дети: узел виден, если раскрыты все его предки */
export function visibleKids(
  model: Model,
  expanded: Set<string>
): { visible: Set<string>; kids: Map<string, string[]> } {
  const visible = new Set<string>();
  const kids = new Map<string, string[]>();
  const stack = [...model.roots];
  for (const r of model.roots) visible.add(r);
  for (const id of model.shared.keys()) visible.add(id);

  while (stack.length) {
    const id = stack.pop()!;
    const n = model.nodes.get(id);
    if (!n) continue;
    if (expanded.has(id) && n.children.length > 0) {
      kids.set(id, n.children);
      for (const c of n.children) {
        visible.add(c);
        stack.push(c);
      }
    }
  }
  return { visible, kids };
}
