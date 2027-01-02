import { applyRetry } from './graph/mergeGraph';
import type { GraphPatch, RawGraph, RawLink, RawNode, SavedCase, SourceStatus } from './types';

export const DEMO_DOMAIN = 'atlas.example';
export const DEMO_INVESTIGATION_ID = 1;

const DEMO_CASES: SavedCase[] = [
  { id: 1, domain: DEMO_DOMAIN, status: 'incomplete', createdAt: '2026-01-14T10:00:00Z' },
  { id: 2, domain: 'relay.example', status: 'completed', createdAt: '2026-01-15T10:00:00Z' },
  { id: 3, domain: 'vault.example', status: 'completed', createdAt: '2026-01-16T10:00:00Z' },
  { id: 4, domain: 'archive.example', status: 'completed', createdAt: '2026-01-17T10:00:00Z' },
];

function sourceStatuses(item: SavedCase): Record<string, SourceStatus> {
  const incomplete = item.status === 'incomplete';
  return {
    dns: { ok: true, ms: 460 },
    mail: { ok: true, ms: 380 },
    'crt.sh': incomplete ? { ok: false, message: 'Частичный ответ / ReadTimeout', ms: 2800 } : { ok: true, ms: 680 },
    probe_http: incomplete ? { ok: false, message: 'Требуется полная выборка crt.sh', ms: 0 } : { ok: true, ms: 480 },
    ripestat: { ok: true, ms: 850 },
  };
}

/** Синтетическая сеть - зарезервированные домены, IP и ASN, никаких запросов к реальным сервисам */
export function buildDemo(): RawGraph {
  const nodes = new Map<string, RawNode>();
  const links = new Map<string, RawLink>();

  const add = (caseId: number, id: string, group: string, details?: Record<string, string>, label = id) => {
    const current = nodes.get(id);
    nodes.set(id, {
      id, label, group, title: 'Синтетические данные демо', details: { ...current?.details, ...details },
      caseIds: [...new Set([...(current?.caseIds ?? []), caseId])].sort((a, b) => a - b),
    });
    return id;
  };

  const link = (caseId: number, source: string, target: string, label: string) => {
    const key = JSON.stringify([source, target, label]);
    const current = links.get(key);
    links.set(key, { source, target, label, caseIds: [...new Set([...(current?.caseIds ?? []), caseId])].sort((a, b) => a - b) });
  };

  const attach = (caseId: number, parent: string, id: string, group: string, relation: string, details?: Record<string, string>, label = id) => {
    add(caseId, id, group, details, label);
    link(caseId, parent, id, relation);
    return id;
  };

  for (const [i, item] of DEMO_CASES.entries()) {
    const { id, domain } = item;
    add(id, domain, 'root', { Режим: 'DEMO / вымышленные данные', 'Дело': String(id) });
    const base = i === 0 ? '192.0.2' : i === 1 ? '198.51.100' : '203.0.113';
    const offset = i === 3 ? 100 : 10 + i * 10;
    const ips = Array.from({ length: 4 }, (_, j) => base + '.' + (offset + j));
    for (const ip of ips) attach(id, domain, ip, 'ip', 'A', { Адрес: ip });

    const prefix = base + '.' + (i === 3 ? '96/27' : '0/26');
    const net = attach(id, ips[0], 'prefix:' + prefix, 'prefix', 'Prefix',
      { Префикс: prefix, 'Abuse-контакт': i < 2 ? 'noc@atlas-net.example' : 'contact@' + domain }, prefix);
    const asn = 64512 + i;
    const asLabel = 'AS' + asn + ' ' + (i < 2 ? 'Atlas Network' : 'Network ' + item.domain);
    const as = attach(id, net, 'asn:' + asn, 'asn', 'ASN',
      { ASN: 'AS' + asn, Организация: i < 2 ? 'ATLAS - Atlas Network' : 'DEMO - Network ' + domain }, asLabel);
    attach(id, as, 'asn:' + (64520 + i), 'asn', 'Upstream', { ASN: 'AS' + (64520 + i) }, 'AS' + (64520 + i));
    attach(id, net, 'geo:demo-' + i, 'geo', 'Geo', { Локация: 'Условный регион ' + (i + 1) }, 'Регион ' + (i + 1));

    // Независимые ветки DNS и почты с дополнительными уровнями
    for (let j = 1; j <= 3; j++) {
      const host = attach(id, domain, 'ns' + j + '.' + domain, 'ns', 'NS');
      attach(id, host, base + '.' + (offset + 35 + j), 'ip', 'A');
    }
    const mail = attach(id, domain, 'mx.' + domain, 'mx', 'MX', { Приоритет: '10' });
    attach(id, mail, base + '.' + (offset + 48), 'ip', 'A');
    const spf = attach(id, domain, 'spf:' + domain, 'security', 'TXT', { TXT: 'v=spf1 include:_spf.' + domain + ' -all' }, 'SPF');
    attach(id, spf, '_spf.' + domain, 'domain', 'include');

    for (const name of ['api', 'docs', 'cdn', 'status', 'assets', 'auth', 'portal', 'media', 'edge', 'support', 'billing', 'console']) {
      const sub = attach(id, domain, name + '.' + domain, 'subdomain', 'Subdomain', { http_status: 'public', http_code: '200' });
      if (['api', 'cdn', 'auth'].includes(name)) link(id, sub, ips[name === 'api' ? 0 : name === 'cdn' ? 1 : 2], 'A');
    }
    for (const name of ['www', 'help', 'blog']) attach(id, domain, name + '.' + domain, 'redirect', 'Subdomain', { http_code: '301', redirect_to: 'https://' + domain });
    for (const name of ['staging', 'admin', 'qa', 'internal']) attach(id, domain, name + '.' + domain, 'dev', 'Subdomain', { http_code: '403' });
    for (const name of ['legacy', 'old']) attach(id, domain, name + '.' + domain, 'stale', 'Subdomain', { dns_status: 'unresolved' });
    for (const name of ['site-verification', 'mail-verification', 'project-token']) attach(id, domain, name, 'service', 'TXT', { Значение: 'demo' });
  }

  // Atlas и Relay используют общие IP, сеть, ASN и NS - регистрационные улики добавит обычная модель графа
  for (const id of [1, 2]) {
    const domain = DEMO_CASES[id - 1].domain;
    const ip = attach(id, domain, '192.0.2.80', 'ip', 'A');
    const prefix = attach(id, ip, 'prefix:192.0.2.64/26', 'prefix', 'Prefix', { 'Abuse-контакт': 'noc@atlas-net.example', Префикс: '192.0.2.64/26' }, '192.0.2.64/26');
    attach(id, prefix, 'asn:64518', 'asn', 'ASN', { ASN: 'AS64518', Организация: 'ATLAS - Atlas Network' }, 'AS64518 Atlas Network');
    attach(id, domain, 'ns.shared.atlas-net.example', 'ns', 'NS');
  }
  // Vault связан с Relay, Archive не связан ни с одним делом
  for (const id of [2, 3]) {
    const domain = DEMO_CASES[id - 1].domain;
    const ip = attach(id, domain, '198.51.100.220', 'ip', 'A');
    attach(id, ip, 'prefix:198.51.100.192/26', 'prefix', 'Prefix', { Префикс: '198.51.100.192/26' }, '198.51.100.192/26');
  }

  const graphNodes = [...nodes.values()];
  const graphLinks = [...links.values()];
  const cases = DEMO_CASES.map((item) => ({ ...item, entities: graphNodes.filter((n) => n.caseIds?.includes(item.id)).length }));
  return {
    nodes: graphNodes, links: graphLinks,
    meta: {
      cases, investigationId: DEMO_INVESTIGATION_ID, investigationStatus: cases[0].status,
      runId: 1, sources: sourceStatuses(cases[0]),
    },
  };
}

