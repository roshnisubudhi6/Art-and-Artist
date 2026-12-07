// Shared helpers for the fetch and build scripts.

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const stripTags = (s) => String(s ?? '').replace(/<[^>]*>/g, '').trim();

export const fold = (s) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const norm = (s) => fold(s).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

export const slugify = (s) => norm(s).replace(/ /g, '-').slice(0, 60) || 'item';

// Colour helpers: every accent must carry white text (WCAG 4.5:1), so light ones are darkened.
const hexToRgb = (h) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const rgbToHex = (r) => '#' + r.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const lum = (rgb) => {
  const [r, g, b] = rgb.map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrastWithWhite = (hex) => {
  const rgb = hexToRgb(hex);
  return rgb ? 1.05 / (lum(rgb) + 0.05) : 0;
};
export function safeAccent(hex) {
  let rgb = hexToRgb(hex);
  if (!rgb) return null;
  for (let i = 0; i < 40 && 1.05 / (lum(rgb) + 0.05) < 4.6; i++) rgb = rgb.map((v) => v * 0.92);
  return rgbToHex(rgb);
}

// Pigment-like fallbacks for items with no colour of their own. All pass contrast with white.
const PALETTE = ['#8A5A12', '#002FA7', '#A3162B', '#2F6B57', '#2F5D7C', '#6E2A1E', '#5A4A7A', '#7A4E2D', '#24594A', '#8B2E1F'];
export function paletteFor(key) {
  let h = 0;
  for (const c of String(key)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

// Split "Paris, France from Japan" into ["Paris", "France", "Japan"].
export const splitPlaces = (p) =>
  String(p || '')
    .split(/,| and | from |\//i)
    .map((s) => s.trim())
    .filter(Boolean);
