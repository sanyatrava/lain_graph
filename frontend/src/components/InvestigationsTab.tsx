import React, { useState } from 'react';
import { downloadInvestigationMarkdown, openGoogleAiMode } from '../aiMode';
import type { LoadStatus } from '../hooks/useGraphData';
import { FONT, THEME } from '../theme';
import { Icon } from './Icon';
import type { RawGraph } from '../types';

interface Props {
  status: LoadStatus;
  onStart: (domain: string) => Promise<{ ok: boolean; message?: string; duplicate?: boolean }>;
  onDemo: () => void;
  raw: RawGraph | null;
}

export function InvestigationsTab({ status, onStart, onDemo, raw }: Props) {
  const [domain, setDomain] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const busy = status.kind === 'loading';
  const statusMessage = status.kind === 'error' ? status.message : null;

  const explainWithAi = (opened: boolean) => {
    if (!raw) return;
    try {
      const filename = downloadInvestigationMarkdown(raw);
      setAiMessage(opened
        ? `Файл ${filename} скачан - прикрепи его в Google AI Mode - готовый промпт уже находится внутри файла`
        : `Файл ${filename} скачан - открой Google AI Mode вручную и прикрепи файл`);
    } catch (error) {
      setAiMessage(error instanceof Error ? error.message : 'Не удалось подготовить файл');
    } finally {
      setAiBusy(false);
    }
  };

  const handleExplainClick = () => {
    if (!raw || aiBusy) return;
    setAiBusy(true);
    setAiMessage(null);
    const opened = openGoogleAiMode();
    void explainWithAi(opened);
  };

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
      <div style={{ margin: '12px', padding: 10, borderRadius: 3, border: `1px solid ${THEME.border}`, background: THEME.raised }}>
        <div style={{ display: 'flex', gap: 7 }}>
          <input
            value={domain}
            onChange={(event) => setDomain(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void submit();
            }}
            placeholder="example.com"
            spellCheck={false}
            style={{ flex: 1, minWidth: 0, height: 36, padding: '0 10px', borderRadius: 3, border: `1px solid ${THEME.border}`, background: THEME.bg, color: THEME.text, fontFamily: FONT, fontSize: 12.5 }}
          />
          <button
            onClick={() => void submit()}
            disabled={busy || !domain.trim()}
            style={{ height: 36, padding: '0 11px', borderRadius: 3, border: 'none', background: THEME.accent, color: '#21140d', fontFamily: FONT, fontWeight: 700, cursor: busy ? 'wait' : 'pointer', opacity: busy || !domain.trim() ? 0.55 : 1 }}
          >
            {busy ? <Icon name="refresh" size={14} spin /> : 'Начать'}
          </button>
        </div>
        {(message || statusMessage) && <div style={{ marginTop: 8, color: '#ff6b78', fontSize: 11.5, lineHeight: 1.4 }}>{message ?? statusMessage}</div>}
        <button onClick={onDemo} style={{ marginTop: 9, padding: '6px 0', border: 'none', background: 'transparent', color: THEME.accent, cursor: 'pointer', fontFamily: FONT, fontSize: 11.5 }}>[&gt;] Открыть демо-расследование</button>
        <button
          onClick={handleExplainClick}
          disabled={!raw || aiBusy}
          style={{ marginTop: 10, width: '100%', minHeight: 34, padding: '7px 9px', borderRadius: 3, border: `1px solid ${THEME.thread}`, background: THEME.bg, color: THEME.thread, cursor: !raw || aiBusy ? 'wait' : 'pointer', opacity: !raw || aiBusy ? 0.55 : 1, fontFamily: FONT, fontSize: 11.5, textAlign: 'left' }}
        >
          {aiBusy ? <><Icon name="refresh" size={13} spin /> Подготовка файла и промпта</> : '[>] Объяснить через Google AI'}
        </button>
        <div style={{ marginTop: 6, color: THEME.dim, fontSize: 10.5, lineHeight: 1.45 }}>
          В .md будут граф и готовый промпт, а Google AI Mode откроется в новой вкладке
        </div>
        {aiMessage && <div style={{ marginTop: 7, color: aiMessage.startsWith('Не удалось') || aiMessage.startsWith('Браузер') ? '#ff6b78' : THEME.muted, fontSize: 10.5, lineHeight: 1.45 }}>{aiMessage}</div>}
      </div>

    </div>
  );
}
