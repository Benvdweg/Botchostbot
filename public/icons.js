// Small line icons (24×24, drawn with the current text colour), used instead of emoji
// so the game has one consistent look on every phone.
const PATHS = {
  sun: '<circle cx="12" cy="12" r="4.5"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>',
  skull: '<path d="M12 3a8 8 0 0 0-8 8c0 2.6 1.3 4.6 3 5.8V20h10v-3.2c1.7-1.2 3-3.2 3-5.8a8 8 0 0 0-8-8z"/><circle cx="9" cy="11.5" r="1.6"/><circle cx="15" cy="11.5" r="1.6"/><path d="M10 20v-2M14 20v-2"/>',
  ghost: '<path d="M6 20V10a6 6 0 0 1 12 0v10l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5z"/><path d="M10 10h.01M14 10h.01"/>',
  hand: '<path d="M8 13V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v7c0 4-2.6 7-6.5 7-2.4 0-4-1-5.4-3L3 13.5A1.5 1.5 0 0 1 5.5 12L8 14"/>',
  scales: '<path d="M12 3v17M6 20h12M4 7h16M7 7l-3 7a3 3 0 0 0 6 0zM17 7l-3 7a3 3 0 0 0 6 0z"/>',
  hourglass: '<path d="M6 3h12M6 21h12M7 3c0 5 10 6 10 9s-10 4-10 9M17 3c0 5-10 6-10 9s10 4 10 9"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeClosed: '<path d="M2 11s3.6 5 10 5 10-5 10-5M5.5 14.5 4 17M18.5 14.5 20 17M12 16v3M8.5 15.7 7.6 18.6M15.5 15.7l.9 2.9"/>',
  crown: '<path d="M3 18h18M4 18 3 7l5 4 4-6 4 6 5-4-1 11"/>',
  automaton: '<rect x="5" y="8" width="14" height="11" rx="2"/><path d="M12 4v4M9.5 12.5h.01M14.5 12.5h.01M9 16h6M3 12v3M21 12v3"/>',
  quill: '<path d="M20 4C13 4 8 9 6.5 17L4 20M6.5 17c4 0 8-3 9.5-7M13.5 6.5l4 4"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5V5.5M8 7h8"/>',
  mask: '<path d="M3.5 6c3.5 1.2 13.5 1.2 17 0v6c0 4.5-4 8-8.5 8S3.5 16.5 3.5 12z"/><path d="M7.5 11.5c.8-.8 2.2-.8 3 0M13.5 11.5c.8-.8 2.2-.8 3 0M10 16c1.2.7 2.8.7 4 0"/>',
  town: '<path d="M3 21V10l5-4 5 4v11M13 21v-8l4-3 4 3v8M2 21h20M7 21v-4h2v4M8 3v3"/>',
  tower: '<path d="M9 21V9l3-5 3 5v12M7 21h10M12 11.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM12 13l.8-.8"/>',
  signal: '<path d="M4.9 9.5a10 10 0 0 1 14.2 0M7.8 12.4a6 6 0 0 1 8.4 0M10.6 15.3a2 2 0 0 1 2.8 0"/><circle cx="12" cy="18.5" r=".6"/>',
  warn: '<path d="M12 3 2 20h20zM12 10v4.5M12 17h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  door: '<path d="M13 4H5v16h8M9 12h11M17 9l3 3-3 3"/>',
  bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4"/>',
};

// A flat silhouette of the town: houses, a church and the clocktower (with its clock cut out).
const SKYLINE = 'M0 90V66h10v-8l8-8 8 8v8h6V54h4v-6h4v6h4v16h8V52l12-12 12 12v16h8v-8l6-6 6 6v12h8V56l14-14 14 14v16h4V40h4V30l4-8 4 8v10h4v32h8v-10l8-6 8 6v8h6V30h4v-8L200 0l14 22v8h4v40h8V58l10-10 10 10v10h8V50h4v-6h4v6h4v22h8V56l12-12 12 12v14h8v-8l8-8 8 8v6h8V48l8-8 8 8v22h8V60l8-8 8 8v6h8V56h4v-6h4v6h4v8h10v26z'
  + 'M194 46a6 6 0 1 0 12 0a6 6 0 1 0-12 0zM60 56h4v7h-4zM124 58h4v9h-4zM142 44h4v7h-4zM196 62h8v8h-8zM282 58h4v8h-4zM336 52h4v7h-4z';

/** The town skyline as a flat SVG, filled with the current colour. */
export function skyline(cls = '') {
  return `<svg class="skyline ${cls}" viewBox="0 0 400 90" preserveAspectRatio="xMidYMax meet" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${SKYLINE}"/></svg>`;
}

/** An inline icon: icon('moon'), icon('skull', 'seat-icon'). */
export function icon(name, cls = '') {
  return `<svg class="icon ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] ?? ''}</svg>`;
}

/** 1 → I, 4 → IV … (day and night numbers, like a clock face). */
export function roman(n) {
  if (!(n > 0)) return String(n);
  const map = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  let out = '';
  for (const [v, s] of map) while (n >= v) { out += s; n -= v; }
  return out;
}
