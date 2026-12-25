import React from 'react';
import { useInvestigations } from '../hooks/useInvestigations';
import type { InvestigationItem } from '../investigations';
import { FONT, THEME } from '../theme';
import { Icon } from './Icon';

interface Props {
  active: boolean;
  /** id расследования, граф которого сейчас на экране */
  currentId?: number;
  onOpen: (item: InvestigationItem) => void;
}

const STATUS: Record<string, { label: string; color: string }> = {
  done: { label: 'завершено', color: '#4cd18a' },
  running: { label: 'идёт', color: '#f2c94c' },
  partial: { label: 'не полностью', color: '#ff9a64' },
  failed: { label: 'ошибка', color: '#ff6b78' },
};

function fmtDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/**
 * Вкладка «Расследования». Список приходит из useInvestigations -> fetchInvestigations()
 * (src/investigations.ts). Клик по карточке вызывает onOpen: загрузка графа тоже там.
 */
export function InvestigationsTab({ active, currentId, onOpen }: Props) {
  const { items, loading, error, reload } = useInvestigations(active);

  return (
    <div style={{ fontFamily: FONT, fontSize: 13, color: THEME.text }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 14px 8px' }}>
        <span style={{ flex: 1, fontSize: 11.5, letterSpacing: '0.06em', textTransform: 'uppercase', color: THEME.muted }}>
          Начатые расследования
        </span>
        <button
          onClick={() => void reload()}
          title="Обновить список"
          style={{ border: 'none', background: 'transparent', color: THEME.muted, cursor: 'pointer', display: 'flex' }}
        >
          <Icon name="refresh" size={14} spin={loading} />
        </button>
      </div>

      

      {error && <div style={{ margin: '0 14px 10px', color: '#ff6b78', fontSize: 12 }}>{error}</div>}
      {!loading && !error && items.length === 0 && (
        <div style={{ padding: '4px 14px', color: THEME.dim }}>Расследований пока нет.</div>
      )}

      <div style={{ display: 'grid', gap: 6, padding: '0 12px 16px' }}>
        {items.map((it) => {
          const st = STATUS[it.status] ?? { label: it.status, color: THEME.muted };
          const current = it.id === currentId;
          return (
            <button
              key={it.id}
              onClick={() => onOpen(it)}
              style={{
                display: 'block',
                width: '100%',
                padding: '10px 12px',
                borderRadius: 10,
                textAlign: 'left',
                cursor: 'pointer',
                fontFamily: FONT,
                color: THEME.text,
                background: current ? THEME.accentSoft : THEME.raised,
                border: `1px solid ${current ? 'rgba(255,154,100,0.6)' : THEME.border}`,
              }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Icon name="folder" size={15} color={current ? THEME.accent : THEME.muted} />
                <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {it.domain}
                </span>
                <span style={{ fontSize: 11, color: st.color, padding: '1px 8px', borderRadius: 999, background: `${st.color}1f` }}>{st.label}</span>
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 11.5, color: THEME.muted }}>
                <Icon name="clock" size={12} />
                {fmtDate(it.updatedAt ?? it.createdAt)}
                {it.entities !== undefined && <span style={{ marginLeft: 'auto' }}>{it.entities} сущностей</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}