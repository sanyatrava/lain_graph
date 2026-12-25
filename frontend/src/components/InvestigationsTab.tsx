import React, { useState } from 'react';
import type { LoadStatus } from '../hooks/useGraphData';
import { FONT, THEME } from '../theme';
import { Icon } from './Icon';

interface Props {
  status: LoadStatus;
  onStart: (domain: string) => Promise<{ ok: boolean; message?: string; duplicate?: boolean }>;
  onDemo: () => void;
}

export function InvestigationsTab({ status, onStart, onDemo }: Props) {
  const [domain, setDomain] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const busy = status.kind === 'loading';
  const statusMessage = status.kind === 'error' ? status.message : null;

  const submit = async () => {
    setMessage(null);
    const result = await onStart(domain);
    if (result.ok) {
      setDomain('');
      return;
    }
    setMessage(result.message ?? 'Не удалось начать расследование');
  };

  return (
    <div style={{ fontFamily: FONT, fontSize: 13, color: THEME.text }}>
      <div style={{ margin: '12px 12px 10px', padding: 12, borderRadius: 12, border: `1px solid ${THEME.border}`, background: 'linear-gradient(145deg, rgba(255,154,100,0.12), rgba(28,34,43,0.9))' }}>
        <div style={{ color: THEME.accent, fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase' }}>Новое дело</div>
        <div style={{ marginTop: 5, color: THEME.muted, fontSize: 11.5, lineHeight: 1.45 }}>Собери отдельное расследование для домена и сохрани его в базе</div>
        <div style={{ display: 'flex', gap: 7, marginTop: 10 }}>
          <input
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit();
            }}
            placeholder="example.com"
            spellCheck={false}
            style={{ flex: 1, minWidth: 0, height: 36, padding: '0 10px', borderRadius: 8, border: `1px solid ${THEME.border}`, background: THEME.bg, color: THEME.text, fontFamily: FONT, fontSize: 12.5 }}
          />
          <button
            onClick={() => void submit()}
            disabled={busy || !domain.trim()}
            style={{ height: 36, padding: '0 11px', borderRadius: 8, border: 'none', background: THEME.accent, color: '#21140d', fontFamily: FONT, fontWeight: 700, cursor: busy ? 'wait' : 'pointer', opacity: busy || !domain.trim() ? 0.55 : 1 }}
          >
            {busy ? <Icon name="refresh" size={14} spin /> : 'Начать'}
          </button>
        </div>
        {(message || statusMessage) && <div style={{ marginTop: 8, color: '#ff6b78', fontSize: 11.5, lineHeight: 1.4 }}>{message ?? statusMessage}</div>}
        <button onClick={onDemo} style={{ marginTop: 9, padding: 0, border: 'none', background: 'transparent', color: THEME.dim, cursor: 'pointer', fontFamily: FONT, fontSize: 11.5 }}>Открыть демо-расследование</button>
      </div>

    </div>
  );
}
