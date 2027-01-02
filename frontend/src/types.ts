/* ───────────── То, что приходит с бэка ───────────── */

export interface RawNode {
  id: string;
  label: string;
  group: string;
  title?: string;
  description?: string;
  /** Любые пары «название → значение», показываются в панели справа */
  details?: Record<string, string>;
  caseIds?: number[];
}

export interface RawLink {
  source: string;
  target: string;
  label: string;
  caseIds?: number[];
}

export interface SourceStatus {
  ok: boolean;
  message?: string;
  ms?: number;
}

/** Метаданные ответа бэка, уже приведённые к удобному виду (см. api.ts) */
export interface SavedCase {
  id: number;
  domain: string;
  status: string;
  createdAt: string;
  updatedAt?: string;
  entities?: number;
  title?: string;
  notes?: string;
}

export interface InvestigationRun {
  id: number;
  status: string;
  startedAt: string;
  finishedAt?: string;
  sources: Record<string, SourceStatus>;
}

export interface ReverseSearchResult {
  query: string;
  kind: 'org' | 'email';
  cases: SavedCase[];
  evidence: RawNode[];
}

export interface CaseConnection {
  a: number;
  b: number;
  evidence: string[];
}

export interface GraphMeta {
  sources: Record<string, SourceStatus>;
  counts?: { entities: number; relationships: number; ips: number };
  investigationId?: number;
  investigationStatus?: string;
  runId?: number;
  cases?: SavedCase[];
}

export interface RawGraph {
  nodes: RawNode[];
  links: RawLink[];
  meta?: GraphMeta;
}

/** Ответ ручки повторной попытки: только то, что нужно добавить в граф */
export interface GraphPatch {
  nodes: RawNode[];
  links: RawLink[];
  /** Статус HTTP-проверки, если ручка её тоже выполняла */
  probe?: SourceStatus;
  /** Статус самого повторённого источника */
  status?: SourceStatus;
  investigationStatus?: string;
  sources?: Record<string, SourceStatus>;
  runId?: number;
}

/* ───────────── Модель графа ───────────── */

export type LayoutMode = 'tree' | 'cloud';

/** Узел модели: либо настоящий узел с бэка, либо виртуальная «группа» */
export interface MNode {
  id: string;
  label: string;
  group: string;
  kind: 'node' | 'group';
  raw?: RawNode;
  parent: string | null;
  children: string[];
  depth: number;
  /** id корня, к чьему «стволу» или «луку» относится узел */
  cluster: string;
  /** Для группы: сколько в ней узлов */
  count: number;
  shared?: number[];
}

export interface Edge {
  from: string;
  to: string;
  label: string;
  caseIds?: number[];
}

export interface Model {
  nodes: Map<string, MNode>;
  /** Первый корень основной, остальные это связанные домены со своей структурой */
  roots: string[];
  primary: string;
  cases: SavedCase[];
  connections: CaseConnection[];
  shared: Map<string, number[]>;
  threads: Edge[];
  /** Рёбра иерархии (в том числе через узлы-группы) */
  structure: Edge[];
  /** Настоящие связи, не вошедшие в иерархию */
  cross: Edge[];
  /** Связи, ведущие к корню связанного домена */
  bridges: Edge[];
  /** Все настоящие связи без дублей */
  links: Edge[];
  /** Настоящие связи, касающиеся узла */
  adj: Map<string, Edge[]>;
  /** Настоящие узлы по группам */
  byGroup: Map<string, string[]>;
}

export interface Point {
  x: number;
  y: number;
}

/** Облако: узел с раскрытыми детьми и круг, в который вписан весь его «клубок» */
export interface Cloud {
  id: string;
  x: number;
  y: number;
  r: number;
  /** Сколько узлов внутри: чем больше, тем ярче и крупнее облако */
  n: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
