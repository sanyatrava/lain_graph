/** «MX: host (prio:0)» -> «host» */
export function cleanLabel(label: string): string {
  return label.replace(/^(MX|NS):\s*/, '').replace(/\s*\(prio:\d+\)\s*$/, '');
}

export function shorten(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function mxPriority(label: string): string | null {
  const m = label.match(/prio:(\d+)/);
  return m ? m[1] : null;
}