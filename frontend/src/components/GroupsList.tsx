import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GROUP_DEFS, getGroup } from '../groups';
import { cleanLabel } from '../graph/labels';
import { FONT, THEME } from '../theme';
import type { Model } from '../types';
import { Icon } from './Icon';

interface Props {
  model: Model;
  visible: Set<string>;
  selectedId: string | null;
  onPick: (id: string) => void;
}

/** Список групп: группу можно раскрыть, клик по узлу показывает его в графе */
export function GroupsList({ model, visible, selectedId, onPick }: Props) {
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const rows = useRef(new Map<string, HTMLDivElement>());
  const lastScrolled = useRef<string | null>(null);

  const groups = useMemo(() => {
    const list: { id: string; title: string; color: string; ids: string[] }[] = [];
    const known = new Set(GROUP_DEFS.map((g) => g.id));
    const order = [...GROUP_DEFS.map((g) => g.id), ...[...model.byGroup.keys()].filter((g) => !known.has(g))];
    for (const gid of order) {
      const ids = model.byGroup.get(gid);
      if (!ids || ids.length === 0) continue;
      const def = getGroup(gid);
      const sorted = [...ids].sort((a, b) =>
        cleanLabel(model.nodes.get(a)?.label ?? a).localeCompare(cleanLabel(model.nodes.get(b)?.label ?? b), 'en', { numeric: true })
      );
      list.push({ id: gid, title: def.title, color: def.color, ids: sorted });
    }
    return list;
  }, [model]);

  /* выбранный узел раскрывает свою группу и прокручивает список к себе */
  useEffect(() => {
    if (!selectedId) return;
    const g = model.nodes.get(selectedId)?.group;
    if (g && !openGroups.has(g)) {
      setOpenGroups((s) => new Set(s).add(g));
      return;
    }
    if (lastScrolled.current !== selectedId) {
      const el = rows.current.get(selectedId);
      if (el) {
        el.scrollIntoView({ block: 'nearest' });
        lastScrolled.current = selectedId;
      }
    }
  }, [selectedId, openGroups, model]);

  const toggle = (id: string) =>
    setOpenGroups((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const title: React.CSSProperties = {
    padding: '12px 14px 6px',
    fontSize: 11.5,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    color: THEME.muted,
    fontFamily: FONT,
  };

  return (
    <div style={{ fontFamily: FONT, fontSize: 13 }}>
      <div style={title}>Найденные объекты</div>

      {groups.length === 0 && (
        <div style={{ padding: '4px 14px 16px', color: THEME.dim, lineHeight: 1.6 }}>
          Введите домен и нажмите «Найти». Здесь появятся группы найденных объектов.
        </div>
      )}

      <div style={{ padding: '0 8px 12px' }}>
        {groups.map((g) => {
          const open = openGroups.has(g.id);
          return (
            <div key={g.id} style={{ marginBottom: 2 }}>
              <button
                onClick={() => toggle(g.id)}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: 'none',
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontFamily: FONT,
                  fontSize: 13,
                  color: THEME.text,
                  background: open ? THEME.raised : 'transparent',
                }}
              >
                <Icon name={open ? 'chevronDown' : 'chevronRight'} size={14} color={THEME.muted} />
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: g.color, boxShadow: `0 0 8px ${g.color}`, flexShrink: 0 }} />
                <span style={{ flex: 1, fontWeight: 600 }}>{g.title}</span>
                <span style={{ color: THEME.muted, fontSize: 12 }}>{g.ids.length}</span>
              </button>

              {open && (
                <div style={{ padding: '2px 0 6px 20px' }}>
                  {g.ids.map((id) => {
                    const n = model.nodes.get(id);
                    if (!n) return null;
                    const active = id === selectedId;
                    const hidden = !visible.has(id);
                    return (
                      <div
                        key={id}
                        ref={(el) => {
                          if (el) rows.current.set(id, el);
                          else rows.current.delete(id);
                        }}
                        onClick={() => onPick(id)}
                        title={hidden ? 'Скрыт в графе: клик раскроет ветку и покажет узел' : cleanLabel(n.label)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          padding: '6px 10px',
                          borderRadius: 7,
                          cursor: 'pointer',
                          background: active ? THEME.accentSoft : 'transparent',
                          boxShadow: active ? `inset 2px 0 0 ${THEME.accent}` : 'none',
                          color: hidden ? THEME.muted : THEME.text,
                        }}
                      >
                        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {cleanLabel(n.label)}
                        </span>
                        {hidden && <span style={{ fontSize: 10.5, color: THEME.dim }}>скрыт</span>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}