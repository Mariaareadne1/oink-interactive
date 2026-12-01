import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { OinkApp, PigCommand } from '../OinkApp';
import { useAppState } from '../../state/store';
import { findPig } from '../../state/document';
import { Icon } from './icons';

/**
 * A thin blue box around the selected pig with a world-unit readout, and the
 * pig's own small control bar. Positions are written straight to the DOM
 * every frame — no React renders.
 */

const ACTIONS: { id: PigCommand; label: string; key: string }[] = [
  { id: 'roll', label: 'Roll', key: 'R' },
  { id: 'graze', label: 'Graze', key: 'G' },
  { id: 'wander', label: 'Wander', key: 'W' },
  { id: 'nap', label: 'Nap', key: 'N' },
];

export function SelectionOverlay({ app }: { app: OinkApp }) {
  const selectedId = useAppState(app.store, (s) => s.selectedId);
  const record = useAppState(app.store, (s) => findPig(s.history.present, s.selectedId));
  const boxRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const actionRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!selectedId) return;
    const box3 = new THREE.Box3();
    const corner = new THREE.Vector3();
    const update = () => {
      const pig = app.engine.herd.view(selectedId);
      const brain = app.engine.herd.brain(selectedId);
      const box = boxRef.current;
      const bar = barRef.current;
      if (!pig || !brain || !box || !bar) return;
      pig.bounds(box3);
      const cam = app.engine.camera;
      const rect = app.rect;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < 8; i++) {
        corner.set(i & 1 ? box3.max.x : box3.min.x, i & 2 ? box3.max.y : box3.min.y, i & 4 ? box3.max.z : box3.min.z).project(cam);
        const sx = ((corner.x + 1) / 2) * rect.width;
        const sy = ((1 - corner.y) / 2) * rect.height;
        minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
        minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
      }
      const pad = 6;
      box.style.transform = `translate(${(minX - pad).toFixed(1)}px, ${(minY - pad).toFixed(1)}px)`;
      box.style.width = `${(maxX - minX + pad * 2).toFixed(1)}px`;
      box.style.height = `${(maxY - minY + pad * 2).toFixed(1)}px`;
      if (labelRef.current) {
        const len = 2 * brain.halfLength;
        const mud = Math.round(brain.coat.muddiness() * 100);
        const kind = brain.piglet ? 'piglet' : 'pig';
        labelRef.current.textContent = `${kind} · ${len.toFixed(2)} m · ${mud > 2 ? `${mud}% muddy` : 'pink'}`;
      }
      // the action being done shows as pressed
      for (const a of ACTIONS) {
        const el = actionRefs.current[a.id];
        if (!el) continue;
        const on = brain.action === a.id || (a.id === 'wander' && brain.action === 'wander');
        el.classList.toggle('on', on);
        el.setAttribute('aria-pressed', String(on));
      }
      const barW = bar.offsetWidth;
      const barH = bar.offsetHeight;
      const cx = Math.min(rect.width - barW / 2 - 12, Math.max(barW / 2 + 12, (minX + maxX) / 2));
      const below = maxY + pad + 34 + barH < rect.height - 84;
      const y = below ? maxY + pad + 30 : minY - pad - barH - 12;
      bar.style.transform = `translate(${(cx - barW / 2).toFixed(1)}px, ${Math.max(8, y).toFixed(1)}px)`;
    };
    update();
    return app.engine.onBeforeRender(update);
  }, [app, selectedId]);

  if (!selectedId || !record) return null;
  return (
    <>
      <div className="select-box" ref={boxRef} aria-hidden="true">
        <i className="h tl" /><i className="h tr" /><i className="h bl" /><i className="h br" />
        <span className="select-label" ref={labelRef} />
      </div>
      <div className="pig-panel" ref={barRef}>
        <div className="pig-bar" role="toolbar" aria-label="Selected pig">
          {ACTIONS.map((a) => (
            <button
              key={a.id}
              ref={(el) => {
                actionRefs.current[a.id] = el;
              }}
              className="chip"
              aria-pressed={false}
              title={`${a.label} (${a.key})`}
              onClick={() => app.command(a.id)}
            >
              {a.label}
            </button>
          ))}
          <span className="sep" />
          <button className="icon-btn" title="Remove (Delete)" aria-label="Remove pig" onClick={() => app.remove()}>
            <Icon name="trash" />
          </button>
        </div>
      </div>
    </>
  );
}
