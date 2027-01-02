/**
 * Источники данных, которые бэк кладёт в meta.sources.
 * Чтобы подключить источник, добавьте его сюда и обработайте его в общем эндпоинте повторной попытки
 */
export interface SourceInfo {
  id: string;
  title: string;
  desc: string;
  /** Идентификатор источника в общем эндпоинте повторной попытки */
  retryPath: string;
}

export const SOURCES: SourceInfo[] = [
  { id: 'dns', title: 'DNS', desc: 'A, AAAA, NS, CNAME и TXT-записи домена', retryPath: 'dns' },
  { id: 'mail', title: 'Почта', desc: 'MX-серверы и политика SPF', retryPath: 'mail' },
  { id: 'crt.sh', title: 'crt.sh', desc: 'Поддомены из сертификатов', retryPath: 'crt.sh' },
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
