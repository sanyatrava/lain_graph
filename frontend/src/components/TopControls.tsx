import React from 'react';
import { THEME } from '../theme';
import type { LayoutMode } from '../types';
import type { IconName } from './Icon';
import { Icon } from './Icon';

interface Props {
  mode: LayoutMode;
  onMode: (m: LayoutMode) => void;
  onFit: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
}

const box: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 4,
  padding: 4,
  borderRadius: 3,
  background: 'rgba(16,22,28,0.96)',
  border: `1px solid ${THEME.border}`,
  boxShadow: '0 4px 20px #0005',
};

function ToolBtn({ icon, title, onClick }: { icon: IconName; title: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title={title}
      style={{
        width: 30,
        height: 30,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 3,
        border: 'none',
        background: 'transparent',
        color: '#aab4c3',
        cursor: 'pointer',
      }}
    >
      <Icon name={icon} size={15} />
    </button>
  );
}

/** Плавающая панель над холстом: режим отображения и управление камерой */
export function TopControls({ mode, onMode, onFit, onZoomIn, onZoomOut, onExpandAll, onCollapseAll }: Props) {
  const modes: { key: LayoutMode; icon: IconName; label: string; hint: string }[] = [
    { key: 'tree', icon: 'tree', label: 'Древо', hint: 'От домена вниз по группам' },
    { key: 'cloud', icon: 'cloud', label: 'Облака', hint: 'Радиальные группы с компактными кольцами' },
  ];

  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <div style={box}>
        {modes.map((m) => {
          const active = mode === m.key;
          return (
            <button
              key={m.key}
              onClick={() => onMode(m.key)}
              aria-pressed={active}
              title={m.hint}
              style={{
                height: 30,
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                padding: '0 12px',
                borderRadius: 3,
                cursor: 'pointer',
                fontSize: 13,
                fontFamily: 'inherit',
                background: active ? THEME.accentSoft : 'transparent',
                border: `1px solid ${active ? 'rgba(255,154,100,0.7)' : 'transparent'}`,
                color: active ? THEME.accent : THEME.muted,
              }}
            >
              <Icon name={m.icon} size={15} />
              {m.label}
            </button>
          );
        })}
      </div>

      <div style={box}>
        <ToolBtn icon="plus" title="Приблизить" onClick={onZoomIn} />
        <ToolBtn icon="minus" title="Отдалить" onClick={onZoomOut} />
        <ToolBtn icon="fit" title="Вписать граф в экран" onClick={onFit} />
        <ToolBtn icon="expandAll" title="Раскрыть все ветки" onClick={onExpandAll} />
        <ToolBtn icon="collapseAll" title="Свернуть до корня" onClick={onCollapseAll} />
      </div>
    </div>
  );
}