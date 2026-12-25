import type { GraphPatch, RawGraph, RawLink, RawNode } from './types';

export const DEMO_DOMAIN = 'github.com';
export const DEMO_INVESTIGATION_ID = 1;

/** Демо-данные в том же формате, что отдаёт бэк. Нужны, чтобы смотреть интерфейс без сервера. */
export function buildDemo(): RawGraph {
  const nodes: RawNode[] = [];
  const links: RawLink[] = [];
  const add = (n: RawNode) => nodes.push(n);
  const link = (source: string, target: string, label: string) => links.push({ source, target, label });

  const ROOT = 'github.com';
  add({ id: ROOT, label: ROOT, group: 'root', description: 'Основной домен исследования.' });

  // A
  for (const ip of ['140.82.121.3', '140.82.121.4']) {
    add({ id: ip, label: ip, group: 'ip' });
    link(ROOT, ip, 'A');
  }

  // MX
  const mx = 'github-com.mail.protection.outlook.com';
  add({ id: mx, label: `MX: ${mx} (prio:0)`, group: 'mx' });
  link(ROOT, mx, 'MX');
  for (const ip of ['52.101.50.10', '52.101.50.1', '52.101.42.14', '52.101.41.122']) {
    add({ id: ip, label: ip, group: 'ip' });
    link(mx, ip, 'A');
  }

  // NS
  const ns = ['dns1.p08.nsone.net', 'dns2.p08.nsone.net', 'dns3.p08.nsone.net', 'dns4.p08.nsone.net', 'ns-1283.awsdns-32.org', 'ns-421.awsdns-52.com'];
  ns.forEach((host, i) => {
    add({ id: host, label: `NS: ${host}`, group: 'ns' });
    link(ROOT, host, 'NS');
    const ip = `198.51.${44 + (i % 2)}.${8 + i * 8}`;
    add({ id: ip, label: ip, group: 'ip' });
    link(host, ip, 'A');
  });

  // SPF
  add({
    id: 'SPF_github.com', label: 'Политика SPF', group: 'security',
    title: 'v=spf1 ip4:192.30.252.0/22 include:_spf.google.com include:spf.protection.outlook.com -all',
    description: 'v=spf1 ip4:192.30.252.0/22 include:_spf.google.com include:spf.protection.outlook.com -all',
  });
  link(ROOT, 'SPF_github.com', 'TXT');
  for (const inc of ['_spf.google.com', 'spf.protection.outlook.com', 'mail.zendesk.com']) {
    add({ id: `spf_inc:${inc}`, label: inc, group: 'domain', title: `Доверенный почтовый провайдер: ${inc}` });
    link('SPF_github.com', `spf_inc:${inc}`, 'include');
  }
  add({ id: 'spf_sub:192.30.252.0/22', label: '192.30.252.0/22', group: 'ip', title: 'Разрешённая подсеть отправки' });
  link('SPF_github.com', 'spf_sub:192.30.252.0/22', 'allow_net');

  // Сервисы
  for (const s of ['google-site-verification', 'stripe-verification', 'atlassian-domain-verification', 'docusign', 'miro-verification', 'apple-domain-verification', 'facebook-domain-verification', 'openai-domain-verification']) {
    add({ id: `${s}_${ROOT}`, label: s, group: 'service', title: `${s}=…` });
    link(ROOT, `${s}_${ROOT}`, 'Verification');
  }

  // RIPEstat для первого IP
  const ip0 = '140.82.121.3';
  add({
    id: 'prefix:140.82.112.0/20', label: '140.82.112.0/20', group: 'prefix',
    details: { 'Префикс': '140.82.112.0/20', 'Анонсируется': 'да', 'Abuse-контакт': 'noc@github.com', 'Регистратор (RIR)': 'ARIN' },
  });
  link(ip0, 'prefix:140.82.112.0/20', 'Prefix');
  add({
    id: 'asn:36459', label: 'AS36459 GitHub, Inc.', group: 'asn',
    details: { ASN: 'AS36459', 'Организация': 'GITHUB - GitHub, Inc.', 'Апстримов (всего)': '12' },
  });
  link('prefix:140.82.112.0/20', 'asn:36459', 'ASN');
  add({ id: 'asn:1299', label: 'AS1299', group: 'asn', details: { ASN: 'AS1299' } });
  link('asn:36459', 'asn:1299', 'Upstream');
  add({ id: 'asn:3356', label: 'AS3356', group: 'asn', details: { ASN: 'AS3356' } });
  link('asn:36459', 'asn:3356', 'Upstream');
  add({
    id: 'geo:DE:Frankfurt am Main', label: 'Frankfurt am Main, DE', group: 'geo',
    details: { 'Страна': 'DE', 'Город': 'Frankfurt am Main', 'Координаты': '50.1169, 8.6837' },
  });
  link('prefix:140.82.112.0/20', 'geo:DE:Frankfurt am Main', 'Geo');

  // Связанный домен со своей структурой: получит второй ствол или лук
  const rel = 'githubusercontent.com';
  add({ id: rel, label: rel, group: 'domain', title: 'Связанный домен: пользовательский контент GitHub' });
  link(ROOT, rel, 'CNAME');
  for (const ip of ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153']) {
    add({ id: ip, label: ip, group: 'ip' });
    link(rel, ip, 'A');
  }
  for (const host of ['ns1.githubusercontent.com', 'ns2.githubusercontent.com']) {
    add({ id: host, label: `NS: ${host}`, group: 'ns' });
    link(rel, host, 'NS');
  }
  for (const s of ['raw', 'avatars', 'camo', 'objects']) {
    add({ id: `${s}.${rel}`, label: `${s}.${rel}`, group: 'subdomain' });
    link(rel, `${s}.${rel}`, 'Sub');
  }

  return {
    nodes,
    links,
    meta: {
      investigationId: DEMO_INVESTIGATION_ID,
      runId: 1,
      sources: {
        dns: { ok: true, ms: 640 },
        mail: { ok: true, ms: 640 },
        'crt.sh': { ok: false, message: 'ReadTimeout', ms: 5200 },
        probe_http: { ok: true, message: 'Нет валидных поддоменов для проверки', ms: 0 },
        ripestat: { ok: true, ms: 900 },
      },
    },
  };
}

