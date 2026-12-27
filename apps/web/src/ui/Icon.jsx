const PATHS = {
  select: 'M5 3l6.5 17 2.4-7.1L21 10.5z',
  hand: 'M8 12V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5v-1a1.5 1.5 0 0 1 3 0V11m0-5.500a1.500 1.500 0 0 1 3 0V13m0-4a1.500 1.500 0 0 1 3 0v5a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.600-2.800L3.500 14a1.600 1.600 0 0 1 2.500-2l2 2',
  sticky: 'M4 4h16v10l-6 6H4zM14 20v-6h6',
  rect: 'M4 6h16v12H4z',
  ellipse: 'M12 5c5 0 9 3 9 7s-4 7-9 7-9-3-9-7 4-7 9-7z',
  text: 'M5 7V5h14v2M12 5v14M9 19h6',
  connector: 'M5 19L19 5M10 5h9v9',
  frame: 'M7 3v18M17 3v18M3 7h18M3 17h18',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  back: 'M15 18l-6-6 6-6',
  close: 'M6 6l12 12M18 6L6 18',
  comment: 'M21 12a8 8 0 0 1-8 8H4l2-3.500A8 8 0 1 1 21 12z',
  spark: 'M12 3l2 6.500L20.500 12 14 14.500 12 21l-2-6.500L3.500 12 10 9.500z',
  history: 'M3 12a9 9 0 1 0 3-6.700L3 8M3 3v5h5M12 7v5l3.500 2',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4',
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  front: 'M12 19V6M6 11l6-6 6 6',
  behind: 'M12 5v13M6 13l6 6 6-6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  check: 'M5 12.500l4.500 4.500L19 7.500',
};

export function Icon({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
  );
}

export function Logo() {
  return (
    <span className="logo">
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        <rect x="1" y="5" width="15" height="15" rx="2" fill="#FDE047" transform="rotate(-7 8 12)" />
        <rect x="10" y="7" width="15" height="15" rx="2" fill="#4f46e5" transform="rotate(5 17 14)" />
      </svg>
      Mirro
    </span>
  );
}
