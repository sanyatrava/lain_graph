import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());

const { addOwnershipNodes, correlate, orderCases } = await server.ssrLoadModule('/src/graph/connections.ts');
const { buildModel, defaultExpanded, allExpandable, visibleKids } = await server.ssrLoadModule('/src/graph/model.ts');
const { computeLayout } = await server.ssrLoadModule('/src/graph/layout.ts');
const { mergeGraph } = await server.ssrLoadModule('/src/graph/mergeGraph.ts');
const { normalizeGraphPayload } = await server.ssrLoadModule('/src/api.ts');

globalThis.document = { createElement: () => ({ getContext: () => null }) };

const cases = ['alpha.example', 'beta.example', 'gamma.example', 'isolated.example'].map((domain, i) => ({
  id: i + 1, domain, status: 'completed', createdAt: '', entities: 5,
}));

const n = (id, group, caseIds, details) => ({ id, label: id, group, caseIds, details });
const l = (source, target, caseIds, label = 'A') => ({ source, target, caseIds, label });

function fixture() {
  const [a, b, c, d] = cases.map((item) => item.domain);
  return {
    nodes: [
      n(a, 'root', [1]), n(b, 'root', [2]), n(c, 'root', [3]), n(d, 'root', [4]),
      n('192.0.2.1', 'ip', [1, 2]), n('192.0.2.2', 'ip', [2, 3]),
      n('asn:64501', 'asn', [1], { Организация: 'NET-A - Example Co, Ltd' }),
      n('asn:64502', 'asn', [2], { Организация: 'NET-B - Example Co, Ltd' }),
      n('prefix:192.0.2.0/24', 'prefix', [1], { 'Abuse-контакт': 'abuse@host.example' }),
      n('prefix:198.51.100.0/24', 'prefix', [2], { 'Abuse-контакт': 'ABUSE@host.example' }),
      n('geo:city', 'geo', [1, 2, 3, 4]),
      n('service:example', 'service', [1, 4]),
      n('unique.alpha.example', 'subdomain', [1]),
      n('unique.beta.example', 'subdomain', [2]),
    ],
    links: [
      l(a, '192.0.2.1', [1]), l(b, '192.0.2.1', [2]), l(b, '192.0.2.2', [2]), l(c, '192.0.2.2', [3]),
      l(a, 'prefix:192.0.2.0/24', [1]), l(b, 'prefix:198.51.100.0/24', [2]),
      l('prefix:192.0.2.0/24', 'asn:64501', [1], 'ASN'), l('prefix:198.51.100.0/24', 'asn:64502', [2], 'ASN'),
      l(a, 'geo:city', [1]), l(b, 'geo:city', [2]), l(c, 'geo:city', [3]), l(d, 'geo:city', [4]),
      l(a, 'service:example', [1]), l(d, 'service:example', [4]),
      l(a, 'unique.alpha.example', [1]), l(b, 'unique.beta.example', [2]),
    ],
    meta: { sources: {}, cases, investigationId: 1 },
  };
}

test('Общие ASN организации и email объединяются без ложных совпадений по географии', () => {
  const raw = fixture();
  const data = addOwnershipNodes(raw);
  assert.notEqual(data, raw);
  const { shared, connections } = correlate(data);
  assert.deepEqual(shared.get('org:example co, ltd'), [1, 2]);
  assert.deepEqual(shared.get('email:abuse@host.example'), [1, 2]);
  assert.deepEqual(shared.get('192.0.2.1'), [1, 2]);
  assert.equal(shared.has('geo:city'), false);
  assert.equal(shared.has('service:example'), false);
  assert.deepEqual(connections.map(({ a, b }) => [a, b]), [[1, 2], [2, 3]]);
  assert.deepEqual(orderCases(cases, connections, 1).map((c) => c.id), [1, 2, 3, 4]);
  assert.equal(raw.nodes.some((node) => node.group === 'org'), false);
});

