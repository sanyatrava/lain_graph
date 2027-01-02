import React, { useState } from 'react';
import { SOURCES, sourceInfo, sourceOrder } from '../sources';
import { FONT, THEME } from '../theme';
import type { SourceStatus } from '../types';
import { Icon } from './Icon';

interface Props {
  sources: Record<string, SourceStatus>;
  investigationStatus?: string;
  retrying: Set<string>;
  onRetry: (source: string) => void;
}

const GREEN = '#4cd18a';
const RED = '#ff6b78';
const AMBER = '#f2c94c';

function fmtMs(ms?: number): string {
  if (ms === undefined || ms <= 0) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} с` : `${Math.round(ms)} мс`;
}

/** Источники данных: по упавшему можно нажать и повторить только его */
export function SourcesList({ sources, investigationStatus, retrying, onRetry }: Props) {
  const [open, setOpen] = useState(false);
  // У прерванного дела может не быть сохранённых результатов - их тоже можно повторить
  const ids = [...new Set([
    ...Object.keys(sources),
    ...(investigationStatus ? SOURCES.map((source) => source.id) : []),
  ])].sort((a, b) => sourceOrder(a) - sourceOrder(b));
  if (ids.length === 0) return null;

  const failed = ids.filter((id) => !sources[id]?.ok).length;
  const okCount = ids.length - failed;

  return (
    <div style={{ padding: '10px 12px 4px', fontFamily: FONT }}>
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '2px 2px 8px',
          border: 'none',
          background: 'transparent',
          color: THEME.muted,
          cursor: 'pointer',
          fontFamily: FONT,
          fontSize: 11.5,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          textAlign: 'left',
        }}
      >
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} />
        <span style={{ flex: 1 }}>Источники данных</span>
        <span style={{ color: failed > 0 ? RED : GREEN, textTransform: 'none', letterSpacing: 0 }}>
          {okCount} из {ids.length} ответили
        </span>
      </button>

      {investigationStatus && (
        <div style={{ color: investigationStatus === 'completed' ? GREEN : AMBER, fontSize: 11.5, padding: '0 2px 8px' }}>
          {investigationStatus === 'completed' ? '[ OK ] Дело завершено' : '[ ~ ] Дело не завершено'}
        </div>
      )}

      {open && (
        <div style={{ display: 'grid', gap: 6, paddingBottom: 6 }}>
          {ids.map((id) => {
            const st = sources[id] ?? { ok: false, message: 'Результат ещё не сохранён' };
            const info = sourceInfo(id);
            const busy = retrying.has(id);
            const bad = !st.ok && !busy;
            const color = busy ? AMBER : st.ok ? GREEN : RED;
            const ms = fmtMs(st.ms);

            const row: React.CSSProperties = {
              display: 'flex',
              alignItems: 'flex-start',
              gap: 10,
              padding: '9px 10px',
              borderRadius: 3,
              textAlign: 'left',
              width: '100%',
              fontFamily: FONT,
              color: THEME.text,
              background: bad ? 'rgba(255,107,120,0.07)' : busy ? 'rgba(242,201,76,0.06)' : THEME.raised,
              border: `1px solid ${bad ? 'rgba(255,107,120,0.4)' : busy ? 'rgba(242,201,76,0.35)' : THEME.border}`,
              cursor: bad ? 'pointer' : 'default',
            };

            const body = (
              <>
                <span
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    flexShrink: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: `${color}22`,
                    color,
                    marginTop: 1,
                  }}
                >
                  <Icon name={busy ? 'refresh' : st.ok ? 'check' : 'alert'} size={13} strokeWidth={2.4} spin={busy} />
                </span>

                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{info.title}</span>
                    {ms && <span style={{ fontSize: 11, color: THEME.dim }}>{ms}</span>}
                  </span>
                  <span style={{ display: 'block', marginTop: 2, fontSize: 11.5, lineHeight: 1.45, color: bad ? RED : THEME.muted, wordBreak: 'break-word' }}>
                    {busy ? 'Повторяем запрос…' : st.message ?? info.desc}{id === 'ripestat' ? ' (необязательный)' : ''}
                  </span>
                </span>

                {bad && (
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                      flexShrink: 0,
                      padding: '4px 9px',
                      borderRadius: 3,
                      fontSize: 11.5,
                      fontWeight: 600,
                      color: THEME.accent,
                      border: `1px solid rgba(255,154,100,0.55)`,
                      background: THEME.accentSoft,
                    }}
                  >
                    <Icon name="refresh" size={12} strokeWidth={2.4} />
                    Повторить
                  </span>
                )}
              </>
            );

            return bad ? (
              <button key={id} onClick={() => onRetry(id)} style={row} title={`Повторить запрос к «${info.title}» и обновить граф`}>
                {body}
              </button>
            ) : (
              <div key={id} style={row}>
                {body}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}