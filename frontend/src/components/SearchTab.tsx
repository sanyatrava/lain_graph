import React, { useEffect, useState } from 'react';
import type { LoadStatus } from '../hooks/useGraphData';
import { FONT, THEME } from '../theme';
import { Icon } from './Icon';

interface Props {
  domain: string;
  onDomainChange: (v: string) => void;
  onSubmit: () => void;
  onDemo: () => void;
  onCancel: () => void;
  status: LoadStatus;
}

/** Строка поиска домена и статус запроса */
export function SearchTab({ domain, onDomainChange, onSubmit, onDemo, onCancel, status }: Props) {
  const [elapsed, setElapsed] = useState(0);
  const loading = status.kind === 'loading';

  useEffect(() => {
    if (status.kind !== 'loading') return undefined;
    const t0 = performance.now();
    setElapsed(0);
    const id = window.setInterval(() => setElapsed((performance.now() - t0) / 1000), 200);
    return () => window.clearInterval(id);
  }, [status.kind]);

  let text = '';
  let color: string = THEME.muted;
  if (status.kind === 'loading') {
    text = `Запрос отправлен, ждём ответ… ${elapsed.toFixed(1)} с`;
    color = '#f2c94c';
  } else if (status.kind === 'ok') {
    text = `Ответ за ${(status.ms / 1000).toFixed(1)} с · узлов: ${status.nodes} · ${status.at}`;
    color = '#4cd18a';
  } else if (status.kind === 'error') {
    text = status.message;
    color = '#ff6b78';
  }

  const link: React.CSSProperties = {
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    fontFamily: FONT,
    fontSize: 12,
    color: THEME.muted,
  };

  return (
    <div style={{ padding: '12px 12px 10px', display: 'grid', gap: 8, fontFamily: FONT, fontSize: 13 }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '0 10px',
            height: 38,
            borderRadius: 10,
            background: THEME.raised,
            border: `1px solid ${THEME.border}`,
          }}
        >
          <Icon name="search" size={15} color={THEME.muted} />
          <input
            value={domain}
            onChange={(e) => onDomainChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSubmit();
            }}
            placeholder="Домен, например github.com"
            style={{
              flex: 1,
              minWidth: 0,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: THEME.text,
              fontSize: 13.5,
              fontFamily: FONT,
            }}
          />
        </div>
        <button
          onClick={onSubmit}
          disabled={loading}
          style={{
            height: 38,
            padding: '0 15px',
            borderRadius: 10,
            border: 'none',
            background: THEME.accent,
            color: '#1a1208',
            fontWeight: 700,
            fontFamily: FONT,
            cursor: loading ? 'wait' : 'pointer',
            opacity: loading ? 0.7 : 1,
          }}
        >
          {loading ? '…' : 'Найти'}
        </button>
      </div>

      {text && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, color, fontSize: 12, lineHeight: 1.45 }}>
          <span style={{ flex: 1 }}>{text}</span>
          {loading && (
            <button onClick={onCancel} style={{ ...link, textDecoration: 'underline' }}>
              Отмена
            </button>
          )}
        </div>
      )}

      <button onClick={onDemo} style={{ ...link, justifySelf: 'start', display: 'flex', alignItems: 'center', gap: 6 }}>
        <Icon name="play" size={12} /> Демо-данные без сервера
      </button>
    </div>
  );
}