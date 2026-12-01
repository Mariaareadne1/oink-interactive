import { useEffect, useRef, useState } from 'react';
import { Engine } from '../engine/Engine';
import { Store, useAppState } from '../state/store';
import { defaultDoc, emptyDoc, showcaseDoc, type OinkDoc } from '../state/document';
import { downloadBlob, loadDoc } from '../state/persistence';
import { OinkApp } from './OinkApp';
import { PointerInput } from '../interaction/PointerInput';
import { NapZs } from '../interaction/NapZs';
import { recordCanvas } from '../capture/recorder';
import { Sound } from '../audio/Sound';
import { Chrome } from './ui/Chrome';
import { SelectionOverlay } from './ui/SelectionOverlay';
import * as mask from '../mud/mask';
import * as documentLib from '../state/document';
import * as stroke from '../interaction/stroke';
import * as terrain from '../scene/terrainHeight';

interface Running {
  engine: Engine;
  app: OinkApp;
  input: PointerInput;
  sound: Sound;
}

declare global {
  interface Window {
    __oink?: Running & { store: Store; lib: { mask: typeof mask; document: typeof documentLib; stroke: typeof stroke; terrain: typeof terrain } };
  }
}

function initialDoc(params: URLSearchParams): OinkDoc {
  if (params.has('showcase')) return showcaseDoc();
  if (params.has('empty')) return emptyDoc();
  return loadDoc() ?? defaultDoc();
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

export function App() {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [sound] = useState(() => new Sound());
  const [store] = useState(() => {
    const s = new Store(initialDoc(new URLSearchParams(location.search)));
    s.set({ muted: sound.muted });
    return s;
  });
  const [running, setRunning] = useState<Running | null>(null);
  const fatal = useAppState(store, (s) => s.fatal);
  const uiHidden = useAppState(store, (s) => s.uiHidden);
  const tool = useAppState(store, (s) => s.tool);

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;
    const params = new URLSearchParams(location.search);
    let engine: Engine;
    try {
      engine = new Engine({ canvas, quality: params.get('quality') === 'low' ? 'low' : 'high' });
    } catch (error) {
      store.set({ fatal: `OINK needs WebGL 2, which this browser could not start. (${error instanceof Error ? error.message : String(error)})` });
      return;
    }
    const app = new OinkApp(engine, store, sound);
    const input = new PointerInput(stage, app);
    input.onMessage = (text) => store.toast(text);
    const ink = stage.querySelector('svg.ink') as SVGSVGElement;
    const zs = new NapZs(ink, engine.herd, engine.camera, () => app.rect);
    const offZs = engine.onFrame((dt) => zs.update(dt));
    const resize = () => engine.resize(canvas.clientWidth, canvas.clientHeight);
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    app.start();
    engine.start();

    const lost = (e: Event) => {
      e.preventDefault();
      engine.stop();
      store.toast('The graphics context was lost. Restoring…');
    };
    const restored = () => {
      engine.mud.invalidate();
      engine.start();
    };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    const visibility = () => (document.hidden ? engine.stop() : engine.start());
    document.addEventListener('visibilitychange', visibility);
    // browsers only allow sound after a gesture
    const unlock = () => sound.unlock();
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });

    const r: Running = { engine, app, input, sound };
    window.__oink = { ...r, store, lib: { mask, document: documentLib, stroke, terrain } };
    setRunning(r);
    return () => {
      offZs();
      zs.clear();
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
      document.removeEventListener('visibilitychange', visibility);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      ro.disconnect();
      input.dispose();
      app.dispose();
      engine.dispose();
      delete window.__oink;
    };
  }, [store, sound]);

  const capture = async () => {
    if (!running) return;
    try {
      const { engine } = running;
      const dpr = engine.renderer.getPixelRatio();
      const scale = Math.max(1, Math.min(2.5, 3840 / (engine.canvas.clientWidth * dpr)));
      downloadBlob(await engine.capturePNG(scale), `oink-${stamp()}.png`);
    } catch (error) {
      store.toast(error instanceof Error ? error.message : 'Could not save the image.');
    }
  };

  const record = async () => {
    if (!running || store.get().recording) return;
    store.set({ recording: true, uiHidden: true, selectedId: null });
    try {
      const rec = await recordCanvas(running.engine.canvas, {
        seconds: 12,
        ink: stageRef.current?.querySelector('svg.ink'),
        audio: running.sound.recordStream(),
      });
      downloadBlob(rec.blob, `oink-${stamp()}.${rec.extension}`);
      store.toast(`Saved a ${(rec.durationMs / 1000).toFixed(0)}-second ${rec.extension.toUpperCase()} clip.`);
    } catch (error) {
      store.toast(error instanceof Error ? error.message : 'Recording failed.');
    } finally {
      store.set({ recording: false, uiHidden: false });
    }
  };

  useEffect(() => {
    if (!running) return;
    const { app, input } = running;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.altKey) return;
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) app.redo();
        else app.undo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        app.redo();
        return;
      }
      if (mod) return;
      const selected = store.get().selectedId;
      switch (key) {
        case 'escape':
          if (input.isDrawing || app.painting || app.dragging) input.abort();
          else if (store.get().uiHidden) store.set({ uiHidden: false });
          else store.set({ selectedId: null });
          break;
        case 'p': store.set({ tool: 'draw' }); break;
        case 'm': store.set({ tool: 'mud' }); break;
        case 'h': if (!store.get().recording) store.set({ uiHidden: !store.get().uiHidden }); break;
        case 'r': app.command('roll'); break;
        case 'g': app.command('graze'); break;
        case 'w': app.command('wander'); break;
        case 'n': app.command('nap'); break;
        case 'delete': case 'backspace':
          if (selected) {
            e.preventDefault();
            app.remove();
          }
          break;
        case 'tab':
          if (!store.doc.pigs.length) break;
          e.preventDefault();
          app.cycle(e.shiftKey ? -1 : 1);
          break;
        default:
          return;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [running, store]);

  return (
    <div className={`stage tool-${tool}${uiHidden ? ' ui-hidden' : ''}`} ref={stageRef}>
      <canvas ref={canvasRef} aria-label="A meadow with mud puddles. Draw a round loop on the grass to make a pig; paint mud with the Mud brush." role="img" />
      {running && (
        <div className="chrome">
          <SelectionOverlay app={running.app} />
          <Chrome app={running.app} onCapture={capture} onRecord={record} />
        </div>
      )}
      {fatal && (
        <div className="fatal" role="alert">
          <h2>The meadow could not open</h2>
          <p>{fatal}</p>
        </div>
      )}
    </div>
  );
}
