import { normalizeGraphPayload } from './api';
import type { InvestigationRun, RawGraph, ReverseSearchResult, SavedCase, SourceStatus } from './types';

export type InvestigationItem = SavedCase;

interface BackendInvestigationItem {
  id: number;
  status: string;
  created_at: string;
  updated_at?: string;
  root_entity_id: number;
  root_entity_value: string;
  entities_count?: number;
  title?: string | null;
  notes?: string | null;
}

const API_BASE = '/api/investigations';

export interface InvestigationRequestError extends Error {
  status?: number;
}

export async function fetchInvestigations(): Promise<InvestigationItem[]> {
  const res = await fetch(API_BASE);
  if (!res.ok) {
    throw new Error(`Ошибка загрузки списка (${res.status})`);
  }

  const data: BackendInvestigationItem[] = await res.json();

  return data.map((row) => ({
    id: row.id,
    domain: row.root_entity_value,
    status: row.status === 'completed' ? 'done' : row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    entities: row.entities_count,
    title: row.title ?? undefined,
    notes: row.notes ?? undefined,
  }));
}

export async function updateInvestigation(id: number, changes: { title?: string | null; notes?: string | null }): Promise<InvestigationItem> {
  const res = await fetch(`${API_BASE}/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(changes),
  });
  if (!res.ok) throw new Error(`Ошибка изменения дела (${res.status})`);
  const row: BackendInvestigationItem = await res.json();
  return {
    id: row.id,
    domain: row.root_entity_value,
    status: row.status === 'completed' ? 'done' : row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    entities: row.entities_count,
    title: row.title ?? undefined,
    notes: row.notes ?? undefined,
  };
}

export async function deleteInvestigation(id: number): Promise<void> {
  const res = await fetch(`${API_BASE}/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Ошибка удаления дела (${res.status})`);
}

export async function fetchInvestigationRuns(id: number): Promise<InvestigationRun[]> {
  const res = await fetch(`${API_BASE}/${id}/runs`);
  if (!res.ok) throw new Error(`Ошибка загрузки истории (${res.status})`);
  const rows: Array<{ id: number; status: string; started_at: string; finished_at?: string; sources?: Record<string, SourceStatus> }> = await res.json();
  return rows.map((row) => ({ id: row.id, status: row.status, startedAt: row.started_at, finishedAt: row.finished_at, sources: row.sources ?? {} }));
}

export async function reverseSearch(kind: 'org' | 'email', value: string): Promise<ReverseSearchResult> {
  const query = new URLSearchParams({ kind, value });
  const res = await fetch(`${API_BASE}/reverse-search?${query}`);
  if (!res.ok) {
    let message = `Ошибка обратного поиска (${res.status})`;
    try { const body = await res.json(); if (typeof body.detail === 'string') message = body.detail; } catch { /* ответ без JSON */ }
    throw new Error(message);
  }
  const body = await res.json();
  return {
    query: typeof body.query === 'string' ? body.query : value,
    kind,
    cases: Array.isArray(body.cases) ? body.cases.map((row: BackendInvestigationItem) => ({
      id: row.id,
      domain: row.root_entity_value,
      status: row.status === 'completed' ? 'done' : row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      entities: row.entities_count,
      title: row.title ?? undefined,
      notes: row.notes ?? undefined,
    })) : [],
    evidence: Array.isArray(body.evidence) ? body.evidence : [],
  };
}

export async function fetchInvestigationGraph(id: number): Promise<RawGraph | null> {
  const res = await fetch(`${API_BASE}/${id}`);
  if (!res.ok) {
    throw new Error(`Ошибка загрузки графа (${res.status})`);
  }

  return normalizeGraphPayload(await res.json());
}

export async function fetchInvestigationNetwork(activeId?: number, signal?: AbortSignal): Promise<RawGraph> {
  const query = activeId ? `?active_id=${encodeURIComponent(activeId)}` : '';
  const res = await fetch(`${API_BASE}/network${query}`, { signal });
  if (!res.ok) {
    throw new Error(`Ошибка загрузки общей сети (${res.status})`);
  }

  return normalizeGraphPayload(await res.json());
}

export async function startInvestigation(domain: string, signal?: AbortSignal): Promise<RawGraph> {
  const res = await fetch(API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ domain }),
    signal,
  });

  if (!res.ok) {
    let detail = `Ошибка запуска расследования (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body.detail === 'string' && body.detail) detail = body.detail;
      else if (Array.isArray(body.detail) && typeof body.detail[0]?.msg === 'string') {
        detail = body.detail[0].msg.replace(/^Value error, /, '');
      }
    } catch {
      /* ответ без JSON */
    }
    const error = new Error(detail) as InvestigationRequestError;
    error.status = res.status;
    throw error;
  }

  return normalizeGraphPayload(await res.json());
}
