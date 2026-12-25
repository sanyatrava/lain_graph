import { normalizeGraphPayload } from './api';
import type { RawGraph } from './types';

export interface InvestigationItem {
  id: number;
  domain: string;
  status: string;
  createdAt: string;
  updatedAt?: string;
  entities?: number;
}

interface BackendInvestigationItem {
  id: number;
  status: string;
  created_at: string;
  updated_at?: string;
  root_entity_id: number;
  root_entity_value: string;
  entities_count?: number;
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
  }));
}

export async function fetchInvestigationGraph(id: number): Promise<RawGraph | null> {
  const res = await fetch(`${API_BASE}/${id}`);
  if (!res.ok) {
    throw new Error(`Ошибка загрузки графа (${res.status})`);
  }

  return normalizeGraphPayload(await res.json());
}

export async function fetchInvestigationNetwork(activeId?: number): Promise<RawGraph> {
  const query = activeId ? `?active_id=${encodeURIComponent(activeId)}` : '';
  const res = await fetch(`${API_BASE}/network${query}`);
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
    } catch {
      /* ответ без JSON */
    }
    const error = new Error(detail) as InvestigationRequestError;
    error.status = res.status;
    throw error;
  }

  return normalizeGraphPayload(await res.json());
}
