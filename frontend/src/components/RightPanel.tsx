import React from 'react';
import { getGroup } from '../groups';
import { cleanLabel, mxPriority } from '../graph/labels';
import { FONT, THEME } from '../theme';
import type { Model } from '../types';
import { Icon } from './Icon';

interface Props {
  model: Model;
  visible: Set<string>;
  selectedId: string | null;
  onPick: (id: string) => void;
  onHide: () => void;
}

const sectionTitle: React.CSSProperties = {
  margin: '18px 0 8px',
  fontSize: 11.5,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: THEME.muted,
};

export function RightPanel({ model, visible, selectedId, onPick, onHide }: Props) {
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
            Нажмите на узел в графе или выберите его в списке слева. Здесь появятся его свойства и связи.
            <br />
            <br />
            Повторное нажатие на узел скроет подсветку связей и подсказку.
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ width: 12, height: 12, borderRadius: '50%', background: group.color, boxShadow: `0 0 10px ${group.color}`, flexShrink: 0 }} />
              <div style={{ fontSize: 16, fontWeight: 700, wordBreak: 'break-all' }}>{cleanLabel(node.label)}</div>
            </div>

            <div style={{ marginTop: 12, color: '#aab6c4', lineHeight: 1.6 }}>{group.desc}</div>

            {description && (
              <>
                <div style={sectionTitle}>Описание</div>
                <div style={{ lineHeight: 1.6, wordBreak: 'break-word' }}>{description}</div>
              </>
            )}

            <div style={sectionTitle}>Свойства</div>
            <div style={{ border: `1px solid ${THEME.border}`, borderRadius: 9, overflow: 'hidden' }}>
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
              {edges.length === 0 && <div style={{ color: THEME.dim }}>У узла нет связей.</div>}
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
                      borderRadius: 8,
                      border: `1px solid ${THEME.border}`,
                      background: THEME.raised,
                      color: hidden ? THEME.muted : THEME.text,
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