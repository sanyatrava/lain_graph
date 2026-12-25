import type { CaseConnection, RawGraph, RawNode, SavedCase } from '../types';

// Совпадение географии, общих TXT-сервисов и политик само по себе не связывает дела
const EVIDENCE_GROUPS = new Set(['root', 'domain', 'related', 'subdomain', 'redirect', 'dev', 'stale', 'ip', 'prefix', 'asn', 'org', 'email', 'mx', 'ns']);
const DIRECT_GROUPS = new Set(['root', 'domain', 'related', 'subdomain', 'redirect', 'dev', 'stale', 'ip', 'prefix']);

export function evidenceType(group: string): string {
  return DIRECT_GROUPS.has(group) ? 'Инфраструктура' : group === 'org' || group === 'email' ? 'Регистрация' : 'Провайдер / DNS';
}

export function evidenceOrder(a: RawNode, b: RawNode): number {
  const score = (n: RawNode) => DIRECT_GROUPS.has(n.group) ? 0 : n.group === 'org' || n.group === 'email' ? 1 : 2;
  return score(a) - score(b) || a.label.localeCompare(b.label);
}

export function unionIds(a?: number[], b?: number[]): number[] {
  return [...new Set([...(a ?? []), ...(b ?? [])])].sort((x, y) => x - y);
}

// Дополняем граф контактами и организациями из уже сохранённых данных
export function addOwnershipNodes(raw: RawGraph): RawGraph {
  const nodes = new Map(raw.nodes.map((n) => [n.id, n]));
  const links = new Map(raw.links.map((l) => [JSON.stringify([l.source, l.target, l.label]), l]));

  const add = (source: RawNode, id: string, label: string, group: string, relation: string, details: Record<string, string>) => {
    const current = nodes.get(id);
    nodes.set(id, { ...(current ?? { id, label, group, title: label, details }), caseIds: unionIds(current?.caseIds, source.caseIds) });
    const key = JSON.stringify([source.id, id, relation]);
    links.set(key, { source: source.id, target: id, label: relation, caseIds: unionIds(links.get(key)?.caseIds, source.caseIds) });
  };

  for (const n of raw.nodes) {
    if (!n.details || !['asn', 'prefix'].includes(n.group)) continue;

    // У префикса Организация содержит список ASN, полное имя берём из соответствующей ASN
    if (n.group === 'asn') {
      const holder = Object.entries(n.details).find(([key]) => /организац|organization|owner|org[-_ ]?id/i.test(key))?.[1];
      const value = holder?.replace(/^[A-Z0-9_-]+ - /i, '').trim().replace(/\s+/g, ' ');
      if (value && !/^(n\/a|unknown|не определ[её]н|AS\d+)$/i.test(value)) {
        add(n, `org:${value.toLowerCase()}`, value, 'org', 'Holder', { Организация: value, Связь: 'Организация из регистрационных данных' });
      }
    }

    const emails = Object.entries(n.details)
      .filter(([key]) => /email|e-mail|почт|контакт/i.test(key))
      .flatMap(([, value]) => value.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g) ?? []);
    for (const email of emails) {
      const value = email.toLowerCase();
      add(n, `email:${value}`, value, 'email', 'Contact', { Email: value, Связь: 'Контакт из регистрационных данных' });
    }
  }

  return { ...raw, nodes: [...nodes.values()], links: [...links.values()] };
}