test('Рабочий граф показывает прямых соседей и держит общие сущности отдельно от веток', () => {
  const model = buildModel(fixture(), 'alpha.example');
  assert.deepEqual(model.roots, ['alpha.example', 'beta.example']);
  assert.equal(model.nodes.has('gamma.example'), false);
  assert.equal(model.nodes.has('isolated.example'), false);
  assert.equal(model.nodes.get('192.0.2.1').parent, null);
  assert.equal(model.nodes.get('unique.beta.example').cluster, 'beta.example');
  assert.equal(model.nodes.get('case:1:geo:city').cluster, 'alpha.example');
  assert.equal(model.nodes.get('case:2:geo:city').cluster, 'beta.example');
  assert.deepEqual(model.threads.filter((e) => e.to === '192.0.2.1').map((e) => e.from), ['alpha.example', 'beta.example']);
  const { visible } = visibleKids(model, new Set());
  for (const id of model.shared.keys()) assert.ok(visible.has(id));
});

test('Общие сущности не пересекаются с областями отдельных дел в обоих режимах', () => {
  const model = buildModel(fixture(), 'alpha.example');
  for (const mode of ['tree', 'cloud']) {
    for (const expanded of [new Set(), defaultExpanded(model), allExpandable(model)]) {
      const layout = computeLayout(model, expanded, mode, new Map());
      assert.equal(layout.pos.size, layout.visible.size);
      const junctions = [...model.shared.keys()].map((id) => {
        const pos = layout.pos.get(id), m = layout.metrics.get(id);
        return { minX: pos.x - m.w / 2, maxX: pos.x + m.w / 2, minY: pos.y - m.h / 2, maxY: pos.y + m.h / 2 };
      });
      for (const [id, p] of layout.pos) {
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
        if (model.shared.has(id)) continue;
        const m = layout.metrics.get(id);
        for (const j of junctions) assert.ok(p.x + m.w / 2 < j.minX || p.x - m.w / 2 > j.maxX);
      }
      for (const c of layout.clouds) {
        for (const j of junctions) assert.ok(c.x + c.r < j.minX || c.x - c.r > j.maxX);
      }
    }
  }
});

test('Повтор источника сохраняет старое происхождение сущностей и добавляет новое', () => {
  const data = mergeGraph(fixture(), {
    nodes: [n('192.0.2.2', 'ip', undefined)],
    links: [l('alpha.example', '192.0.2.2', undefined)],
  }, 'alpha.example');
  assert.deepEqual(data.nodes.find((node) => node.id === '192.0.2.2').caseIds, [1, 2, 3]);
  assert.equal(buildModel(data, 'alpha.example').roots.length, 3);
});

test('Общее имя второго дела остаётся корневым узлом, а нить не образует петлю', () => {
  const data = fixture();
  data.nodes.find((node) => node.id === 'beta.example').caseIds = [1, 2];
  data.links.push(l('alpha.example', 'beta.example', [1], 'CNAME'));
  const model = buildModel(data, 'alpha.example');
  assert.equal(model.nodes.get('beta.example').cluster, 'beta.example');
  assert.ok(model.threads.some((e) => e.from === 'alpha.example' && e.to === 'beta.example'));
  assert.ok(model.threads.every((e) => e.from !== e.to));
});

test('Нормализация ответа API сохраняет метаданные дел и принадлежность рёбер', () => {
  const raw = normalizeGraphPayload({
    nodes: [{ id: 'alpha.example', group: 'root', case_ids: [1, 1, 2] }],
    links: [{ source: 'alpha.example', target: 'beta.example', label: 'CNAME', case_ids: [1] }],
    meta: { cases: [{ id: 1, domain: 'alpha.example', status: 'completed', entities_count: 7 }] },
  });
  assert.deepEqual(raw.nodes[0].caseIds, [1, 2]);
  assert.deepEqual(raw.links[0].caseIds, [1]);
  assert.equal(raw.meta.cases[0].entities, 7);
});
