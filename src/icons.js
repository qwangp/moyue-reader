/** 统一线条图标，避免外部图标库依赖，离线也能正常显示 */
const paths = {
  upload: '<path d="M12 15.5V4.5m0 0L7.8 8.7M12 4.5l4.2 4.2"/><path d="M5 14.8v3.2A2.5 2.5 0 0 0 7.5 20.5h9a2.5 2.5 0 0 0 2.5-2.5v-3.2"/>',
  arrowRight: '<path d="M4.5 12h15m0 0-5.5-5.5M19.5 12 14 17.5"/>',
  arrowUpRight: '<path d="M7 17 17 7m0 0H8.5M17 7v8.5"/>',
  back: '<path d="M14.8 5.5 8.3 12l6.5 6.5"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  toc: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.5" cy="6.5" r=".9" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r=".9" fill="currentColor" stroke="none"/><circle cx="4.5" cy="17.5" r=".9" fill="currentColor" stroke="none"/>',
  tune: '<path d="M4 7h9.5M18 7h2M4 17h2M10.5 17H20M4 12h3M12 12h8"/><circle cx="16" cy="7" r="2"/><circle cx="8.8" cy="17" r="1.8"/><circle cx="10.2" cy="12" r="2"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.8h5V7M6.8 7l.8 11.4a1.8 1.8 0 0 0 1.8 1.6h5.2a1.8 1.8 0 0 0 1.8-1.6L17.2 7M10 10.8v5.4M14 10.8v5.4"/>',
  more: '<circle cx="5.5" cy="12" r="1.35" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.35" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.35" fill="currentColor" stroke="none"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5M12 14.6v2.2"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4.2h-4.2"/>',
  chevronRight: '<path d="m9.2 5.5 6.5 6.5-6.5 6.5"/>',
  minus: '<path d="M5.5 12h13"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  bookmark: '<path d="M6.5 4.8A1.8 1.8 0 0 1 8.3 3h7.4a1.8 1.8 0 0 1 1.8 1.8V21l-5.5-3.6L6.5 21V4.8Z"/>',
  bookOpen: '<path d="M12 6.8C10.3 5.5 8 5 4.3 5.3v12.5c3.7-.3 6 .2 7.7 1.5 1.7-1.3 4-1.8 7.7-1.5V5.3C16 5 13.7 5.5 12 6.8Zm0 0v12.5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.2M12 7.7v.3"/>',
  alert: '<path d="M12 4 3.4 19.2h17.2L12 4Z"/><path d="M12 9.5v4.6M12 16.8v.3"/>',
  file: '<path d="M7 3.5h6.8l4.2 4.2v12.8H7V3.5Z"/><path d="M13.6 3.7v4.3h4.3M9.8 12h4.6M9.8 15.2h4.6"/>',
  feather: '<path d="M19.5 4.5c-4.6-.6-8.8 1-11.4 3.7-2.2 2.3-2.6 5.3-2.3 7.9 2.7.4 5.8-.1 8-2.4 2.6-2.7 4.3-6.7 5.7-9.2Z"/><path d="M4.5 19.5c2.5-4.2 5.6-7.4 9.6-10.3"/>',
};

export function icon(name, size = 20, className = '') {
  const body = paths[name] || paths.info;
  return `<svg class="icon ${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
