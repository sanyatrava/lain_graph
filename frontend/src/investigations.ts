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

  const data: RawGraph = await res.json();
  return data;
}