export function correlate(raw: RawGraph): { shared: Map<string, number[]>; connections: CaseConnection[] } {
  const cases = new Set(raw.meta?.cases?.map((c) => c.id));
  const shared = new Map<string, number[]>();
  const pairs = new Map<string, CaseConnection>();
  const nodes = new Map(raw.nodes.map((n) => [n.id, n]));

  for (const n of raw.nodes) {
    if (!EVIDENCE_GROUPS.has(n.group)) continue;
    const ids = unionIds(n.caseIds).filter((id) => cases.has(id));
    if (ids.length < 2) continue;
    shared.set(n.id, ids);
    ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => {
      const key = `${a}:${b}`;
      const pair = pairs.get(key) ?? { a, b, evidence: [] };
      pair.evidence.push(n.id);
      pairs.set(key, pair);
    }));
  }

  for (const pair of pairs.values()) pair.evidence.sort((a, b) => evidenceOrder(nodes.get(a)!, nodes.get(b)!));
  return { shared, connections: [...pairs.values()].sort((a, b) => b.evidence.length - a.evidence.length || a.a - b.a || a.b - b.b) };
}

// В рабочем графе оставляем текущее дело и его непосредственных соседей, вся сеть доступна на доске
export function scopeNetwork(raw: RawGraph, activeId?: number): RawGraph {
  const cases = raw.meta?.cases;
  if (!cases || activeId === undefined || !cases.some((c) => c.id === activeId)) return raw;
  const { connections } = correlate(raw);
  const scope = new Set([activeId]);
  for (const c of connections) {
    if (c.a === activeId) scope.add(c.b);
    if (c.b === activeId) scope.add(c.a);
  }
  const inScope = (ids?: number[]) => ids?.some((id) => scope.has(id));
  const nodes = raw.nodes.filter((n) => inScope(n.caseIds));
  const ids = new Set(nodes.map((n) => n.id));
  const links = raw.links.filter((l) => ids.has(l.source) && ids.has(l.target) && inScope(l.caseIds));
  return { nodes, links, meta: { ...raw.meta!, cases: cases.filter((c) => scope.has(c.id)) } };
}

// Сначала выбранное дело, затем ближайшие к нему по числу общих сущностей
export function orderCases(cases: SavedCase[], connections: CaseConnection[], activeId?: number): SavedCase[] {
  const remaining = new Map([...cases].sort((a, b) => a.domain.localeCompare(b.domain) || a.id - b.id).map((c) => [c.id, c]));
  const result: SavedCase[] = [];
  const neighbors = new Map<number, number[]>();
  for (const c of connections) {
    neighbors.set(c.a, [...(neighbors.get(c.a) ?? []), c.b]);
    neighbors.set(c.b, [...(neighbors.get(c.b) ?? []), c.a]);
  }
  const add = (id: number) => {
    const item = remaining.get(id);
    if (!item) return;
    result.push(item);
    remaining.delete(id);
  };
  if (activeId !== undefined) add(activeId);
  let cursor = 0;
  while (remaining.size) {
    if (cursor >= result.length) add(remaining.keys().next().value!);
    for (const id of neighbors.get(result[cursor++].id) ?? []) add(id);
  }
  return result;
}

// Общие служебные значения остаются локальными для каждого дела, без красных ниток
export function localizeContext(raw: RawGraph): RawGraph {
  const cases = raw.meta?.cases;
  if (!cases?.length) return raw;
  const ids = new Set(cases.map((c) => c.id));
  const local = new Map<string, Set<number>>();
  const nodes: RawNode[] = [];
  for (const n of raw.nodes) {
    const membership = unionIds(n.caseIds).filter((id) => ids.has(id));
    if (membership.length > 1 && !EVIDENCE_GROUPS.has(n.group)) {
      local.set(n.id, new Set(membership));
      for (const id of membership) nodes.push({ ...n, id: `case:${id}:${n.id}`, caseIds: [id] });
    } else {
      nodes.push(n);
    }
  }
  const endpoint = (id: string, caseId: number) => local.get(id)?.has(caseId) ? `case:${caseId}:${id}` : id;
  const links = raw.links.flatMap((l) => {
    if (!local.has(l.source) && !local.has(l.target)) return [l];
    return unionIds(l.caseIds).filter((id) => ids.has(id)).map((id) => ({
      ...l, source: endpoint(l.source, id), target: endpoint(l.target, id), caseIds: [id],
    }));
  });
  return { ...raw, nodes, links };
}
