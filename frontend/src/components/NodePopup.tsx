import React from 'react';
import { getGroup } from '../groups';
import { cleanLabel, shorten } from '../graph/labels';
import { THEME } from '../theme';
import type { Model, MNode } from '../types';

interface Props {
  node: MNode;
  model: Model;
  /** Сюда GraphCanvas каждый кадр пишет позицию */
  innerRef: React.RefObject<HTMLDivElement>;
}

/** Всплывающая карточка рядом с выбранным узлом */
export function NodePopup({ node, model, innerRef }: Props) {
  const group = getGroup(node.group);
  const details = node.raw?.details ? Object.entries(node.raw.details).slice(0, 3) : [];
  const description = node.raw?.description ?? node.raw?.title;
  const links = model.adj.get(node.id)?.length ?? 0;

  const box: React.CSSProperties = {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 260,
    padding: '10px 12px',
    borderRadius: 10,
    background: 'rgba(21,26,33,0.96)',
    border: `1px solid ${THEME.border}`,
    boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
    pointerEvents: 'none',
    display: 'none',
    fontSize: 12,
    lineHeight: 1.45,
    color: THEME.text,
    zIndex: 5,
  };

  return (
    <div ref={innerRef} style={box}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ width: 10, height: 10, borderRadius: '50%', background: group.color, flexShrink: 0 }} />
        <strong style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {shorten(cleanLabel(node.label), 34)}
        </strong>
      </div>
      <div style={{ color: THEME.muted, marginTop: 2 }}>{group.title}</div>
      {node.shared && <div style={{ color: THEME.thread, marginTop: 4 }}>Общая сущность / {node.shared.length} дел</div>}

      {description && (
        <div style={{ marginTop: 8, color: '#b4bfcd', wordBreak: 'break-word' }}>{shorten(description, 120)}</div>
      )}
      {details.map(([k, v]) => (
        <div key={k} style={{ marginTop: 6, display: 'flex', gap: 8 }}>
          <span style={{ color: THEME.muted, flexShrink: 0 }}>{k}</span>
          <span style={{ wordBreak: 'break-word' }}>{shorten(String(v), 44)}</span>
        </div>
      ))}
      <div style={{ marginTop: 8, color: THEME.accent }}>Связей: {links} / повторный клик скроет подсветку</div>
    </div>
  );
}