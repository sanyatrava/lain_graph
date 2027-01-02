import React, { useEffect, useMemo, useRef, useState } from 'react';
import { addOwnershipNodes, correlate, evidenceType, orderCases } from '../graph/connections';
import { cleanLabel } from '../graph/labels';
import { getGroup } from '../groups';
import { deleteInvestigation, fetchInvestigationNetwork, fetchInvestigationRuns, updateInvestigation } from '../investigations';
import type { InvestigationRun, RawGraph, SavedCase } from '../types';
import { FONT, THEME } from '../theme';
import { Icon } from './Icon';

interface Props {
  visible: boolean;
  currentId?: number;
  demoGraph: RawGraph | null;
  onNew: () => void;
  onOpen: (item: SavedCase, evidence?: string, demo?: boolean) => Promise<boolean>;
}

const CARD_W = 248;
const CARD_H = 122;
const GAP_X = 92;
const GAP_Y = 88;
const PAD = 42;

const button: React.CSSProperties = {
  padding: '7px 10px', border: `1px solid ${THEME.border}`, background: THEME.raised,
  color: THEME.text, font: `12px ${FONT}`, cursor: 'pointer', borderRadius: 3,
};

const STATUS: Record<string, { label: string; color: string }> = {
  incomplete: { label: 'не завершено', color: '#f0b86f' },
  completed: { label: 'завершено', color: '#67d6a0' },
  done: { label: 'завершено', color: '#67d6a0' },
  running: { label: 'в процессе', color: '#f2c94c' },
  partial: { label: 'частично', color: THEME.accent },
  failed: { label: 'ошибка', color: THEME.thread },
};

function date(iso?: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('ru-RU');
}