/** Открываем другое демо-дело из той же сети, не обращаясь к серверу */
export function selectDemoCase(graph: RawGraph, id: number): RawGraph {
  const item = graph.meta?.cases?.find((c) => c.id === id);
  if (!item || !graph.meta) return graph;
  return { ...graph, meta: { ...graph.meta, investigationId: id, investigationStatus: item.status,
    sources: graph.meta.investigationId === id ? graph.meta.sources : sourceStatuses(item) } };
}

/** Ответ повторной попытки в демо, по тому же формату, что у обычного источника */
export async function buildDemoRetry(source: string, domain: string): Promise<GraphPatch> {
  await new Promise((resolve) => setTimeout(resolve, 420));
  const result: GraphPatch = { nodes: [], links: [], status: { ok: true, ms: 420 } };
  if (source !== 'crt.sh') return result;
  result.nodes = [
    { id: domain, label: domain, group: 'root' },
    ...['events', 'dashboard', 'sync', 'files'].map((name): RawNode => ({
      id: name + '.' + domain, label: name + '.' + domain, group: 'subdomain',
      details: { http_status: 'public', http_code: '200' },
    })),
  ];
  result.links = result.nodes.slice(1).map((n) => ({ source: domain, target: n.id, label: 'Subdomain' }));
  result.probe = { ok: true, ms: 180 };
  return result;
}

export function applyDemoRetry(graph: RawGraph, source: string, patch: GraphPatch, ms: number, domain: string): RawGraph {
  const sources = { ...graph.meta?.sources, [source]: patch.status ?? { ok: true, ms } };
  if (patch.probe) sources.probe_http = patch.probe;
  const status = ['dns', 'mail', 'crt.sh', 'probe_http'].every((id) => sources[id]?.ok) ? 'completed' : 'incomplete';
  const next = applyRetry(graph, source, { ...patch, sources, investigationStatus: status, runId: (graph.meta?.runId ?? 0) + 1 }, ms, domain);
  if (next.meta?.cases) next.meta.cases = next.meta.cases.map((item) => ({
    ...item, entities: next.nodes.filter((n) => n.caseIds?.includes(item.id)).length,
  }));
  return next;
}
