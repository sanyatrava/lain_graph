import React, { useEffect, useRef } from 'react';
import type { Camera, CamAnim } from '../graph/camera';
import { centerCamera, clamp, fitCamera, MAX_ZOOM, MIN_ZOOM } from '../graph/camera';
import type { LayoutResult } from '../graph/layout';
import { computeLayout } from '../graph/layout';
import type { Metrics } from '../graph/metrics';
import { EMPTY_MODEL } from '../graph/model';
import { badgeCenter, drawScene } from '../graph/render';
import { Scene } from '../graph/scene';
import { THEME } from '../theme';
import type { LayoutMode, Model } from '../types';
import { NodePopup } from './NodePopup';

export interface CanvasApi {
  fit(): void;
  zoomBy(factor: number): void;
  focus(id: string): void;
}

export interface FocusRequest {
  id: string;
  n: number;
}

interface Props {
  model: Model;
  expanded: Set<string>;
  selectedId: string | null;
  mode: LayoutMode;
  /** Меняется при полной загрузке графа. Дополнение графа (повтор источника) камеру и сцену не сбрасывает */
  graphKey: number;
  focusRequest: FocusRequest | null;
  apiRef: { current: CanvasApi | null };
  onNodeClick: (id: string) => void;
  onToggle: (id: string) => void;
  onBackgroundClick: () => void;
}

interface Hit {
  id: string;
  badge: boolean;
}

interface CanvasState {
  cam: Camera;
  anim: CamAnim | null;
  w: number;
  h: number;
  dpr: number;
  scene: Scene;
  layout: LayoutResult | null;
  metrics: Map<string, Metrics>;
  model: Model;
  graphKey: number;
  mode: LayoutMode;
  hover: string | null;
  dirty: boolean;
  press: { sx: number; sy: number; camX: number; camY: number; lx: number; ly: number; moved: boolean } | null;
  userMoved: boolean;
  centered: boolean;
  fitTimer: number | null;
}

function animateTo(s: CanvasState, to: Camera, dur: number): void {
  s.anim = { from: { ...s.cam }, to, t0: performance.now(), dur };
  s.dirty = true;
}

function fitNow(s: CanvasState): void {
  if (!s.layout) return;
  animateTo(s, fitCamera(s.layout.bounds, s.w, s.h), 700);
}

function scheduleFit(s: CanvasState, ms: number): void {
  if (s.fitTimer !== null) window.clearTimeout(s.fitTimer);
  s.fitTimer = window.setTimeout(() => {
    s.fitTimer = null;
    if (!s.userMoved) fitNow(s);
  }, ms);
}

function pick(s: CanvasState, sx: number, sy: number): Hit | null {
  if (!s.layout) return null;
  const { cam } = s;
  const wx = (sx - cam.x) / cam.k;
  const wy = (sy - cam.y) / cam.k;
  const list = [...s.scene.nodes.values()];

  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i];
    if (!r.vis || r.a < 0.5) continue;
    const m = s.metrics.get(r.id);
    const n = s.model.nodes.get(r.id);
    if (!m || !n) continue;

    if (m.pill) {
      const pad = 3 / cam.k;
      if (Math.abs(wx - r.x) <= m.w / 2 + pad && Math.abs(wy - r.y) <= m.h / 2 + pad) return { id: r.id, badge: n.children.length > 0 && wx > r.x + m.w / 2 - 25 };
      continue;
    }
    if (n.children.length > 0) {
      const bc = badgeCenter(r, m);
      if (Math.hypot(wx - bc.x, wy - bc.y) <= Math.max(6, 9 / cam.k)) return { id: r.id, badge: true };
    }
    if (Math.hypot(wx - r.x, wy - r.y) <= Math.max(m.r + 2, 8 / cam.k)) return { id: r.id, badge: false };
  }
  return null;
}

