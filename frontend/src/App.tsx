import './App.css';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CanvasApi, FocusRequest } from './components/GraphCanvas';
import { GraphCanvas } from './components/GraphCanvas';
import { CaseBoard } from './components/CaseBoard';
import { Icon } from './components/Icon';
import { LeftPanel } from './components/LeftPanel';
import { RightPanel } from './components/RightPanel';
import { Toast } from './components/Toast';
import { TopControls } from './components/TopControls';
import { allExpandable, ancestors, buildModel, defaultExpanded, EMPTY_MODEL, visibleKids } from './graph/model';
import { useGraphData } from './hooks/useGraphData';
import type { InvestigationItem } from './investigations';
import { FONT, LEFT_W, RIGHT_W, THEME } from './theme';
import type { LayoutMode, Model } from './types';

const drawerBtn: React.CSSProperties = {
  position: 'absolute',
  top: 12,
  width: 36,
  height: 36,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: 3,
  border: `1px solid ${THEME.border}`,
  background: THEME.panel,
  color: '#aab4c3',
  cursor: 'pointer',
  zIndex: 6,
};

/** После дополнения графа сохраняем раскрытое, а новые небольшие группы раскрываем по умолчанию */
function mergeExpanded(prev: Set<string>, oldModel: Model, next: Model): Set<string> {
  const result = new Set<string>();
  prev.forEach((id) => {
    if (next.nodes.has(id)) result.add(id);
  });
  defaultExpanded(next).forEach((id) => {
    if (!oldModel.nodes.has(id)) result.add(id);
  });
  return result;
}

