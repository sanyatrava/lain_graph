import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { denseFixture } from './structure-fixture.mjs';

const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());

const { addOwnershipNodes, correlate, orderCases } = await server.ssrLoadModule('/src/graph/connections.ts');
const { buildModel, defaultExpanded, allExpandable, visibleKids } = await server.ssrLoadModule('/src/graph/model.ts');
const { computeLayout } = await server.ssrLoadModule('/src/graph/layout.ts');
const { Scene } = await server.ssrLoadModule('/src/graph/scene.ts');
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

test('Ветки двух доменов направлены наружу, общие улики центрированы', () => {
  const model = buildModel(denseFixture(), 'alpha.example');
  const layout = computeLayout(model, allExpandable(model), 'tree', new Map());
  const [left, right] = model.roots.map((id) => layout.pos.get(id));
  assert.equal(left.y, right.y);
  assert.ok(left.x < 0 && right.x > 0);
  for (const e of model.structure) {
    const a = layout.pos.get(e.from), b = layout.pos.get(e.to);
    if (!a || !b) continue;
    const sign = model.nodes.get(e.from).cluster === model.roots[0] ? -1 : 1;
    assert.ok((b.x - a.x) * sign > 0, e.to);
  }
  const cards = [...model.shared.keys()].map((id) => layout.pos.get(id));
  assert.ok(cards.every((p) => Math.abs(p.x) < 1));
  assert.ok(Math.abs(cards.reduce((sum, p) => sum + p.y, 0) / cards.length - left.y) < 1);
});

test('Физика сохраняет структуру и центральную полосу при раскрытии и смене режима', () => {
  const model = buildModel(denseFixture(), 'alpha.example');
  const scene = new Scene();
  const metrics = new Map();
  let time = 0;
  try {
    for (const [mode, expanded] of [
      ['tree', defaultExpanded(model)],
      ['tree', allExpandable(model)],
      ['cloud', allExpandable(model)],
      ['cloud', defaultExpanded(model)],
      ['tree', new Set()],
    ]) {
      const layout = computeLayout(model, expanded, mode, metrics);
      scene.retarget(model, layout, mode === 'cloud');
      for (let i = 0; i < 260; i++) scene.step(time += 17);
      assert.equal(scene.nodes.size, layout.visible.size);
      const cards = [...model.shared.keys()].map((id) => scene.nodes.get(id));
      const cardLeft = Math.min(...cards.map((n) => n.x - metrics.get(n.id).w / 2));
      const cardRight = Math.max(...cards.map((n) => n.x + metrics.get(n.id).w / 2));
      for (const [id, point] of layout.pos) {
        const n = scene.nodes.get(id);
        const m = metrics.get(id);
        assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y), id);
        assert.ok(Math.hypot(n.x - point.x, n.y - point.y) < 6, 'Узел ушёл из своей ветки: ' + id);
        if (model.shared.has(id)) continue;
        const left = model.nodes.get(id).cluster === model.roots[0];
        assert.ok(left ? n.x + m.w / 2 < cardLeft : n.x - m.w / 2 > cardRight, id);
      }
      for (const c of layout.clouds) {
        assert.ok(c.x + c.r < cardLeft || c.x - c.r > cardRight);
      }
    }
  } finally {
    scene.clear();
  }
});

test('Пустой успешный ответ crt.sh не переводит дело в ошибку', async () => {
  const { applyRetry } = await server.ssrLoadModule('/src/graph/mergeGraph.ts');
  const raw = fixture();
  const next = applyRetry(raw, 'crt.sh', {
    nodes: [], links: [], status: { ok: true },
    investigationStatus: 'completed', runId: 2,
    sources: { 'crt.sh': { ok: true }, 'probe_http': { ok: true } },
  }, 10, 'alpha.example');
  assert.equal(next.meta.sources['crt.sh'].ok, true);
  assert.equal(next.meta.investigationStatus, 'completed');
  assert.equal(next.meta.cases[0].status, 'completed');
});

test('Запоздалый ответ повтора не перезаписывает новые статусы', async () => {
  const { applyRetry } = await server.ssrLoadModule('/src/graph/mergeGraph.ts');
  const raw = fixture();
  const patch = {
    nodes: [], links: [], investigationStatus: 'completed', runId: 4,
    sources: { dns: { ok: true }, mail: { ok: true } },
  };
  const saved = applyRetry(raw, 'dns', patch, 10, 'alpha.example');
  const older = applyRetry(saved, 'mail', {
    ...patch, runId: 3, investigationStatus: 'incomplete', sources: { mail: { ok: false } },
  }, 10, 'alpha.example');
  assert.equal(older.meta.investigationStatus, 'completed');
  assert.equal(older.meta.sources.mail.ok, true);
  assert.equal(older.meta.runId, 4);
});

