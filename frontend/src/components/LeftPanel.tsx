import React from 'react';
import type { InvestigationItem } from '../investigations';
import type { LoadStatus } from '../hooks/useGraphData';
import { FONT, THEME } from '../theme';
import type { Model, SourceStatus } from '../types';
import { GroupsList } from './GroupsList';
import { Icon } from './Icon';
import type { IconName } from './Icon';
import { InvestigationsTab } from './InvestigationsTab';
import { SearchTab } from './SearchTab';
import { SourcesList } from './SourcesList';

export type LeftTab = 'search' | 'investigations';

interface Props {
  tab: LeftTab;
  onTab: (t: LeftTab) => void;
  onHide: () => void;

  /* поиск */
  domain: string;
  onDomainChange: (v: string) => void;
  onSubmit: () => void;
  onDemo: () => void;
  onCancel: () => void;
  status: LoadStatus;
  sources: Record<string, SourceStatus> | null;
  retrying: Set<string>;
  onRetry: (source: string) => void;

  /* группы */
  model: Model;
  visible: Set<string>;
  selectedId: string | null;
  onPick: (id: string) => void;

  /* расследования */
  currentInvestigationId?: number;
  onOpenInvestigation: (item: InvestigationItem) => void;
}

const TABS: { key: LeftTab; label: string; icon: IconName }[] = [
  { key: 'search', label: 'Поиск', icon: 'search' },
  { key: 'investigations', label: 'Расследования', icon: 'folder' },
];

export function LeftPanel(p: Props) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', color: THEME.text, fontFamily: FONT }}>
      {/* переключатель вкладок */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: `1px solid ${THEME.border}` }}>
        <div
          style={{
            flex: 1,
            display: 'flex',
            gap: 3,
            padding: 3,
            borderRadius: 10,
            background: THEME.bg,
            border: `1px solid ${THEME.border}`,
          }}
        >
          {TABS.map((t) => {
            const on = p.tab === t.key;
            return (
              <button
                key={t.key}
                onClick={() => p.onTab(t.key)}
                style={{
                  flex: 1,
                  height: 30,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 7,
                  borderRadius: 7,
                  cursor: 'pointer',
                  fontFamily: FONT,
                  fontSize: 12.5,
                  fontWeight: on ? 600 : 500,
                  color: on ? THEME.text : THEME.muted,
                  background: on ? THEME.raised : 'transparent',
                  border: `1px solid ${on ? '#303846' : 'transparent'}`,
                }}
              >
                <Icon name={t.icon} size={14} />
                {t.label}
              </button>
            );
          })}
        </div>
        <button
          onClick={p.onHide}
          title="Скрыть меню"
          style={{ width: 28, height: 30, border: 'none', background: 'transparent', color: THEME.muted, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="x" size={16} />
        </button>
      </div>

      {p.tab === 'search' ? (
        <>
          <div style={{ borderBottom: `1px solid ${THEME.border}` }}>
            <SearchTab
              domain={p.domain}
              onDomainChange={p.onDomainChange}
              onSubmit={p.onSubmit}
              onDemo={p.onDemo}
              onCancel={p.onCancel}
              status={p.status}
            />
          </div>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
            {p.sources && <SourcesList sources={p.sources} retrying={p.retrying} onRetry={p.onRetry} />}
            <GroupsList model={p.model} visible={p.visible} selectedId={p.selectedId} onPick={p.onPick} />
          </div>
        </>
      ) : (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <InvestigationsTab active currentId={p.currentInvestigationId} onOpen={p.onOpenInvestigation} />
        </div>
      )}
    </div>
  );
}