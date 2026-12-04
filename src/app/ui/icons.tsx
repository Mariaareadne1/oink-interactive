// Small line icons, drawn for this UI at 20px on a 20-unit grid.

interface IconProps {
  name: IconName;
}

export type IconName =
  | 'pig' | 'mud' | 'undo' | 'redo' | 'help' | 'menu'
  | 'trash' | 'close' | 'soundOn' | 'soundOff' | 'record' | 'stop';

const FILLED: ReadonlySet<IconName> = new Set(['record', 'stop']);

const paths: Record<IconName, string> = {
  // a round little pig in a loop: body, ear, snout, two legs
  pig: 'M4.2 11.3c0-3.4 2.6-5.3 6-5.3 3.6 0 5.8 1.9 5.8 4.6 0 2.9-2.4 4.4-5.9 4.4-3.5 0-5.9-1.3-5.9-3.7M13.2 6.6l.9-2 .9 2.6M16 10.4h1.3v1.6H16M7 14.6v1.9M13 14.6v1.9M4.2 10.6c-.9-.2-1.3-1-.9-1.6',
  // a round brush laying a puddle
  mud: 'M3.5 15.5c1.4-1.2 3.6-1.4 5.3-.8 1.9.7 4.4.7 5.9-.4 1-.7 2.2-.4 1.7.7-.8 1.6-3.9 2.5-7.4 2.3-2.4-.1-4.7-.6-5.5-1.8M11 12.5l4.8-8.2M15.2 3.2l1.6 1-1.1 1.8-1.6-1z',
  undo: 'M7.5 6.5 4 10l3.5 3.5M4.5 10H12a4 4 0 0 1 0 8h-1',
  redo: 'M12.5 6.5 16 10l-3.5 3.5M15.5 10H8a4 4 0 0 0 0 8h1',
  help: 'M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15M7.9 7.8a2.2 2.2 0 1 1 3 2c-.6.3-.9.8-.9 1.4v.5M10 14.2v.1',
  menu: 'M4.5 10h.1M10 10h.1M15.5 10h.1',
  trash: 'M4.5 6h11M8 6V4.5h4V6M6 6l.7 10h6.6L14 6',
  close: 'M5 5l10 10M15 5 5 15',
  soundOn: 'M3.5 8h3l4-3.5v11l-4-3.5h-3zM13.5 7.5a3.5 3.5 0 0 1 0 5M15.5 5.5a6.4 6.4 0 0 1 0 9',
  soundOff: 'M3.5 8h3l4-3.5v11l-4-3.5h-3zM13.5 8l4 4M17.5 8l-4 4',
  // a round red dot to start filming; a rounded square to stop
  record: 'M10 15.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11',
  stop: 'M6.8 5.5h6.4a1.3 1.3 0 0 1 1.3 1.3v6.4a1.3 1.3 0 0 1-1.3 1.3H6.8a1.3 1.3 0 0 1-1.3-1.3V6.8a1.3 1.3 0 0 1 1.3-1.3',
};

export function Icon({ name }: IconProps) {
  return (
    <svg className="icon" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
      <path d={paths[name]} fill={FILLED.has(name) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={name === 'menu' ? 2.6 : 1.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