export function GraphCanvas({
  model,
  expanded,
  selectedId,
  mode,
  graphKey,
  focusRequest,
  apiRef,
  onNodeClick,
  onToggle,
  onBackgroundClick,
}: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const st = useRef<CanvasState | null>(null);

  // актуальные свойства для обработчиков событий
  const P = useRef({ onNodeClick, onToggle, onBackgroundClick, selectedId, model, expanded, mode });
  P.current = { onNodeClick, onToggle, onBackgroundClick, selectedId, model, expanded, mode };

  /* ───── инициализация: холст, события, цикл отрисовки ───── */
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const s: CanvasState = {
      cam: { x: 0, y: 0, k: 0.7 },
      anim: null,
      w: 800,
      h: 600,
      dpr: 1,
      scene: new Scene(),
      layout: null,
      metrics: new Map(),
      model: EMPTY_MODEL,
      graphKey: -1,
      mode: 'tree',
      hover: null,
      dirty: true,
      press: null,
      userMoved: false,
      centered: false,
      fitTimer: null,
    };
    st.current = s;

    let draw: () => void = () => undefined;

    const resize = () => {
      const r = wrap.getBoundingClientRect();
      s.dpr = Math.min(window.devicePixelRatio || 1, 2);
      s.w = r.width;
      s.h = r.height;
      canvas.width = Math.max(1, Math.floor(r.width * s.dpr));
      canvas.height = Math.max(1, Math.floor(r.height * s.dpr));
      canvas.style.width = `${r.width}px`;
      canvas.style.height = `${r.height}px`;
      if (!s.centered && r.width > 0) {
        s.cam.x = r.width / 2;
        s.cam.y = r.height / 3;
        s.centered = true;
      }
      s.dirty = true;
      draw();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();

    apiRef.current = {
      fit: () => {
        s.userMoved = false;
        fitNow(s);
      },
      zoomBy: (f) => {
        const k = clamp(s.cam.k * f, MIN_ZOOM, MAX_ZOOM);
        const wx = (s.w / 2 - s.cam.x) / s.cam.k;
        const wy = (s.h / 2 - s.cam.y) / s.cam.k;
        s.userMoved = true;
        animateTo(s, { k, x: s.w / 2 - wx * k, y: s.h / 2 - wy * k }, 250);
      },
      focus: (id) => {
        const t = s.layout?.pos.get(id);
        if (!t) return;
        s.userMoved = true;
        animateTo(s, centerCamera(t.x, t.y, clamp(Math.max(s.cam.k, 0.9), MIN_ZOOM, 1.6), s.w, s.h), 650);
      },
    };

    /* ───── события ───── */
    const pos = (ev: PointerEvent | WheelEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };

    const onDown = (ev: PointerEvent) => {
      canvas.setPointerCapture(ev.pointerId);
      const p = pos(ev);
      s.anim = null;
      s.press = { sx: p.x, sy: p.y, camX: s.cam.x, camY: s.cam.y, lx: p.x, ly: p.y, moved: false };
    };

    const onMove = (ev: PointerEvent) => {
      const p = pos(ev);
      if (s.press) {
        const dx = p.x - s.press.sx;
        const dy = p.y - s.press.sy;
        if (!s.press.moved && Math.hypot(dx, dy) > 4) s.press.moved = true;
        if (s.press.moved) {
          s.cam.x = s.press.camX + dx;
          s.cam.y = s.press.camY + dy;
          s.userMoved = true;
          s.dirty = true;
        }

        return;
      }
      const hit = pick(s, p.x, p.y);
      const id = hit ? hit.id : null;
      if (id !== s.hover) {
        s.hover = id;
        canvas.style.cursor = id ? 'pointer' : 'grab';
        s.dirty = true;
      }
    };

    const onUp = (ev: PointerEvent) => {
      const press = s.press;
      s.press = null;
      if (!press || press.moved) return;

      const p = pos(ev);
      const hit = pick(s, p.x, p.y);
      if (!hit) {
        P.current.onBackgroundClick();
        return;
      }
      const node = P.current.model.nodes.get(hit.id);
      if (hit.badge || node?.kind === 'group') P.current.onToggle(hit.id);
      else P.current.onNodeClick(hit.id);
    };

    const onLeave = () => {
      if (s.hover !== null) {
        s.hover = null;
        s.dirty = true;
      }
    };

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const p = pos(ev);
      const k = clamp(s.cam.k * Math.exp(-ev.deltaY * 0.0014), MIN_ZOOM, MAX_ZOOM);
      const wx = (p.x - s.cam.x) / s.cam.k;
      const wy = (p.y - s.cam.y) / s.cam.k;
      s.cam.k = k;
      s.cam.x = p.x - wx * k;
      s.cam.y = p.y - wy * k;
      s.anim = null;
      s.userMoved = true;
      s.dirty = true;
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    /* ───── цикл: рисуем только когда что-то изменилось ───── */
    draw = () => {
      const res = drawScene(ctx, {
        w: s.w,
        h: s.h,
        dpr: s.dpr,
        cam: s.cam,
        scene: s.scene,
        model: s.model,
        layout: s.layout,
        metrics: s.metrics,
        mode: s.mode,
        expanded: P.current.expanded,
        selectedId: P.current.selectedId,
        hoverId: s.hover,
      });

      const el = popupRef.current;
      if (el) {
        if (res.selected) {
          const pw = el.offsetWidth || 260;
          const ph = el.offsetHeight || 120;
          const left = clamp(res.selected.x + 20, 8, Math.max(8, s.w - pw - 8));
          let top = res.selected.y - ph - 14;
          if (top < 8) top = res.selected.y + 22;
          top = clamp(top, 8, Math.max(8, s.h - ph - 8));
          el.style.display = 'block';
          el.style.transform = `translate(${left}px, ${top}px)`;
        } else {
          el.style.display = 'none';
        }
      }
    };

    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const moving = s.scene.step(performance.now());

      let camActive = false;
      if (s.anim) {
        const a = s.anim;
        const t = Math.min(1, (performance.now() - a.t0) / a.dur);
        const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        s.cam.k = a.from.k + (a.to.k - a.from.k) * e;
        s.cam.x = a.from.x + (a.to.x - a.from.x) * e;
        s.cam.y = a.from.y + (a.to.y - a.from.y) * e;
        camActive = true;
        if (t >= 1) s.anim = null;
      }

      if (moving || camActive || s.dirty) {
        s.dirty = false;
        draw();
      }
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      if (s.fitTimer !== null) window.clearTimeout(s.fitTimer);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      apiRef.current = null;
      st.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ───── раскладка при смене данных, раскрытия или режима ───── */
  useEffect(() => {
    const s = st.current;
    if (!s) return;

    // полная загрузка графа сбрасывает сцену и камеру, дополнение графа только перестраивает раскладку
    const reset = s.graphKey !== graphKey;
    const modeChanged = s.mode !== mode;
    s.graphKey = graphKey;
    s.model = model;
    s.mode = mode;

    if (reset) {
      s.scene.clear();
      s.metrics.clear();
    }
    if (model.nodes.size === 0) {
      s.layout = null;
      s.dirty = true;
      return;
    }

    const layout = computeLayout(model, expanded, mode, s.metrics);
    s.layout = layout;
    s.scene.retarget(model, layout.pos, layout.visible, mode === 'cloud');
    s.dirty = true;

    if (reset || modeChanged) {
      s.userMoved = false;
      scheduleFit(s, reset ? 300 : 700);
    }
  }, [model, expanded, mode, graphKey]);

  /* ───── камера на узел, выбранный из списка ───── */
  useEffect(() => {
    if (focusRequest && apiRef.current) apiRef.current.focus(focusRequest.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  /* ───── перерисовка при смене выделения ───── */
  useEffect(() => {
    if (st.current) st.current.dirty = true;
  }, [selectedId]);

  const selectedNode = selectedId ? model.nodes.get(selectedId) : undefined;

  const wrap: React.CSSProperties = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, background: THEME.canvas };

  return (
    <div ref={wrapRef} style={wrap}>
      <canvas ref={canvasRef} style={{ display: 'block', cursor: 'grab', touchAction: 'none' }} />
      {selectedNode && <NodePopup node={selectedNode} model={model} innerRef={popupRef} />}
    </div>
  );
}