export function CaseBoard({ visible, currentId, demoGraph, onNew, onOpen }: Props) {
  const [raw, setRaw] = useState<RawGraph | null>(null);
  const [showDemo, setShowDemo] = useState(true);
  const activeDemo = !!demoGraph && showDemo;
  const activeId = activeDemo || !demoGraph ? currentId : undefined;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<number | null>(currentId ?? null);
  const [pair, setPair] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [opening, setOpening] = useState(false);
  const [width, setWidth] = useState(900);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number; moved: boolean } | null>(null);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftNotes, setDraftNotes] = useState('');
  const [history, setHistory] = useState<InvestigationRun[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    if (!visible || activeDemo) return;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetchInvestigationNetwork(undefined, ctrl.signal).then((data) => {
      if (ctrl.signal.aborted) return;
      if (!data.meta?.cases) throw new Error('Сервер не вернул данные доски дел');
      setRaw(data);
    }).catch((e) => {
      if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : 'Не удалось загрузить дела');
    }).finally(() => {
      if (!ctrl.signal.aborted) setLoading(false);
    });
    return () => ctrl.abort();
  }, [revision, visible, activeDemo]);

  useEffect(() => {
    if (demoGraph) setShowDemo(true);
  }, [!!demoGraph]);

  useEffect(() => {
    if (visible) { setSelected(activeId ?? null); setPair(null); }
  }, [visible, activeDemo, activeId]);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const source = activeDemo ? demoGraph : raw;
  const network = useMemo(() => source ? addOwnershipNodes(source) : null, [source]);
  const { connections, shared } = useMemo(() => network ? correlate(network) : { connections: [], shared: new Map<string, number[]>() }, [network]);
  const cases = useMemo(() => orderCases(network?.meta?.cases ?? [], connections, activeId), [network, connections, activeId]);
  const byId = useMemo(() => new Map(cases.map((c) => [c.id, c])), [cases]);
  const nodes = useMemo(() => new Map(network?.nodes.map((n) => [n.id, n]) ?? []), [network]);
  const found = query.trim().toLowerCase();
  const shown = cases.filter((c) => !found || c.domain.toLowerCase().includes(found));
  const selectedCase = selected === null ? undefined : byId.get(selected);
  useEffect(() => {
    setEditing(false);
    setHistory(null);
    setDraftTitle(selectedCase?.title ?? '');
    setDraftNotes(selectedCase?.notes ?? '');
  }, [selectedCase?.id, selectedCase?.title, selectedCase?.notes]);
  const related = connections.filter((c) => c.a === selected || c.b === selected);
  const selectedRelations = pair === null ? related : related.filter((c) => c.a === pair || c.b === pair);
  const relatedIds = new Set(related.map((c) => c.a === selected ? c.b : c.a));
  const counts = new Map<number, number>();
  for (const c of connections) {
    counts.set(c.a, (counts.get(c.a) ?? 0) + 1);
    counts.set(c.b, (counts.get(c.b) ?? 0) + 1);
  }

  const cols = Math.max(1, Math.min(4, Math.floor((width - PAD * 2 + GAP_X) / (CARD_W + GAP_X))));
  const boardW = Math.max(width, PAD * 2 + cols * CARD_W + (cols - 1) * GAP_X + GAP_X / 2);
  const boardH = Math.max(320, PAD * 2 + Math.ceil(shown.length / cols) * (CARD_H + GAP_Y));
  const positions = new Map(shown.map((c, i) => [c.id, {
    x: PAD + (i % cols) * (CARD_W + GAP_X),
    y: PAD + Math.floor(i / cols) * (CARD_H + GAP_Y),
  }]));

  const open = async (item: SavedCase, evidence?: string) => {
    setOpening(true);
    try { await onOpen(item, evidence, activeDemo); }
    finally { setOpening(false); }
  };

  const replaceCase = (next: SavedCase) => {
    setRaw((previous) => previous?.meta?.cases ? {
      ...previous,
      meta: { ...previous.meta, cases: previous.meta.cases.map((item) => item.id === next.id ? next : item) },
    } : previous);
  };

  const saveCase = async () => {
    if (!selectedCase || activeDemo) return;
    setActionBusy(true);
    try {
      const next = await updateInvestigation(selectedCase.id, { title: draftTitle.trim() || null, notes: draftNotes.trim() || null });
      replaceCase(next);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить дело');
    } finally {
      setActionBusy(false);
    }
  };

  const removeCase = async () => {
    if (!selectedCase || activeDemo || !window.confirm(`Удалить расследование ${selectedCase.domain}?`)) return;
    setActionBusy(true);
    try {
      await deleteInvestigation(selectedCase.id);
      setRaw((previous) => previous?.meta?.cases ? { ...previous, meta: { ...previous.meta, cases: previous.meta.cases.filter((item) => item.id !== selectedCase.id) } } : previous);
      setSelected(null);
      setHistory(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось удалить дело');
    } finally {
      setActionBusy(false);
    }
  };

  const loadHistory = async () => {
    if (!selectedCase || activeDemo) return;
    setHistoryLoading(true);
    try {
      setHistory(await fetchInvestigationRuns(selectedCase.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось загрузить историю');
    } finally {
      setHistoryLoading(false);
    }
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target as Element | null;
    if (target?.closest('button, input, summary, details, [data-thread]')) return;
    const el = viewport.current;
    if (!el) return;
    drag.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y, moved: false };
    el.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.hypot(dx, dy) > 4) start.moved = true;
    if (start.moved) setPan({ x: start.panX + dx, y: start.panY + dy });
  };
  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    if (viewport.current?.hasPointerCapture(event.pointerId)) viewport.current.releasePointerCapture(event.pointerId);
    window.setTimeout(() => { drag.current = null; }, 0);
  };
  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
    event.preventDefault();
    setZoom((value) => Math.max(0.72, Math.min(1.35, value * Math.exp(-event.deltaY * 0.001))));
  };

  return (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', background: THEME.bg, color: THEME.text, fontFamily: FONT, zIndex: 10, opacity: visible ? 1 : 0, transform: visible ? 'translateY(0) scale(1)' : 'translateY(12px) scale(0.985)', transition: 'opacity 0.28s ease, transform 0.28s ease', pointerEvents: visible ? 'auto' : 'none' }}>
      <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', padding: '16px 22px', gap: 12, borderBottom: `1px solid ${THEME.border}`, background: THEME.panel }}>
        <div style={{ flex: '1 1 200px' }}>
          <div style={{ fontSize: 17, fontWeight: 700 }}>Доска дел</div>
          <div style={{ color: THEME.muted, fontSize: 11, marginTop: 6 }}>
            {cases.length} дел / <span style={{ color: THEME.thread }}>{connections.length} связей</span> / {shared.size} общих сущностей {activeDemo && <span style={{ color: THEME.accent }}>/ DEMO</span>}
          </div>
        </div>
        <input aria-label="Поиск по делам" placeholder="фильтр по домену" value={query} onChange={(e) => setQuery(e.target.value)}
          style={{ ...button, cursor: 'text', width: 185, background: THEME.bg }} />
        {demoGraph && <button style={{ ...button, color: THEME.accent }} onClick={() => setShowDemo((v) => !v)}>{activeDemo ? '[ Сохранённые дела ]' : '[ Демо-дела ]'}</button>}
        {!activeDemo && <button style={button} onClick={() => setRevision((n) => n + 1)} disabled={loading} title="Обновить доску">
          <Icon name="refresh" size={13} spin={loading} /> {loading ? 'Загрузка' : 'Обновить'}
        </button>}
        <button style={{ ...button, color: THEME.accent, borderColor: THEME.accent }} onClick={onNew}>[+] Новое дело</button>
      </div>

      {!activeDemo && error && <div role="alert" style={{ padding: '10px 22px', color: THEME.thread, fontSize: 12 }}>{error}</div>}
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <div ref={viewport} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onWheel={onWheel} style={{ flex: 1, minWidth: 0, overflow: 'hidden', cursor: 'grab', userSelect: 'none', backgroundImage: 'radial-gradient(#29333c 0.8px, transparent 0.8px)', backgroundSize: '22px 22px' }}>
          <div style={{ position: 'sticky', top: 0, zIndex: 4, padding: '9px 16px', color: THEME.muted, background: '#0b0f13e8', fontSize: 11, borderBottom: `1px solid ${THEME.border}` }}>
            <span style={{ color: THEME.thread }}>●--------●</span> Общая сущность / выбери карточку или нить
          </div>
          {(activeDemo || (!loading && !error)) && !shown.length && <div style={{ padding: 32, color: THEME.muted, fontSize: 13 }}>{found ? 'Нет совпадений по фильтру' : 'Нет сохранённых дел'}</div>}
          <div style={{ position: 'relative', width: '100%', height: '100%', minWidth: boardW, minHeight: boardH }}><div style={{ position: 'absolute', left: pan.x, top: pan.y, width: boardW, height: boardH, transform: 'scale(' + zoom + ')', transformOrigin: '0 0' }}>
            <svg width={boardW} height={boardH} style={{ position: 'absolute', inset: 0, overflow: 'visible' }} aria-label="Связи между делами">
              {connections.map((c) => {
                const a = positions.get(c.a);
                const b = positions.get(c.b);
                if (!a || !b) return null;
                const active = (c.a === selected || c.b === selected) && (pair === null || c.a === pair || c.b === pair);
                const ax = a.x + CARD_W / 2;
                const bx = b.x + CARD_W / 2;
                const ay = a.y + 4;
                const by = b.y + 4;
                // Красные нитки идут по промежуткам между рядами, а не через карточки
                const sameRow = ay === by;
                const my = Math.min(ay, by) - 25;
                const gutter = Math.max(a.x, b.x) + CARD_W + GAP_X / 2;
                const path = sameRow
                  ? `M ${ax} ${ay} C ${ax} ${my}, ${bx} ${my}, ${bx} ${by}`
                  : `M ${ax} ${ay} Q ${ax} ${ay - 26} ${ax + 24} ${ay - 26} L ${gutter - 12} ${ay - 26} Q ${gutter} ${ay - 26} ${gutter} ${ay - 14} L ${gutter} ${by - 38} Q ${gutter} ${by - 26} ${gutter - 12} ${by - 26} L ${bx + 24} ${by - 26} Q ${bx} ${by - 26} ${bx} ${by}`;
                const mx = sameRow ? (ax + bx) / 2 : gutter;
                const labelY = sameRow ? ay / 8 + by / 8 + my * 3 / 4 : (ay + by) / 2 - 26;
                const activate = () => {
                  const first = c.b === selected ? c.b : c.a;
                  setSelected(first);
                  setPair(first === c.a ? c.b : c.a);
                };
                return (
                  <g data-thread key={`${c.a}:${c.b}`} style={{ cursor: 'pointer' }} onClick={activate}>
                    <title>{byId.get(c.a)?.domain} / {byId.get(c.b)?.domain}: {c.evidence.length} общих сущностей</title>
                    <path d={path} fill="none" stroke="transparent" strokeWidth="14" />
                    <path d={path} fill="none" stroke={THEME.thread} strokeWidth={active ? 2.8 : 1.5} opacity={selected === null || active ? 0.9 : 0.24} />
                    {active && <g transform={`translate(${mx},${labelY})`}>
                      <rect x={-13} y={-9} width={26} height={18} rx={2} fill={THEME.bg} stroke={THEME.thread} />
                      <text fill={THEME.thread} fontFamily={FONT} fontSize={10} textAnchor="middle" dominantBaseline="central">{c.evidence.length}</text>
                    </g>}
                  </g>
                );
              })}
            </svg>

            {shown.map((c) => {
              const p = positions.get(c.id)!;
              const active = selected === c.id;
              const related = relatedIds.has(c.id);
              const st = STATUS[c.status] ?? { label: c.status || 'неизвестно', color: THEME.muted };
              const linked = counts.get(c.id) ?? 0;
              return (
                <button key={c.id} aria-pressed={active} onClick={() => { if (drag.current?.moved) return; setSelected(active && pair === null ? null : c.id); setPair(null); }}
                  onDoubleClick={() => { if (!opening && c.entities !== 0) void open(c); }}
                  title={c.domain}
                  style={{ position: 'absolute', left: p.x, top: p.y, width: CARD_W, height: CARD_H, padding: '14px 13px 10px', textAlign: 'left', fontFamily: FONT, background: active ? '#21181d' : '#131a21', color: THEME.text, border: `1px solid ${active || related ? THEME.thread : THEME.border}`, borderRadius: 3, boxShadow: active ? '0 0 20px #f05b6425' : '0 6px 12px #0005', cursor: 'pointer', opacity: selected === null || active || related ? 1 : 0.7 }}>
                  <span style={{ position: 'absolute', left: '50%', top: -5, width: 9, height: 9, borderRadius: '50%', transform: 'translateX(-50%)', background: linked ? THEME.thread : THEME.dim, boxShadow: linked ? '0 0 8px #f05b6480' : 'none' }} />
                  <span style={{ display: 'flex', fontSize: 10, gap: 8, color: THEME.muted }}>
                    <span style={{ flex: 1 }}>CASE / {c.id.toString().padStart(3, '0')}</span>
                    <span style={{ color: st.color }}>{st.label}</span>
                  </span>
                  <span style={{ display: 'block', fontWeight: 700, fontSize: 14, marginTop: 10, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.title || c.domain}</span>
                  {c.title && <span style={{ display: 'block', marginTop: 2, fontSize: 10, color: THEME.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.domain}</span>}
                  <span style={{ display: 'block', marginTop: 7, fontSize: 11, color: THEME.muted }}>{date(c.updatedAt ?? c.createdAt)} / {c.entities ?? 0} узлов</span>
                  <span style={{ display: 'block', marginTop: 9, fontSize: 11, color: linked ? THEME.thread : THEME.dim }}>[{linked ? '+' : '-'}] {linked} связанных дел {c.id === activeId && <span style={{ color: THEME.accent }}>/ открыто</span>}</span>
                </button>
              );
            })}
          </div>
          </div>
        </div>

        <aside style={{ flex: '0 0 clamp(230px, 30vw, 350px)', minWidth: 0, overflow: 'auto', borderLeft: `1px solid ${THEME.border}`, background: THEME.panel, padding: '18px 16px', boxSizing: 'border-box' }}>
          {!selectedCase ? (
            <div style={{ color: THEME.muted, fontSize: 12, lineHeight: 1.65 }}>Выбери дело на доске - здесь будут общие сущности и переходы к графу</div>
          ) : (
            <>
              <div style={{ color: THEME.muted, fontSize: 11 }}>CASE / {selectedCase.id}</div>
              <h2 style={{ fontSize: 17, margin: '8px 0 4px', overflowWrap: 'anywhere' }}>{selectedCase.title || selectedCase.domain}</h2>
              {selectedCase.title && <div style={{ color: THEME.muted, fontSize: 11, marginBottom: 10 }}>{selectedCase.domain}</div>}
              <button style={{ ...button, width: '100%', color: THEME.accent }} disabled={opening || selectedCase.entities === 0} onClick={() => void open(selectedCase)}>{opening ? 'Открываем' : '[&gt;] Открыть граф'}</button>
              {!activeDemo && !editing && <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <button style={{ ...button, flex: 1 }} onClick={() => setEditing(true)}>[~] Изменить</button>
                <button style={{ ...button, flex: 1 }} onClick={() => void loadHistory()} disabled={historyLoading}>{historyLoading ? '[...]' : '[i] История'}</button>
                <button style={{ ...button, color: THEME.thread }} onClick={() => void removeCase()} disabled={actionBusy}>[x]</button>
              </div>}
              {!activeDemo && editing && <div style={{ marginTop: 10, display: 'grid', gap: 7 }}>
                <input value={draftTitle} onChange={(e) => setDraftTitle(e.target.value)} placeholder="Название дела" maxLength={120} style={{ ...button, background: THEME.bg, cursor: 'text' }} />
                <textarea value={draftNotes} onChange={(e) => setDraftNotes(e.target.value)} placeholder="Заметки" maxLength={4000} rows={4} style={{ ...button, background: THEME.bg, cursor: 'text', resize: 'vertical' }} />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button style={{ ...button, color: THEME.accent, flex: 1 }} onClick={() => void saveCase()} disabled={actionBusy}>{actionBusy ? '[...]' : '[+] Сохранить'}</button>
                  <button style={{ ...button, flex: 1 }} onClick={() => setEditing(false)}>[x] Отмена</button>
                </div>
              </div>}
              {history && !activeDemo && <div style={{ marginTop: 12, borderTop: `1px solid ${THEME.border}`, paddingTop: 10 }}>
                <div style={{ color: THEME.thread, fontSize: 11 }}>ИСТОРИЯ ЗАПУСКОВ / {history.length}</div>
                {history.length === 0 && <div style={{ color: THEME.muted, fontSize: 11, marginTop: 6 }}>Запусков пока нет</div>}
                {history.slice(0, 8).map((run) => <div key={run.id} style={{ padding: '7px 0', borderBottom: `1px solid ${THEME.border}`, fontSize: 11 }}>
                  <div><span style={{ color: run.status === 'finished' ? '#67d6a0' : THEME.thread }}>RUN / {run.id}</span> <span style={{ color: THEME.muted }}>{date(run.startedAt)}</span></div>
                  <div style={{ color: THEME.muted, marginTop: 3 }}>{Object.entries(run.sources).map(([source, status]) => `${source}:${status.ok ? 'ok' : 'error'}`).join(' / ')}</div>
                </div>)}
              </div>}
              <div style={{ color: THEME.thread, marginTop: 22, fontSize: 12 }}>СВЯЗАННЫЕ ДЕЛА / {related.length}</div>
              {!related.length && <p style={{ color: THEME.muted, fontSize: 12 }}>Общих сущностей пока не найдено</p>}
              {pair !== null && <button style={{ ...button, marginTop: 8 }} onClick={() => setPair(null)}>[x] Все связи дела</button>}
              {selectedRelations.map((c) => {
                const other = byId.get(c.a === selected ? c.b : c.a);
                if (!other) return null;
                return (
                  <details key={other.id} open={selectedRelations.length <= 3} style={{ marginTop: 12, border: `1px solid ${THEME.border}`, padding: 10, fontSize: 12 }}>
                    <summary style={{ cursor: 'pointer', color: THEME.text, overflowWrap: 'anywhere' }}><span style={{ color: THEME.thread }}>●</span> {other.domain} [{c.evidence.length}]</summary>
                    <button style={{ ...button, margin: '8px 0', width: '100%' }} onClick={() => { setSelected(other.id); setPair(null); }}>[&gt;] Выбрать дело</button>
                    <div style={{ display: 'grid', gap: 5 }}>
                      {c.evidence.map((id) => {
                        const n = nodes.get(id);
                        if (!n) return null;
                        return (
                          <button key={id} style={{ ...button, padding: '7px 8px', textAlign: 'left', overflowWrap: 'anywhere' }} disabled={opening} onClick={() => void open(selectedCase, id)}>
                            <span style={{ color: getGroup(n.group).color, fontSize: 10, display: 'block' }}>{n.group.toUpperCase()} / {evidenceType(n.group)}</span>
                            <span style={{ display: 'block', marginTop: 3 }}>{cleanLabel(n.label)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </details>
                );
              })}
              <p style={{ color: THEME.muted, fontSize: 11, lineHeight: 1.6, marginTop: 20 }}>Совпадение сети, контакта или DNS-провайдера - зацепка для проверки, а не доказательство общего владельца</p>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
