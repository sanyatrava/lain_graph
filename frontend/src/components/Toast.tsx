import React from 'react';
import { THEME } from '../theme';

/** Небольшое уведомление внизу холста */
export function Toast({ message }: { message: string | null }) {
  if (!message) return null;
  const box: React.CSSProperties = {
    position: 'absolute',
    left: '50%',
    bottom: 22,
    transform: 'translateX(-50%)',
    maxWidth: 460,
    padding: '10px 16px',
    borderRadius: 10,
    background: THEME.raised,
    border: `1px solid ${THEME.border}`,
    boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
    color: THEME.text,
    fontSize: 13,
    lineHeight: 1.5,
    zIndex: 12,
    textAlign: 'center',
  };
  return <div style={box}>{message}</div>;
}