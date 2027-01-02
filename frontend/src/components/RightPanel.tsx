import React, { useState } from 'react';
import { getGroup } from '../groups';
import { cleanLabel, mxPriority } from '../graph/labels';
import { evidenceType } from '../graph/connections';
import { ancestors } from '../graph/model';
import { FONT, THEME } from '../theme';
import type { Model } from '../types';
import type { SavedCase, ReverseSearchResult } from '../types';
import { reverseSearch } from '../investigations';
import { Icon } from './Icon';

interface Props {
  model: Model;
  visible: Set<string>;
  selectedId: string | null;
  onPick: (id: string) => void;
  onHide: () => void;
  onRevealConnections: (id: string) => void;
  expanded: Set<string>;
  onOpenCase?: (item: SavedCase) => void;
}

const sectionTitle: React.CSSProperties = {
  margin: '18px 0 8px',
  fontSize: 11.5,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: THEME.muted,
};

export function RightPanel({ model, visible, selectedId, onPick, onHide, onRevealConnections, expanded, onOpenCase }: Props) {
  const [reverse, setReverse] = useState<ReverseSearchResult | null>(null);
  const [reverseLoading, setReverseLoading] = useState(false);
  const [reverseError, setReverseError] = useState<string | null>(null);
  const node = selectedId ? model.nodes.get(selectedId) : undefined;
  const group = node ? getGroup(node.group) : null;

  const rows: [string, string][] = [];
  if (node) {
    rows.push(['Тип', group ? group.title : '']);
    rows.push(['Имя', cleanLabel(node.label)]);
    const prio = mxPriority(node.label);
    if (prio !== null) rows.push(['Приоритет MX', prio]);
    const details = node.raw?.details;
    if (details) for (const [k, v] of Object.entries(details)) rows.push([k, String(v)]);
  }
  const description = node?.raw?.description ?? node?.raw?.title;
  const edges = node ? model.adj.get(node.id) ?? [] : [];
  const selectedCase = model.cases.find((c) => c.domain === node?.id);
  const related = selectedCase ? model.connections.filter((c) => c.a === selectedCase.id || c.b === selectedCase.id) : [];
  const caseMembers = node?.raw?.caseIds ?? [];
  const caseButton: React.CSSProperties = { display: 'block', width: '100%', textAlign: 'left', overflowWrap: 'anywhere', fontFamily: FONT, fontSize: 12, padding: '7px 9px', border: `1px solid ${THEME.border}`, background: THEME.raised, color: THEME.text, cursor: 'pointer' };
  const needsReveal = node?.shared ? [...(model.adj.get(node.id) ?? [])].some((edge) => { const other = edge.from === node.id ? edge.to : edge.from; return ancestors(model, other).some((id) => !expanded.has(id)); }) : false;
  const canReverseSearch = node?.group === 'org' || node?.group === 'email';
  const runReverseSearch = async () => {
    if (!node || !canReverseSearch) return;
    setReverseLoading(true);
    setReverseError(null);
    try {
      setReverse(await reverseSearch(node.group as 'org' | 'email', cleanLabel(node.label)));
    } catch (error) {
      setReverseError(error instanceof Error ? error.message : 'Не удалось выполнить поиск');
    } finally {
      setReverseLoading(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', color: THEME.text, fontFamily: FONT, fontSize: 13 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 14px', height: 52, borderBottom: `1px solid ${THEME.border}` }}>
        <span style={{ flex: 1, fontWeight: 700, fontSize: 14 }}>Информация об узле</span>
        <button
          onClick={onHide}
          title="Скрыть панель"
          style={{ border: 'none', background: 'transparent', color: THEME.muted, cursor: 'pointer', display: 'flex' }}
        >
          <Icon name="x" size={16} />
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 16px 28px' }}>
        {!node || !group ? (
          <div style={{ color: THEME.dim, lineHeight: 1.7 }}>
            Нажми на узел в графе или выбери его в списке слева - здесь будут свойства и связи
            <br />
            <br />
            Повторный клик снимает подсветку
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ width: 12, height: 12, borderRadius: '50%', background: group.color, boxShadow: `0 0 10px ${group.color}`, flexShrink: 0 }} />
              <div style={{ fontSize: 16, fontWeight: 700, wordBreak: 'break-all' }}>{cleanLabel(node.label)}</div>
            </div>

            <div style={{ marginTop: 12, color: '#aab6c4', lineHeight: 1.6 }}>{group.desc}</div>

            {node.shared && (
              <>
                <div style={{ ...sectionTitle, color: THEME.thread }}>Общая сущность / {evidenceType(node.group)}</div>
                <div style={{ display: 'grid', gap: 5 }}>
                  {model.cases.filter((c) => node.shared!.includes(c.id)).map((c) => (
                    <button key={c.id} onClick={() => onPick(c.domain)} style={caseButton}><span style={{ color: THEME.thread }}>●</span> {c.domain}</button>
                  ))}
                </div>
                {needsReveal && <button style={{ ...caseButton, marginTop: 8, color: THEME.thread }} onClick={() => onRevealConnections(node.id)}>[+] Раскрыть связанные ветки</button>}
                <div style={{ color: THEME.muted, fontSize: 11, marginTop: 8 }}>Совпадение в сохранённых делах не доказывает общего владельца</div>
              </>
            )}
            {canReverseSearch && (
              <>
                <button style={{ ...caseButton, marginTop: 12, color: THEME.accent }} disabled={reverseLoading} onClick={() => void runReverseSearch()}>
                  {reverseLoading ? '[...] Ищем связанные дела' : '[>] Обратный поиск по базе'}
                </button>
                {reverseError && <div role="alert" style={{ color: THEME.thread, fontSize: 11, marginTop: 7 }}>{reverseError}</div>}
                {reverse && (
                  <div style={{ marginTop: 10, border: `1px solid ${THEME.border}`, padding: 9 }}>
                    <div style={{ color: THEME.thread, fontSize: 11, marginBottom: 7 }}>НАЙДЕНО ДЕЛ / {reverse.cases.length}</div>
                    {!reverse.cases.length && <div style={{ color: THEME.muted, fontSize: 11 }}>Совпадений среди сохранённых дел нет</div>}
                    {reverse.cases.map((item) => (
                      <button key={item.id} style={{ ...caseButton, marginTop: 5 }} onClick={() => onOpenCase?.(item)}>
                        <span style={{ color: THEME.thread }}>●</span> {item.title || item.domain}
                        {item.title && <span style={{ display: 'block', color: THEME.muted, fontSize: 10, marginTop: 3 }}>{item.domain}</span>}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            {related.length > 0 && (
              <>
                <div style={{ ...sectionTitle, color: THEME.thread }}>Связанные дела / {related.length}</div>
                {related.map((connection) => {
                  const other = model.cases.find((c) => c.id === (connection.a === selectedCase!.id ? connection.b : connection.a));
                  if (!other) return null;
                  return (
                    <details key={other.id} style={{ margin: '6px 0', padding: 8, border: `1px solid ${THEME.border}` }}>
                      <summary style={{ cursor: 'pointer', color: THEME.thread, overflowWrap: 'anywhere' }}>{other.domain} [{connection.evidence.length}]</summary>
                      <div style={{ display: 'grid', gap: 4, marginTop: 8 }}>
                        <button style={caseButton} onClick={() => onPick(other.domain)}>[&gt;] К домену</button>
                        {connection.evidence.map((id) => {
                          const n = model.nodes.get(id);
                          return n && <button key={id} style={caseButton} onClick={() => onPick(id)}><span style={{ color: getGroup(n.group).color }}>{n.group.toUpperCase()}</span> {cleanLabel(n.label)}</button>;
                        })}
                      </div>
                    </details>
                  );
                })}
              </>
            )}
            {!node.shared && !selectedCase && caseMembers.length > 0 && (
              <div style={{ marginTop: 12, fontSize: 11, color: THEME.muted }}>Дело / {model.cases.filter((c) => caseMembers.includes(c.id)).map((c) => c.domain).join(', ')}</div>
            )}

            {description && (
              <>
                <div style={sectionTitle}>Описание</div>
                <div style={{ lineHeight: 1.6, wordBreak: 'break-word' }}>{description}</div>
              </>
            )}

            <div style={sectionTitle}>Свойства</div>
            <div style={{ border: `1px solid ${THEME.border}`, borderRadius: 3, overflow: 'hidden' }}>
              {rows.map(([k, v], i) => (
                <div
                  key={`${k}-${i}`}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '38% 1fr',
                    gap: 8,
                    padding: '8px 11px',
                    borderTop: i ? `1px solid ${THEME.border}` : 'none',
                    background: i % 2 ? 'transparent' : 'rgba(255,255,255,0.02)',
                  }}
                >
                  <div style={{ color: THEME.muted }}>{k}</div>
                  <div style={{ wordBreak: 'break-word' }}>{v}</div>
                </div>
              ))}
            </div>

            <div style={sectionTitle}>Связи · {edges.length}</div>
            <div style={{ display: 'grid', gap: 6 }}>
              {edges.length === 0 && <div style={{ color: THEME.dim }}>У узла нет связей</div>}
              {edges.slice(0, 120).map((e, i) => {
                const outgoing = e.from === node.id;
                const otherId = outgoing ? e.to : e.from;
                const other = model.nodes.get(otherId);
                if (!other) return null;
                const og = getGroup(other.group);
                const hidden = !visible.has(otherId);
                return (
                  <button
                    key={`${otherId}-${i}`}
                    onClick={() => onPick(otherId)}
                    title={hidden ? 'Скрыт в графе: клик раскроет ветку и покажет узел' : cleanLabel(other.label)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '6px 9px',
                      borderRadius: 3,
                      border: `1px solid ${THEME.border}`,
                      background: THEME.raised,
                      color: other.shared ? THEME.thread : hidden ? THEME.muted : THEME.text,
                      cursor: 'pointer',
                      textAlign: 'left',
                      fontFamily: FONT,
                      fontSize: 12.5,
                    }}
                  >
                    <span style={{ color: THEME.accent, flexShrink: 0, width: 14 }}>{outgoing ? '→' : '←'}</span>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: og.color, flexShrink: 0 }} />
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {cleanLabel(other.label)}
                    </span>
                    {e.label && <span style={{ fontSize: 10.5, color: THEME.muted, flexShrink: 0 }}>{e.label}</span>}
                  </button>
                );
              })}
              {edges.length > 120 && <div style={{ color: THEME.dim }}>и ещё {edges.length - 120}</div>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
