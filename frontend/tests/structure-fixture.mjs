export function denseFixture() {
  const cases = ['alpha.example', 'beta.example'].map((domain, i) => ({
    id: i + 1, domain, status: 'completed', createdAt: '', entities: 100,
  }));
  const nodes = [];
  const links = [];
  const add = (id, label, group, caseIds) => nodes.push({ id, label, group, caseIds });
  const link = (source, target, caseIds, label = 'A') => links.push({ source, target, caseIds, label });

  for (const c of cases) {
    add(c.domain, c.domain, 'root', [c.id]);
    for (const [group, count] of [['ip', 4], ['mx', 2], ['ns', 4], ['security', 2], ['subdomain', 16], ['redirect', 8], ['dev', 10], ['stale', 8]]) {
      for (let i = 0; i < count; i++) {
        const id = group + ':' + i + ':' + c.domain;
        const label = group === 'ip' ? '192.0.' + c.id + '.' + (i + 1) : group + (i + 1) + '.' + c.domain;
        add(id, label, group, [c.id]);
        link(c.domain, id, [c.id], group);
        if (group === 'ns' || group === 'mx' || group === 'ip' && i < 2) {
          const child = 'ip:' + id;
          add(child, '198.51.' + c.id + '.' + (i + 10), 'ip', [c.id]);
          link(id, child, [c.id]);
          const prefix = 'prefix:' + id;
          add(prefix, '198.51.' + c.id + '.0/24', 'prefix', [c.id]);
          link(child, prefix, [c.id], 'Prefix');
          link(prefix, 'asn:' + i, [c.id], 'ASN');
        }
      }
    }
  }

  for (let i = 0; i < 10; i++) {
    const id = 'asn:' + i;
    add(id, 'AS645' + String(i).padStart(2, '0') + ' Network ' + (i + 1), 'asn', [1, 2]);
    for (const c of cases) link(c.domain, id, [c.id], 'ASN');
  }
  return { nodes, links, meta: { sources: {}, cases, investigationId: 1 } };
}
