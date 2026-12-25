import { useCallback, useRef, useState } from 'react';
import { describeError, fetchGraph, retrySource } from '../api';
import { buildDemo, buildDemoRetry, DEMO_DOMAIN } from '../demo';
import { applyRetry, withSourceStatus } from '../graph/mergeGraph';
import { fetchInvestigationNetwork, startInvestigation } from '../investigations';
import type { InvestigationItem } from '../investigations';
import type { RawGraph } from '../types';

export type LoadStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; ms: number; nodes: number; at: string }
  | { kind: 'error'; message: string };

const REQUEST_TIMEOUT_MS = 90_000;
const RETRY_TIMEOUT_MS = 60_000;

const now = () => new Date().toLocaleTimeString('ru-RU');

export function useGraphData() {
  const [raw, setRaw] = useState<RawGraph | null>(null);
  /** Меняется только при полной загрузке графа, но не при дополнении после повтора источника */
  const [graphKey, setGraphKey] = useState(0);
  /** Домен загруженного графа */
  const [domain, setDomain] = useState('');
  const [status, setStatus] = useState<LoadStatus>({ kind: 'idle' });
  const [retrying, setRetrying] = useState<Set<string>>(new Set());

  const abortRef = useRef<AbortController | null>(null);
  const retryRef = useRef(new Map<string, AbortController>());
  const demoRef = useRef(false);
  const domainRef = useRef('');
  const rawRef = useRef<RawGraph | null>(null);
  rawRef.current = raw;
  domainRef.current = domain;

  const replaceGraph = useCallback((data: RawGraph, forDomain: string, isDemo: boolean) => {
    retryRef.current.forEach((c) => c.abort());
    retryRef.current.clear();
    setRetrying(new Set());
    demoRef.current = isDemo;
    setRaw(data);
    setDomain(forDomain);
    setGraphKey((k) => k + 1);
  }, []);

  /* ───── поиск домена ───── */
  const load = useCallback(
    async (input: string) => {
      const d = input.trim().toLowerCase().replace(/\.$/, '');
      if (!d) return;

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      let timedOut = false;
      const timer = window.setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, REQUEST_TIMEOUT_MS);
      const t0 = performance.now();
      setStatus({ kind: 'loading' });

      try {
        const data = await fetchGraph(d, ctrl.signal);
        replaceGraph(data, d, false);
        setStatus({ kind: 'ok', ms: performance.now() - t0, nodes: data.nodes.length, at: now() });
      } catch (e) {
        setStatus({ kind: 'error', message: describeError(e, timedOut, REQUEST_TIMEOUT_MS / 1000) });
      } finally {
        window.clearTimeout(timer);
        if (abortRef.current === ctrl) abortRef.current = null;
      }
    },
    [replaceGraph]
  );

  const cancel = useCallback(() => abortRef.current?.abort(), []);

  const loadDemo = useCallback(() => {
    abortRef.current?.abort();
    const data = buildDemo();
    replaceGraph(data, DEMO_DOMAIN, true);
    setStatus({ kind: 'ok', ms: 0, nodes: data.nodes.length, at: now() });
  }, [replaceGraph]);

  /* ───── расследования ───── */
  const start = useCallback(
    async (input: string): Promise<{ ok: boolean; message?: string; duplicate?: boolean }> => {
      const d = input.trim().toLowerCase().replace(/\.$/, '');
      if (!d) return { ok: false, message: 'Укажи домен для расследования' };

      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setStatus({ kind: 'loading' });
      const t0 = performance.now();

      try {
        const data = await startInvestigation(d, ctrl.signal);
        let graph = data;
        if (data.meta?.investigationId) {
          try {
            const network = await fetchInvestigationNetwork(data.meta.investigationId, ctrl.signal);
            if (network.nodes.some((n) => n.caseIds?.includes(data.meta!.investigationId!))) {
              graph = { ...network, meta: { ...data.meta, ...network.meta, sources: data.meta.sources, runId: data.meta.runId } };
            }
          } catch {
            /* новое расследование уже сохранено, можно показать его локальный граф */
          }
        }
        if (ctrl.signal.aborted) return { ok: false, message: 'Запрос отменён' };
        replaceGraph(graph, d, false);
        setStatus({ kind: 'ok', ms: performance.now() - t0, nodes: graph.nodes.length, at: now() });
        return { ok: true };
      } catch (e) {
        const duplicate = typeof e === 'object' && e !== null && 'status' in e && e.status === 409;
        const message = e instanceof Error ? e.message : 'Не удалось начать расследование';
        if (abortRef.current === ctrl) setStatus({ kind: 'error', message });
        return { ok: false, message, duplicate };
      } finally {
        if (abortRef.current === ctrl) abortRef.current = null;
      }
    },
    [replaceGraph]
  );

  const openInvestigation = useCallback(
    async (item: InvestigationItem): Promise<{ ok: boolean; message?: string }> => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const data = await fetchInvestigationNetwork(item.id, ctrl.signal);
        if (!data.nodes.some((n) => n.caseIds?.includes(item.id))) throw new Error('В деле пока нет сохранённых сущностей');
        if (ctrl.signal.aborted) return { ok: false, message: 'Запрос отменён' };
        const withId: RawGraph = {
          ...data,
          meta: { sources: {}, ...data.meta, investigationId: data.meta?.investigationId ?? item.id },
        };
        replaceGraph(withId, item.domain.toLowerCase(), false);
        setStatus({ kind: 'ok', ms: 0, nodes: data.nodes.length, at: now() });
        return { ok: true };
      } catch (e) {
        return { ok: false, message: describeError(e, false, 0) };
      } finally {
        if (abortRef.current === ctrl) abortRef.current = null;
      }
    },
    [replaceGraph]
  );

  /* ───── повторная попытка одного источника ───── */
  const retry = useCallback(async (source: string) => {
    const base = rawRef.current;
    if (!base || retryRef.current.has(source)) return;

    const ctrl = new AbortController();
    retryRef.current.set(source, ctrl);
    setRetrying((s) => new Set(s).add(source));
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, RETRY_TIMEOUT_MS);
    const t0 = performance.now();
    const protectedId = domainRef.current;

    try {
      const patch = demoRef.current
        ? await buildDemoRetry(source)
        : await retrySource(source, domainRef.current, base.meta?.investigationId, ctrl.signal);
      if (retryRef.current.get(source) !== ctrl) return;
      const ms = Math.round(performance.now() - t0);
      setRaw((prev) => (prev ? applyRetry(prev, source, patch, ms, protectedId) : prev));
    } catch (e) {
      if (retryRef.current.get(source) !== ctrl) return;
      const ms = Math.round(performance.now() - t0);
      const message = describeError(e, timedOut, RETRY_TIMEOUT_MS / 1000);
      setRaw((prev) => (prev ? withSourceStatus(prev, source, { ok: false, message, ms }) : prev));
    } finally {
      window.clearTimeout(timer);
      if (retryRef.current.get(source) === ctrl) {
        retryRef.current.delete(source);
        setRetrying((s) => {
          const n = new Set(s);
          n.delete(source);
          return n;
        });
      }
    }
  }, []);

  return { raw, graphKey, domain, status, retrying, load, start, loadDemo, cancel, retry, openInvestigation };
}