export default function App() {
  const { raw, graphKey, domain: loadedDomain, status, retrying, isDemo, start, loadDemo, retry, openInvestigation } = useGraphData();
  const [view, setView] = useState<'graph' | 'board'>('graph');
  const pendingEvidence = useRef<string | null>(null);
  const [mode, setMode] = useState<LayoutMode>('tree');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const apiRef = useRef<CanvasApi | null>(null);
  const noticeTimer = useRef<number | null>(null);

  const model = useMemo(() => (raw ? buildModel(raw, loadedDomain) : EMPTY_MODEL), [raw, loadedDomain]);
  const sources = raw?.meta?.sources ?? null;

  /* состояние раскрытия: при новой загрузке сбрасывается, при дополнении графа сохраняется */
  const [expanded, setExpanded] = useState<Set<string>>(() => defaultExpanded(model));
  const [prevKey, setPrevKey] = useState(graphKey);
  const [prevModel, setPrevModel] = useState(model);
  if (prevKey !== graphKey) {
    setPrevKey(graphKey);
    setPrevModel(model);
    const next = defaultExpanded(model);
    if (isDemo) model.nodes.forEach((n) => { if (n.kind === "group" && n.depth === 1 && n.count <= 14) next.add(n.id); });
    setExpanded(next);
    setSelectedId(null);
    setFocus(null);
  } else if (prevModel !== model) {
    setPrevModel(model);
    setExpanded((prev) => mergeExpanded(prev, prevModel, model));
    setSelectedId((s) => (s && model.nodes.has(s) ? s : null));
  }

  const visible = useMemo(() => visibleKids(model, expanded).visible, [model, expanded]);

  const say = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 3200);
  }, []);

  useEffect(
    () => () => {
      if (noticeTimer.current !== null) window.clearTimeout(noticeTimer.current);
    },
    []
  );

  /* клик по узлу в графе: подсветить связи, повторный клик снимает подсветку */
  const handleNodeClick = useCallback((id: string) => {
    setSelectedId((prev) => (prev === id ? null : id));
    setRightOpen(true);
  }, []);

  const handleBackgroundClick = useCallback(() => setSelectedId(null), []);

  const toggleExpand = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  /* клик по узлу в списке: раскрыть путь до него, выделить и показать на графе */
  const reveal = useCallback(
    (id: string) => {
      setExpanded((prev) => {
        const next = new Set(prev);
        for (const a of ancestors(model, id)) next.add(a);
        return next;
      });
      setSelectedId(id);
      setRightOpen(true);
      setFocus({ id, n: Date.now() });
    },
    [model]
  );

  useEffect(() => {
    const id = pendingEvidence.current;
    if (view === 'graph' && id) {
      pendingEvidence.current = null;
      if (model.nodes.has(id)) reveal(id);
      else say('Общая сущность изменилась или исчезла из дела');
    }
  }, [model, view, reveal, say]);

  const revealConnections = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const e of model.adj.get(id) ?? []) {
        const other = e.from === id ? e.to : e.from;
        ancestors(model, other).forEach((a) => next.add(a));
      }
      return next;
    });
  }, [model]);

  /* открытие дела с доски и переход к общей сущности */
  const handleOpenInvestigation = useCallback(
    async (item: InvestigationItem, evidence?: string, demo = false) => {
      const res = await openInvestigation(item, demo);
      if (res.ok) {
        pendingEvidence.current = evidence ?? null;
        setView('graph');
        if (evidence) setRightOpen(true);
        say(`Открыто расследование ${item.domain}`);
        return true;
      } else {
        say(res.message ?? 'Не удалось открыть расследование');
        return false;
      }
    },
    [openInvestigation, say]
  );

  const empty = model.nodes.size === 0;
  const nodeCount = [...model.byGroup.values()].reduce((sum, ids) => sum + ids.length, 0);

  const drawer = (open: boolean, width: number, side: 'left' | 'right'): React.CSSProperties => ({
    width: open ? width : 0,
    flexShrink: 0,
    overflow: 'hidden',
    background: THEME.panel,
    borderRight: side === 'left' && open ? `1px solid ${THEME.border}` : 'none',
    borderLeft: side === 'right' && open ? `1px solid ${THEME.border}` : 'none',
    transition: 'width 0.25s ease',
  });

  return (
    <div className="nodin-app" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, display: 'flex', flexDirection: 'column', background: THEME.bg, fontFamily: FONT }}>
      <style>{`
        *::-webkit-scrollbar { width: 8px; height: 8px }
        *::-webkit-scrollbar-thumb { background: #2a323d; border-radius: 4px }
        button:focus-visible, input:focus-visible { outline: 1px solid ${THEME.accent} }
        @keyframes dmSpin { to { transform: rotate(360deg) } }
      `}</style>

      <nav style={{ display: 'flex', alignItems: 'center', gap: 6, height: 44, flexShrink: 0, padding: '0 12px', borderBottom: `1px solid ${THEME.border}`, background: THEME.panel, color: THEME.text }}>
        <span className="nodin-brand" style={{ fontSize: 14, fontWeight: 700, letterSpacing: '0.12em', marginRight: 18, color: THEME.accent }}>NODIN //</span>
        {([['graph', 'Расследование'], ['board', 'Доска дел']] as const).map(([id, label]) => (
          <button key={id} onClick={() => setView(id)} aria-pressed={view === id}
            style={{ height: 32, padding: '0 12px', background: view === id ? THEME.raised : 'transparent', border: `1px solid ${view === id ? THEME.border : 'transparent'}`, borderBottomColor: view === id ? THEME.thread : 'transparent', color: view === id ? THEME.text : THEME.muted, font: `12px ${FONT}`, cursor: 'pointer' }}>
            {view === id ? '[*]' : '[ ]'} {label}
          </button>
        ))}
        <span style={{ marginLeft: 'auto', color: THEME.muted, fontSize: 11, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{isDemo && <span style={{ color: THEME.accent, marginRight: 10 }}>[DEMO]</span>}{loadedDomain}</span>
      </nav>
      <div style={{ position: 'relative', display: 'flex', flex: 1, minHeight: 0 }}>

      {/* левое выдвижное меню */}
      <aside aria-hidden={view === 'board'} style={{ ...drawer(leftOpen, LEFT_W, 'left'), visibility: view === 'board' ? 'hidden' : 'visible' }}>
        <div style={{ width: LEFT_W, height: '100%' }}>
          <LeftPanel
            onHide={() => setLeftOpen(false)}
            onStart={start}
            onDemo={() => { loadDemo(); setMode("cloud"); setRightOpen(false); }}
            status={status}
            sources={sources}
            investigationStatus={raw?.meta?.investigationStatus}
            retrying={retrying}
            onRetry={(source) => void retry(source)}
            model={model}
            visible={visible}
            selectedId={selectedId}
            onPick={reveal}
            raw={raw}
          />
        </div>
      </aside>

      {/* холст */}
      <main aria-hidden={view === 'board'} style={{ position: 'relative', flex: 1, minWidth: 0, opacity: view === 'board' ? 0 : 1, transform: view === 'board' ? 'scale(0.985)' : 'scale(1)', transition: 'opacity 0.28s ease, transform 0.28s ease', pointerEvents: view === 'board' ? 'none' : 'auto' }}>
        <GraphCanvas
          active={view === "graph"}
          model={model}
          expanded={expanded}
          selectedId={selectedId}
          mode={mode}
          graphKey={graphKey}
          focusRequest={focus}
          apiRef={apiRef}
          onNodeClick={handleNodeClick}
          onToggle={toggleExpand}
          onBackgroundClick={handleBackgroundClick}
        />

        {!leftOpen && (
          <button style={{ ...drawerBtn, left: 12 }} onClick={() => setLeftOpen(true)} title="Открыть меню">
            <Icon name="menu" size={17} />
          </button>
        )}
        {!rightOpen && (
          <button style={{ ...drawerBtn, right: 12 }} onClick={() => setRightOpen(true)} title="Открыть информацию об узле">
            <Icon name="info" size={17} />
          </button>
        )}

        <div style={{ position: 'absolute', top: 12, left: 0, right: 0, display: 'flex', justifyContent: 'center', pointerEvents: 'none', zIndex: 5 }}>
          <div style={{ pointerEvents: 'auto' }}>
            <TopControls
              mode={mode}
              onMode={setMode}
              onFit={() => apiRef.current?.fit()}
              onZoomIn={() => apiRef.current?.zoomBy(1.4)}
              onZoomOut={() => apiRef.current?.zoomBy(1 / 1.4)}
              onExpandAll={() => setExpanded(allExpandable(model))}
              onCollapseAll={() => setExpanded(new Set(model.roots))}
            />
          </div>
        </div>

        {empty && (
          <div
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              textAlign: 'center',
              color: THEME.dim,
              lineHeight: 1.7,
              pointerEvents: 'none',
            }}
          >
            Введи домен в меню слева и начни новое расследование
            <br />
            Можно открыть демо-расследование без сервера
          </div>
        )}

        {!empty && (
          <div style={{ position: 'absolute', bottom: 14, left: 12, zIndex: 5, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', padding: '7px 10px', color: THEME.muted, fontSize: 11, border: `1px solid ${THEME.border}`, background: THEME.panel, maxWidth: "calc(100% - 24px)" }}>
            <span style={{ color: THEME.accent }}>[{nodeCount} объектов]</span>
            <span>{visible.size} на графе</span>
            {!!model.connections.length && <span style={{ color: THEME.thread }}>●----● {model.shared.size} общих</span>}
            <button onClick={() => reveal(model.primary)} style={{ border: 0, padding: 0, background: 'transparent', color: THEME.accent, font: 'inherit', cursor: 'pointer' }}>[ к домену ]</button>
            {!!model.shared.size && <button onClick={() => { const id = model.shared.keys().next().value; if (id) reveal(id); }} style={{ border: 0, padding: 0, background: 'transparent', color: THEME.thread, font: 'inherit', cursor: 'pointer' }}>[ к связям ]</button>}
          </div>
        )}
      </main>

      {/* правое выдвижное меню */}
      <aside aria-hidden={view === 'board'} style={{ ...drawer(rightOpen, RIGHT_W, 'right'), visibility: view === 'board' ? 'hidden' : 'visible' }}>
        <div style={{ width: RIGHT_W, height: '100%' }}>
          <RightPanel model={model} visible={visible} selectedId={selectedId} onPick={reveal} onRevealConnections={revealConnections} expanded={expanded} onHide={() => setRightOpen(false)} onOpenCase={(item) => void handleOpenInvestigation(item)} />
        </div>
      </aside>
      <CaseBoard visible={view === 'board'} demoGraph={isDemo ? raw : null} currentId={raw?.meta?.investigationId} onNew={() => { setView('graph'); setLeftOpen(true); }} onOpen={handleOpenInvestigation} />
      <Toast message={notice} />
      </div>
    </div>
  );
}
