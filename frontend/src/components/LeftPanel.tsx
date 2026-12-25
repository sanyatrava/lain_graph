import React from 'react';
import type { InvestigationItem } from '../investigations';
import type { LoadStatus } from '../hooks/useGraphData';
import { FONT, THEME } from '../theme';
import type { Model, SourceStatus } from '../types';
import { GroupsList } from './GroupsList';
import { Icon } from './Icon';
import { InvestigationsTab } from './InvestigationsTab';
import { SourcesList } from './SourcesList';

interface Props {
  onHide: () => void;
  status: LoadStatus;
  onStart: (domain: string) => Promise<{ ok: boolean; message?: string; duplicate?: boolean }>;
  onDemo: () => void;
  sources: Record<string, SourceStatus> | null;
  retrying: Set<string>;
  onRetry: (source: string) => void;
  model: Model;
  visible: Set<string>;
  selectedId: string | null;
  onPick: (id: string) => void;
  currentInvestigationId?: number;
  onOpenInvestigation: (item: InvestigationItem) => void;
}

export function LeftPanel(p: Props) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', color: THEME.text, fontFamily: FONT }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderBottom: `1px solid ${THEME.border}` }}>
        <div style={{ flex: 1 }}>
          <div style={{ color: THEME.accent, fontSize: 11, letterSpacing: '0.14em' }}>L A I N // CASES</div>
          <div style={{ marginTop: 4, color: THEME.text, fontSize: 14, fontWeight: 700 }}>Расследования</div>
        </div>
        <button
          onClick={p.onHide}
          title="Скрыть меню"
          style={{ width: 28, height: 30, border: 'none', background: 'transparent', color: THEME.muted, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          <Icon name="x" size={16} />
        </button>
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <InvestigationsTab
          active
          currentId={p.currentInvestigationId}
          status={p.status}
          onStart={p.onStart}
          onDemo={p.onDemo}
          onOpen={p.onOpenInvestigation}
        />
        {p.sources && <SourcesList sources={p.sources} retrying={p.retrying} onRetry={p.onRetry} />}
        <GroupsList model={p.model} visible={p.visible} selectedId={p.selectedId} onPick={p.onPick} />
      </div>
    </div>
  );
}