test('Демо показывает связанные дела, цепочку расследований и одно изолированное дело', async () => {
  const { buildDemo, selectDemoCase, DEMO_DOMAIN } = await server.ssrLoadModule('/src/demo.ts');
  const raw = buildDemo();
  const data = addOwnershipNodes(raw);
  const { shared, connections } = correlate(data);
  assert.equal(raw.meta.cases.length, 4);
  assert.deepEqual(connections.map(({ a, b }) => [a, b]), [[1, 2], [2, 3]]);
  for (const id of ['192.0.2.80', 'prefix:192.0.2.64/26', 'asn:64518', 'org:atlas network', 'email:noc@atlas-net.example', 'ns.shared.atlas-net.example']) {
    assert.deepEqual(shared.get(id), [1, 2], id);
  }
  assert.ok([...shared.values()].every((ids) => !ids.includes(4)));
  const nodes = new Map(raw.nodes.map((node) => [node.id, node]));
  for (const e of raw.links) for (const id of e.caseIds) {
    assert.ok(nodes.get(e.source).caseIds.includes(id));
    assert.ok(nodes.get(e.target).caseIds.includes(id));
  }
  const model = buildModel(raw, DEMO_DOMAIN);
  assert.deepEqual(model.roots, ['atlas.example', 'relay.example']);
  assert.ok(model.threads.length >= 12);
  assert.equal(buildModel(selectDemoCase(raw, 2), 'relay.example').roots.length, 3);
  assert.deepEqual(buildModel(selectDemoCase(raw, 4), 'archive.example').roots, ['archive.example']);
});

test('Повтор источника в демо обновляет только выбранное дело', async () => {
  const { buildDemo, buildDemoRetry, applyDemoRetry, selectDemoCase, DEMO_DOMAIN } = await server.ssrLoadModule('/src/demo.ts');
  const raw = buildDemo();
  assert.equal(raw.meta.investigationStatus, 'incomplete');
  const probe = applyDemoRetry(raw, 'probe_http', { nodes: [], links: [], status: { ok: true } }, 420, DEMO_DOMAIN);
  assert.equal(probe.meta.sources.probe_http.ok, true);
  assert.equal(probe.meta.sources['crt.sh'].ok, false);
  assert.equal(probe.meta.investigationStatus, 'incomplete');
  const patch = await buildDemoRetry('crt.sh', DEMO_DOMAIN);
  const next = applyDemoRetry(raw, 'crt.sh', patch, 420, DEMO_DOMAIN);
  assert.equal(next.meta.investigationStatus, 'completed');
  assert.equal(next.meta.sources['crt.sh'].ok, true);
  assert.equal(next.meta.sources.probe_http.ok, true);
  assert.equal(next.nodes.length, raw.nodes.length + 4);
  assert.deepEqual(next.nodes.find((n) => n.id === 'events.' + DEMO_DOMAIN).caseIds, [1]);
  assert.equal(selectDemoCase(selectDemoCase(next, 2), 1).meta.investigationStatus, 'completed');
  assert.deepEqual(next.meta.cases.slice(1), raw.meta.cases.slice(1));
  assert.equal(raw.meta.investigationStatus, 'incomplete');
});

test('Полное раскрытие и смена режима завершаются за 440 мс независимо от FPS', async () => {
  const { SETTLE_MS } = await server.ssrLoadModule('/src/graph/scene.ts');
  const model = buildModel(denseFixture(), 'alpha.example');
  const layout = (mode, expanded) => computeLayout(model, expanded, mode, new Map());
  const initial = layout('tree', defaultExpanded(model));
  const full = layout('tree', allExpandable(model));
  const cloud = layout('cloud', allExpandable(model));
  const collapsed = layout('cloud', new Set());
  for (const fps of [30, 144]) {
    const scene = new Scene();
    let time = 0;
    scene.retarget(model, initial);
    scene.step(time);
    scene.step(time += 180);
    for (const target of [full, cloud, collapsed]) {
      const start = time;
      scene.retarget(model, target, target === cloud || target === collapsed);
      scene.step(start);
      for (let t = 1000 / fps; t < SETTLE_MS; t += 1000 / fps) scene.step(start + t);
      scene.step(time = start + SETTLE_MS);
      assert.equal(scene.nodes.size, target.pos.size);
      for (const [id, point] of target.pos) {
        const node = scene.nodes.get(id);
        assert.equal(node.a, 1, id);
        assert.ok(Math.hypot(node.x - point.x, node.y - point.y) < 0.001, id);
      }
    }
    scene.retarget(model, full, false, true);
    scene.step(time += 1);
    assert.equal(scene.nodes.size, full.pos.size);
    for (const [id, point] of full.pos) assert.deepEqual([scene.nodes.get(id).x, scene.nodes.get(id).y], [point.x, point.y]);
  }
});

test('Радиальные облака не перекрывают видимые ноды и соседние поддеревья', async () => {
  const { buildDemo, DEMO_DOMAIN } = await server.ssrLoadModule('/src/demo.ts');
  for (const model of [buildModel(denseFixture(), 'alpha.example'), buildModel(buildDemo(), DEMO_DOMAIN)]) {
    const layout = computeLayout(model, allExpandable(model), 'cloud', new Map());
    const entries = [...layout.pos].filter(([id]) => !model.shared.has(id));
    for (let i = 0; i < entries.length; i++) {
      const [a, p] = entries[i];
      const ma = layout.metrics.get(a);
      const ra = ma.pill ? Math.hypot(ma.w / 2, ma.h / 2) : ma.r;
      for (const [b, q] of entries.slice(i + 1)) {
        const mb = layout.metrics.get(b);
        const rb = mb.pill ? Math.hypot(mb.w / 2, mb.h / 2) : mb.r;
        assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= ra + rb, a + ' / ' + b);
      }
    }
  }
});
