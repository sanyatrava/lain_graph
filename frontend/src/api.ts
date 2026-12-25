import { sourceInfo } from './sources';
import type { GraphMeta, GraphPatch, RawGraph, RawLink, RawNode, SavedCase, SourceStatus } from './types';

export const API_BASE = '/api';
export const API_URL = `${API_BASE}/dns-graph`;

/* ───────────── Приведение ответа бэка к типам фронта ───────────── */

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

function normalizeDetails(d: unknown): Record<string, string> | undefined {
  if (!isRec(d)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(d)) {
    if (v === null || v === undefined || v === '') continue;
    out[k] = typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function caseIds(value: unknown): number[] | undefined {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is number => typeof id === 'number'))] : undefined;
}

function normalizeCases(value: unknown): SavedCase[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter(isRec).flatMap((item) => {
    if (typeof item.id !== 'number' || typeof item.domain !== 'string') return [];
    return [{
      id: item.id,
      domain: item.domain,
      status: typeof item.status === 'string' ? item.status : '',
      createdAt: typeof item.created_at === 'string' ? item.created_at : '',
      updatedAt: typeof item.updated_at === 'string' ? item.updated_at : undefined,
      entities: typeof item.entities_count === 'number' ? item.entities_count : undefined,
    }];
  });
}

function normalizeNodes(list: unknown): RawNode[] {
  if (!Array.isArray(list)) return [];
  const out: RawNode[] = [];
  for (const item of list) {
    if (!isRec(item) || typeof item.id !== 'string') continue;
    out.push({
      id: item.id,
      label: typeof item.label === 'string' ? item.label : item.id,
      group: typeof item.group === 'string' ? item.group : 'other',
      title: typeof item.title === 'string' ? item.title : undefined,
      description: typeof item.description === 'string' ? item.description : undefined,
      details: normalizeDetails(item.details),
      caseIds: caseIds(item.case_ids),
    });
  }
  return out;
}

function normalizeLinks(list: unknown): RawLink[] {
  if (!Array.isArray(list)) return [];
  const out: RawLink[] = [];
  for (const item of list) {
    if (!isRec(item) || typeof item.source !== 'string' || typeof item.target !== 'string') continue;
    out.push({ source: item.source, target: item.target, label: typeof item.label === 'string' ? item.label : '', caseIds: caseIds(item.case_ids) });
  }
  return out;
}

function normalizeStatus(v: unknown): SourceStatus | null {
  if (!isRec(v) || typeof v.ok !== 'boolean') return null;
  return {
    ok: v.ok,
    message: typeof v.message === 'string' && v.message ? v.message : undefined,
    ms: typeof v.ms === 'number' ? v.ms : undefined,
  };
}

/**
 * В meta.sources бэк кладёт и статусы источников, и числа investigation_id / run_id.
 * Здесь они разделяются: статусы остаются в sources, id уходят в отдельные поля.
 */
export function normalizeMeta(meta: unknown): GraphMeta | undefined {
  if (!isRec(meta)) return undefined;
  const raw = isRec(meta.sources) ? meta.sources : {};
  const sources: Record<string, SourceStatus> = {};
  let investigationId: number | undefined;
  let runId: number | undefined;

  for (const [key, value] of Object.entries(raw)) {
    if (key === 'investigation_id' && typeof value === 'number') investigationId = value;
    else if (key === 'run_id' && typeof value === 'number') runId = value;
    else {
      const st = normalizeStatus(value);
      if (st) sources[key] = st;
    }
  }
  if (typeof meta.investigation_id === 'number') investigationId = meta.investigation_id;

  let counts: GraphMeta['counts'];
  if (isRec(meta.counts)) {
    const c = meta.counts;
    counts = {
      entities: typeof c.entities === 'number' ? c.entities : 0,
      relationships: typeof c.relationships === 'number' ? c.relationships : 0,
      ips: typeof c.ips === 'number' ? c.ips : 0,
    };
  }
  return { sources, counts, investigationId, runId, cases: normalizeCases(meta.cases) };
}

export function describeError(e: unknown, timedOut: boolean, timeoutSec: number): string {
  if (e instanceof DOMException && e.name === 'AbortError') {
    return timedOut ? `Бэкенд не ответил за ${timeoutSec} с.` : 'Запрос отменён.';
  }
  if (e instanceof TypeError) return 'Нет связи с бэкендом: сервер не запущен или блокирует CORS.';
  if (e instanceof Error) return e.message;
  return 'Неизвестная ошибка';
}

async function readJson(response: Response): Promise<Rec> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* тело ответа не JSON */
  }
  return isRec(body) ? body : {};
}

export function normalizeGraphPayload(payload: unknown): RawGraph {
  const body = isRec(payload) ? payload : {};
  if (!Array.isArray(body.nodes) || !Array.isArray(body.links)) throw new Error('В ответе нет nodes или links');
  return { nodes: normalizeNodes(body.nodes), links: normalizeLinks(body.links), meta: normalizeMeta(body.meta) };
}

/* ───────────── Запросы ───────────── */

export async function fetchGraph(domain: string, signal: AbortSignal): Promise<RawGraph> {
  const response = await fetch(`${API_URL}?domain=${encodeURIComponent(domain)}`, { signal });
  const body = await readJson(response);

  if (!response.ok) {
    const detail = typeof body.detail === 'string' ? `: ${body.detail}` : '';
    throw new Error(`Бэкенд ответил HTTP ${response.status}${detail}`);
  }
  // бэк отдаёт ошибки со статусом 200 и полем error
  if (typeof body.error === 'string' && body.error) throw new Error(body.error);
  return normalizeGraphPayload(body);
}

/**
 * Повторная попытка одного источника через общий эндпоинт GET /api/retry/{path}
 * Ответ: { nodes, links, data }, где data это статус HTTP-проверки (если она выполнялась).
 */
export async function retrySource(
  source: string,
  domain: string,
  investigationId: number | undefined,
  signal: AbortSignal
): Promise<GraphPatch> {
  const path = sourceInfo(source).retryPath;
  if (investigationId === undefined) {
    throw new Error('У графа нет investigation_id: расследование не сохранено на бэке.');
  }

  const url = `${API_BASE}/retry/${path}?domain=${encodeURIComponent(domain)}&investigation_id=${investigationId}`;
  const response = await fetch(url, { signal });
  const body = await readJson(response);

  if (response.status === 404) throw new Error(`Источник ${sourceInfo(source).title} пока не поддерживает повторный запрос`);
  if (!response.ok) {
    const detail = typeof body.detail === 'string' ? `: ${body.detail}` : '';
    throw new Error(`Бэкенд ответил HTTP ${response.status}${detail}`);
  }
  if (typeof body.error === 'string' && body.error) throw new Error(body.error);

  return {
    nodes: normalizeNodes(body.nodes),
    links: normalizeLinks(body.links),
    status: normalizeStatus(body.data) ?? undefined,
    probe: source === 'crt.sh' ? normalizeStatus(body.probe) ?? undefined : undefined,
  };
}