/** Что «вернёт» повторная попытка источника в демо-режиме (без сервера) */
export async function buildDemoRetry(source: string): Promise<GraphPatch> {
  await new Promise((resolve) => window.setTimeout(resolve, 1100));
  if (source !== 'crt.sh') return { nodes: [], links: [] };

  const ROOT = DEMO_DOMAIN;
  const nodes: RawNode[] = [{ id: ROOT, label: ROOT, group: 'domain' }];
  const links: RawLink[] = [];

  const groups: { group: string; items: string[]; title: (s: string) => string; details?: (s: string, i: number) => Record<string, string> }[] = [
    {
      group: 'subdomain',
      items: ['api', 'gist', 'raw', 'docs', 'status', 'support', 'education', 'lab', 'pages', 'cli', 'desktop', 'vscode', 'copilot', 'actions', 'packages'],
      title: (s) => `Активный сервис (200) — ${s}. IP: 140.82.121.3`,
      details: () => ({ http_status: 'public', http_code: '200' }),
    },
    {
      group: 'redirect',
      items: ['www', 'blog', 'help', 'old-docs', 'shop', 'jobs'],
      title: (s) => `Редирект (301) → https://docs.github.com/${s}. IP: 140.82.121.4`,
      details: (s) => ({ http_status: 'redirect', http_code: '301', redirect_to: `https://docs.github.com/${s}` }),
    },
    {
      group: 'dev',
      items: ['admin', 'staging', 'jenkins', 'grafana', 'vpn', 'internal-api', 'sandbox', 'qa'],
      title: (s) => `Закрытый контур / для разработчиков [forbidden (403)]. IP: 10.0.0.${s.length}`,
      details: () => ({ http_status: 'forbidden', http_code: '403' }),
    },
    {
      group: 'stale',
      items: ['old', 'beta-1', 'legacy', 'test-api', 'staging-2'],
      title: () => 'Потенциально заброшенный поддомен. Рекомендуется аудит DNS-зон.',
    },
  ];

  for (const g of groups) {
    g.items.forEach((s, i) => {
      const id = `${s}.${ROOT}`;
      nodes.push({ id, label: id, group: g.group, title: g.title(s), details: g.details ? g.details(s, i) : undefined });
      links.push({ source: ROOT, target: id, label: 'subdomain' });
    });
  }

  return { nodes, links, probe: { ok: true, ms: 2300 } };
}