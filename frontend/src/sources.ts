/**
 * Источники данных, которые бэк кладёт в meta.sources.
 * Чтобы подключить повторную попытку для нового источника, добавьте его сюда
 * и сделайте на бэке ручку GET /api/retry/{retryPath}?domain=...&investigation_id=...
 */
export interface SourceInfo {
  id: string;
  title: string;
  desc: string;
  /** Часть пути после /api/retry/ */
  retryPath: string;
}

export const SOURCES: SourceInfo[] = [
  { id: 'dns', title: 'DNS', desc: 'A, AAAA, NS, CNAME и TXT-записи домена', retryPath: 'dns' },
  { id: 'mail', title: 'Почта', desc: 'MX-серверы и политика SPF', retryPath: 'mail' },
  { id: 'crt.sh', title: 'crt.sh', desc: 'Поддомены из сертификатов', retryPath: 'crtsh' },
  { id: 'probe_http', title: 'HTTP-проверка', desc: 'Какие поддомены открыты, редиректят или закрыты', retryPath: 'probe_http' },
  { id: 'ripestat', title: 'RIPEstat', desc: 'Сети, ASN, апстримы и геолокация IP', retryPath: 'ripestat' },
];

export function sourceInfo(id: string): SourceInfo {
  return SOURCES.find((s) => s.id === id) ?? { id, title: id, desc: 'Источник данных', retryPath: id };
}

export function sourceOrder(id: string): number {
  const i = SOURCES.findIndex((s) => s.id === id);
  return i === -1 ? 99 : i;
}