import { useEffect, useRef, useState } from 'react';
import type { OinkApp } from '../OinkApp';
import { useAppState } from '../../state/store';
import { canRedo, canUndo } from '../../state/history';
import { showcaseDoc } from '../../state/document';
import { exportDocFile, importDocFile } from '../../state/persistence';
import { Icon } from './icons';

interface ChromeProps {
  app: OinkApp;
  onCapture: () => void;
  onRecord: () => void;
}

const SHORTCUTS: [string, string][] = [
  ['Draw pig · Mud', 'P · M'],
  ['Roll · Graze', 'R · G'],
  ['Wander · Nap', 'W · N'],
  ['Next pig', 'Tab'],
  ['Remove', 'Delete'],
  ['Undo · Redo', '⌘Z · ⇧⌘Z'],
  ['Deselect / cancel', 'Esc'],
  ['Hide interface', 'H'],
];

export function Chrome({ app, onCapture, onRecord }: ChromeProps) {
  const { store } = app;
  const tool = useAppState(store, (s) => s.tool);
  const history = useAppState(store, (s) => s.history);
  const hasDrawn = useAppState(store, (s) => s.hasDrawn);
  const pigCount = useAppState(store, (s) => s.history.present.pigs.length);
  const muted = useAppState(store, (s) => s.muted);
  const toast = useAppState(store, (s) => s.toast);
  const loading = useAppState(store, (s) => s.loading);
  const recording = useAppState(store, (s) => s.recording);
  const [panel, setPanel] = useState<'none' | 'help' | 'menu'>('none');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (panel === 'none') return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.panel, .top-actions')) setPanel('none');
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [panel]);

  const selectedId = useAppState(store, (s) => s.selectedId);
  const quiet = hasDrawn || selectedId !== null || pigCount > 2;
  const hint = quiet ? null : tool === 'draw' ? 'Draw a round loop on the grass.' : 'Paint some mud.';

  const toggleSound = () => {
    const next = !store.get().muted;
    app.sound.unlock();
    app.sound.setMuted(next);
    store.set({ muted: next });
  };

  const runMenu = async (action: string) => {
    setPanel('none');
    if (action === 'reset') app.reset();
    if (action === 'showcase') app.loadDoc(showcaseDoc());
    if (action === 'export') exportDocFile(store.doc);
    if (action === 'import') fileRef.current?.click();
    if (action === 'hide') store.set({ uiHidden: true });
    if (action === 'record') onRecord();
    if (action === 'sound') toggleSound();
  };

  return (
    <>
      <header className="wordmark">
        <h1>OINK</h1>
        <p>draw a pig, paint some mud</p>
      </header>

      <div className="top-actions">
        <button className="icon-btn ghost" aria-label="Help" aria-expanded={panel === 'help'} title="Help" onClick={() => setPanel(panel === 'help' ? 'none' : 'help')}>
          <Icon name="help" />
        </button>
        <button className="icon-btn ghost" aria-label="Menu" aria-expanded={panel === 'menu'} title="More" onClick={() => setPanel(panel === 'menu' ? 'none' : 'menu')}>
          <Icon name="menu" />
        </button>
      </div>

      {panel === 'help' && (
        <section className="panel help" aria-label="How to play">
          <p className="lede">Draw a round loop on the grass and it becomes a pig — a big loop makes a big, round pig; a tiny one near her makes a piglet. Paint mud with the Mud brush and watch them wallow. Drag a pig to carry it.</p>
          <dl>
            {SHORTCUTS.map(([what, key]) => (
              <div key={what}><dt>{what}</dt><dd>{key}</dd></div>
            ))}
          </dl>
        </section>
      )}
      {panel === 'menu' && (
        <section className="panel menu" aria-label="Menu">
          <button onClick={() => runMenu('showcase')}>Showcase arrangement</button>
          <button onClick={() => runMenu('record')} disabled={recording}>Record 12-second clip</button>
          <button onClick={() => runMenu('hide')}>Hide interface <kbd>H</kbd></button>
          <hr />
          <button onClick={() => runMenu('export')}>Export scene…</button>
          <button onClick={() => runMenu('import')}>Import scene…</button>
          <hr />
          <button className="danger" onClick={() => runMenu('reset')} >Clear the meadow</button>
        </section>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          try {
            app.loadDoc(await importDocFile(file));
            store.toast('Scene imported.');
          } catch (err) {
            store.toast(err instanceof Error ? err.message : 'Could not import that file.');
          }
        }}
      />

      {hint && <p className="hint" aria-live="polite">{hint}</p>}
      {loading && <p className="loading" aria-live="polite">Shaping the pigs…</p>}

      <nav className="toolbar" aria-label="Tools">
        <button className={tool === 'draw' ? 'tool on' : 'tool'} aria-pressed={tool === 'draw'} title="Draw pig (P)" onClick={() => store.set({ tool: 'draw' })}>
          <Icon name="pig" /><span>Draw pig</span>
        </button>
        <button className={tool === 'mud' ? 'tool on' : 'tool'} aria-pressed={tool === 'mud'} title="Mud (M)" onClick={() => store.set({ tool: 'mud' })}>
          <Icon name="mud" /><span>Mud</span>
        </button>
        <span className="sep" />
        <button className="icon-btn" aria-label="Undo" title="Undo (⌘Z)" disabled={!canUndo(history)} onClick={() => app.undo()}>
          <Icon name="undo" />
        </button>
        <button className="icon-btn" aria-label="Redo" title="Redo (⇧⌘Z)" disabled={!canRedo(history)} onClick={() => app.redo()}>
          <Icon name="redo" />
        </button>
        <span className="sep" />
        <button className="icon-btn" aria-label="Save image" title="Save image" onClick={onCapture}>
          <Icon name="camera" />
        </button>
        <button className="icon-btn" aria-label={muted ? 'Sound off' : 'Sound on'} aria-pressed={!muted} title={muted ? 'Sound off' : 'Sound on'} onClick={toggleSound}>
          <Icon name={muted ? 'soundOff' : 'soundOn'} />
        </button>
      </nav>

      {recording && <p className="rec" aria-live="polite"><i />Recording</p>}
      {toast && <Toast key={toast.id} text={toast.text} />}
    </>
  );
}

function Toast({ text }: { text: string }) {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setGone(true), 3200);
    return () => window.clearTimeout(t);
  }, []);
  if (gone) return null;
  return <p className="toast" role="status">{text}</p>;
}
