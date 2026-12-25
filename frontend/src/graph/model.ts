import type { Edge, MNode, Model, RawGraph, RawLink, RawNode } from '../types';
import { getGroup } from '../groups';

/** Если у узла этих групп есть собственные дети, он считается «связанным доменом» и получает свой ствол или лук */
const RELATED_GROUPS = new Set(['domain', 'related']);

/** Группы с таким числом узлов и меньше раскрыты по умолчанию */
const AUTO_EXPAND_MAX = 14;

export const EMPTY_MODEL: Model = {
  nodes: new Map(),
  roots: [],
  primary: '',
  structure: [],
  cross: [],
  bridges: [],
  links: [],
  adj: new Map(),
  byGroup: new Map(),
};

function normalizedOwner(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function ownerValues(value: string): string[] {
  return value
    .split(/\s*,\s*/)
    .map((part) => normalizedOwner(part.replace(/^AS\d+\s+/i, '')))
    .filter((part) => part && !/^AS\d+$/i.test(part));
}

function addOwnershipNodes(raw: RawGraph): { nodes: RawNode[]; links: RawLink[] } {
  const nodes = [...raw.nodes];
  const links = [...raw.links];
  const ids = new Set(nodes.map((node) => node.id));
  const linksSeen = new Set(links.map((link) => `${link.source}|${link.target}|${link.label}`));
  const owners = new Map<string, RawNode>();

  const addNode = (id: string, label: string, group: string, details: Record<string, string>) => {
    if (!owners.has(id) && !ids.has(id)) {
      const node = { id, label, group, title: label, details };
      owners.set(id, node);
      nodes.push(node);
      ids.add(id);
    }
  };

  for (const node of raw.nodes) {
    if (!node.details || !['asn', 'prefix'].includes(node.group)) continue;

    const organization = Object.entries(node.details).find(([key]) => /организац|organization|owner|org[-_ ]?id/i.test(key))?.[1];
    if (organization) {
      for (const value of ownerValues(organization)) {
        if (value && !/^(n\/a|unknown|не определён)$/i.test(value)) {
          const ownerId = `org:${value.toLowerCase()}`;
          addNode(ownerId, value, 'org', { Организация: value, Связь: 'Общий владелец инфраструктуры' });
          const linkKey = `${node.id}|${ownerId}|Owner`;
          if (!linksSeen.has(linkKey)) {
            links.push({ source: node.id, target: ownerId, label: 'Owner' });
            linksSeen.add(linkKey);
          }
        }
      }
    }

    const emails = Object.entries(node.details)
      .filter(([key]) => /email|e-mail|почт|контакт/i.test(key))
      .flatMap(([, value]) => value.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g) ?? []);
    for (const email of emails) {
      const value = email.toLowerCase();
      const emailId = `email:${value}`;
      addNode(emailId, email, 'email', { Email: email, Связь: 'Контакт регистратора' });
      const linkKey = `${node.id}|${emailId}|Admin`;
      if (!linksSeen.has(linkKey)) {
        links.push({ source: node.id, target: emailId, label: 'Admin' });
        linksSeen.add(linkKey);
      }
    }
  }

  return { nodes, links };
}

/** `primaryId`: домен, который искали. Он становится основным корнем, даже если у него нет группы root */
export function buildModel(raw: RawGraph, primaryId?: string): Model {
  /* 1. Узлы и связи без дублей */
  const ownership = addOwnershipNodes(raw);
  const rawById = new Map<string, RawNode>();
  for (const n of ownership.nodes) {
    if (!rawById.has(n.id)) rawById.set(n.id, n);
  }

  const seen = new Set<string>();
  const links: Edge[] = [];
  for (const l of ownership.links) {
    if (l.source === l.target || !rawById.has(l.source) || !rawById.has(l.target)) continue;
    const key = `${l.source}|${l.target}|${l.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ from: l.source, to: l.target, label: l.label });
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
  for (const id of ids) {
    if (id === primary) continue;
    const g = rawById.get(id)!.group;
    if (g === 'root' || (RELATED_GROUPS.has(g) && out.get(id)!.length > 0)) roots.push(id);
  }
  const rootSet = new Set(roots);

  /* 3. Иерархия: обход в ширину сразу от всех корней */
  const parent = new Map<string, string | null>();
  const kids = new Map<string, string[]>();
  for (const id of ids) kids.set(id, []);
  for (const r of roots) parent.set(r, null);

  const queue = [...roots];
  for (let q = 0; q < queue.length; q++) {
    const cur = queue[q];
    for (const e of out.get(cur)!) {
      if (parent.has(e.to)) continue;
      parent.set(e.to, cur);
      kids.get(cur)!.push(e.to);
      queue.push(e.to);
    }
  }

  // узлы, до которых не дошли по направлению связей: цепляем к любому соседу
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of ids) {
      if (parent.has(id)) continue;
      const viaIn = inn.get(id)!.find((e) => parent.has(e.from));
      const viaOut = out.get(id)!.find((e) => parent.has(e.to));
      const p = viaIn ? viaIn.from : viaOut ? viaOut.to : null;
      if (p !== null) {
        parent.set(id, p);
        kids.get(p)!.push(id);
        changed = true;
      }
    }
  }
  for (const id of ids) {
    if (!parent.has(id)) {
      parent.set(id, primary);
      kids.get(primary)!.push(id);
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
    });
  }

  /* 5. Узлы-группы: «от домена всё расходится вниз по группам» */
  for (const id of ids) {
    const kidIds = kids.get(id)!;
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

  return { nodes, roots, primary, structure, cross, bridges, links, adj, byGroup };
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
    if (n.kind === 'group' && n.count <= AUTO_EXPAND_MAX) set.add(n.id);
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
