import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simple from 'simple-icons';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const cardsDir = path.join(here, 'cards');
const readJson = async p => { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return null; } };
const exists = async p => { try { await fs.access(p); return true; } catch { return false; } };

const cfg = await readJson(path.join(here, 'config.json'));
const fontBuf = await fs.readFile(path.join(here, 'assets', 'JetBrainsMono-Regular.ttf'));
const seed = parseInt(crypto.createHash('sha1').update(cfg.username).digest('hex').slice(0, 8), 16);

// ---------- helpers ----------
function rng(s) {
  let a = s >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const n2 = n => Math.round(n * 100) / 100;
const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => {
  const A = hex2rgb(a), B = hex2rgb(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
function wrap(s, n) {
  const lines = []; let cur = '';
  for (const w of s.split(/\s+/)) {
    if ((cur + ' ' + w).trim().length > n) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}
const fmt = n => n >= 10000 ? (n / 1000).toFixed(0) + 'k' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dShort = iso => { const d = new Date(iso + 'T00:00:00Z'); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const dMonYear = iso => { const d = new Date(iso); return `${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

// ---------- themes ----------
const THEMES = {
  light: { card: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', sub: '#7A5E5A', lv: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'], sweep: '#FFFFFF' },
  dark: { card: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', sub: '#A98F8B', lv: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'], sweep: '#FFFFFF' }
};
for (const [k, t] of Object.entries(THEMES)) {
  t.mode = k;
  // 7 shades of the accent for the face
  t.ramp = Array.from({ length: 7 }, (_, i) => {
    const p = i / 6 * 3; const a = Math.floor(p), b = Math.min(a + 1, 3);
    return mix(t.lv[1 + a], t.lv[1 + b], p - a);
  });
}

// ---------- data ----------
function sampleData() {
  const r = rng(seed ^ 0xabc);
  const weeks = []; const start = new Date(); start.setUTCDate(start.getUTCDate() - 52 * 7 - start.getUTCDay());
  for (let w = 0; w < 53; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(start); dt.setUTCDate(start.getUTCDate() + w * 7 + d);
      if (dt > new Date()) continue;
      const v = r(); const level = v < 0.45 ? 0 : v < 0.7 ? 1 : v < 0.86 ? 2 : v < 0.95 ? 3 : 4;
      days.push({ date: dt.toISOString().slice(0, 10), count: level * 2, level });
    }
    weeks.push(days);
  }
  return {
    login: cfg.username, createdAt: '2024-01-01T00:00:00Z',
    stats: { commits: 120, prs: 8, issues: 3, stars: 12, repos: 6, followers: 4 },
    calendar: { total: weeks.flat().reduce((a, d) => a + d.count, 0), weeks },
    languages: [{ name: 'TypeScript', size: 50 }, { name: 'Python', size: 30 }, { name: 'JavaScript', size: 20 }],
    repos: []
  };
}
let data = await readJson(path.join(here, 'data', 'github.json'));
const isSample = !data;
if (isSample) { data = sampleData(); console.log('No fetched data found: using sample data.'); }

// ---------- face ----------
async function loadFace() {
  let file = null;
  for (const f of [path.join(here, 'avatar.jpg'), path.join(here, 'avatar.png'), path.join(here, 'data', 'avatar.jpg')])
    if (await exists(f)) { file = f; break; }
  const N = 40;
  if (!file) {
    // placeholder silhouette (head + shoulders), used until a real photo is available
    const lum = new Float32Array(N * N).fill(0.95);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const dx = (x - 19.5) / 9, dy = (y - 15) / 11.5;
      const head = dx * dx + dy * dy < 1;
      const sx = (x - 19.5) / 17, sy = (y - 40) / 12;
      const body = sx * sx + sy * sy < 1;
      if (head) lum[y * N + x] = 0.25 + 0.2 * Math.abs(dx);
      else if (body) lum[y * N + x] = 0.4;
    }
    return { lum, placeholder: true };
  }
  const { data: buf } = await sharp(file).resize(N, N, { fit: 'cover', position: 'attention' }).greyscale().normalise().raw().toBuffer({ resolveWithObject: true });
  return { lum: Float32Array.from(buf, v => v / 255), placeholder: false };
}
const face = await loadFace();
// background estimate: mean luminance of the outer ring
const bgLum = (() => {
  const N = 40; const ring = [];
  for (let i = 0; i < N; i++) for (const [x, y] of [[i, 0], [i, N - 1], [0, i], [N - 1, i]]) ring.push(face.lum[y * N + x]);
  ring.sort((a, b) => a - b);
  return ring[Math.floor(ring.length / 2)];
})();

// ---------- pixel font 5x7 ----------
const F = {
  A: '.###.#...##...#######...##...##...#', B: '####.#...##...#####.#...##...#####.', C: '.#####....#....#....#.....#.....####',
  D: '####.#...##...##...##...##...#####.', E: '######....#....####.#....#....#####', F: '######....#....####.#....#....#....',
  G: '.#####....#....#.####...##...#.###.', H: '#...##...##...#######...##...##...#', I: '#####..#....#....#....#....#..#####',
  J: '..###...#....#....#....##..#..##..', K: '#...##..#.#.#..##...#.#..#..#.#...#', L: '#....#....#....#....#....#....#####',
  M: '#...###.###.#.##.#.##...##...##...#', N: '#...###..##.#.##..###...##...##...#', O: '.###.#...##...##...##...##...#.###.',
  P: '####.#...##...#####.#....#....#....', Q: '.###.#...##...##...##.#.##..#..##.#', R: '####.#...##...#####.#.#..#..#.#...#',
  S: '.#####....#.....###.....#....#####.', T: '#####..#....#....#....#....#....#..', U: '#...##...##...##...##...##...#.###.',
  V: '#...##...##...##...##...#.#.#..#..', W: '#...##...##...##.#.##.#.###.###...#', X: '',
  Y: '#...##...#.#.#..#....#....#....#..', Z: '#####....#...#...#...#...#....#####'
};
// Glyphs that are easier to read as rows
const rowsOf = (...r) => r.join('');
F.C = rowsOf('.####', '#....', '#....', '#....', '#....', '#....', '.####');
F.J = rowsOf('..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..');
F.V = rowsOf('#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..');
F.X = rowsOf('#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#');
F.Y = rowsOf('#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..');

// ---------- card machinery ----------
const CSS = D => `
text{font-family:'JB',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.p,.t,.f,.d,.l,.g{animation-duration:${D}s;animation-iteration-count:infinite;animation-fill-mode:both;animation-timing-function:ease-out;transform-box:fill-box;transform-origin:center}
.p{animation-name:pop}.t{animation-name:fade}.f{animation-name:flip}.d{animation-name:drop}.l{animation-name:draw}.g{animation-name:glow}
@keyframes pop{0%{opacity:0;transform:scale(.3)}4%{opacity:1;transform:scale(1.12)}6%{transform:scale(1)}84%{opacity:1;transform:scale(1)}90%,100%{opacity:0;transform:scale(.3)}}
@keyframes fade{0%{opacity:0}3%{opacity:1}84%{opacity:1}90%,100%{opacity:0}}
@keyframes flip{0%{opacity:0;transform:scaleX(0)}6%{opacity:1;transform:scaleX(1)}84%{opacity:1;transform:scaleX(1)}90%,100%{opacity:0;transform:scaleX(0)}}
@keyframes drop{0%{opacity:0;transform:translateY(-34px)}5%{opacity:1;transform:translateY(0)}84%{opacity:1;transform:translateY(0)}90%,100%{opacity:0;transform:translateY(0)}}
@keyframes draw{0%{stroke-dashoffset:1;opacity:1}18%{stroke-dashoffset:0}84%{stroke-dashoffset:0;opacity:1}90%,100%{stroke-dashoffset:0;opacity:0}}
@keyframes glow{0%,46%{opacity:0}50%{opacity:.55}58%,100%{opacity:0}}
@media (prefers-reduced-motion:reduce){.p,.t,.f,.d,.l{animation:none!important;opacity:1!important;transform:none!important;stroke-dashoffset:0!important}.g{animation:none!important}}
`;

function makeCard(w, h, D, t, title) {
  const out = []; const chars = new Set(); const c = { w, h, D, t, title, out, chars };
  const del = d => `style="animation-delay:${n2(d)}s"`;
  c.add = s => out.push(s);
  c.sq = (x, y, s, fill, d = 0, cls = 'p', extra = '') =>
    out.push(`<rect class="${cls}" ${del(d)} x="${n2(x)}" y="${n2(y)}" width="${n2(s)}" height="${n2(s)}" rx="${n2(s * 0.22)}" fill="${fill}"${extra}/>`);
  c.text = (x, y, str, o = {}) => {
    const { size = 16, fill = t.text, anchor = 'start', d = null, extra = '' } = o;
    for (const ch of String(str)) chars.add(ch);
    const anim = d === null ? '' : ` class="t" ${del(d)}`;
    out.push(`<text${anim} x="${n2(x)}" y="${n2(y)}" font-size="${size}" fill="${fill}" text-anchor="${anchor}"${extra}>${esc(str)}</text>`);
  };
  // typed text: one element per character (monospace, advance 0.6em)
  c.typed = (x, y, str, o = {}) => {
    const { size = 16, fill = t.text, d = 0, step = 0.06 } = o;
    [...str].forEach((ch, i) => { if (ch !== ' ') c.text(x + i * size * 0.6, y, ch, { size, fill, d: d + i * step }); });
  };
  c.frame = () => out.unshift(`<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="14" fill="${t.card}" stroke="${t.border}" stroke-width="2"/>`);
  c.icon = (slug, x, y, size, fill) => {
    const ic = Object.values(simple).find(i => i && i.slug === slug);
    if (ic) return `<svg x="${n2(x)}" y="${n2(y)}" width="${size}" height="${size}" viewBox="0 0 24 24"><path d="${ic.path}" fill="${fill}"/></svg>`;
    return `<svg x="${n2(x)}" y="${n2(y)}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${fill}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/></svg>`;
  };
  c.sampleLabel = () => { if (isSample) c.text(w - 24, h - 16, 'Sample data', { size: 12, fill: t.sub, anchor: 'end' }); };
  return c;
}

async function finish(c) {
  c.frame();
  const woff = await subsetFont(fontBuf, [...c.chars].join('') || ' ', { targetFormat: 'woff2' });
  const b64 = woff.toString('base64');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${c.w}" height="${c.h}" viewBox="0 0 ${c.w} ${c.h}" role="img" aria-label="${esc(c.title)}"><title>${esc(c.title)}</title><style>@font-face{font-family:'JB';src:url(data:font/woff2;base64,${b64}) format('woff2')}${CSS(c.D)}</style>${c.out.join('')}</svg>`;
}

// ---------- cards ----------
function cardHeader(t) {
  const c = makeCard(1280, 420, 12, t, `${cfg.name} - ${cfg.role}`);
  const N = 40, x0 = 48, y0 = 30, pitch = 9, cs = 7.4;
  // photo as a grid
  const vals = []; let mn = 1, mx = 0;
  for (let i = 0; i < N * N; i++) {
    const l = face.lum[i]; const empty = Math.abs(l - bgLum) < 0.1;
    const v = t.mode === 'light' ? 1 - l : l;
    vals.push(empty ? -1 : v);
    if (!empty) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const v = vals[y * N + x];
    const fill = v < 0 ? t.lv[0] : t.ramp[Math.max(0, Math.min(6, Math.round(((v - mn) / (mx - mn || 1)) * 6)))];
    const dist = Math.hypot(x - 19.5, y - 19.5);
    c.sq(x0 + x * pitch + (pitch - cs) / 2, y0 + y * pitch + (pitch - cs) / 2, cs, fill, 0.1 + dist * 0.06);
  }
  // name on a contribution-style grid
  const letters = [...cfg.name.toUpperCase().replace(/[^A-Z ]/g, '').slice(0, 8)];
  const cols = letters.length * 6 - 1, gcols = cols + 4, rows = 9;
  const gp = Math.min(20, Math.floor(790 / gcols)), gs = gp * 0.8, gx = 450, gy = 62;
  const lit = new Map();
  letters.forEach((ch, li) => {
    const g = F[ch]; if (!g) return;
    for (let ry = 0; ry < 7; ry++) for (let rx = 0; rx < 5; rx++)
      if (g[ry * 5 + rx] === '#') lit.set(`${2 + li * 6 + rx},${1 + ry}`, 2 + li * 6 + rx);
  });
  const r = rng(seed);
  for (let y = 0; y < rows; y++) for (let x = 0; x < gcols; x++) {
    const v = r(); let lvl = v < 0.6 ? 0 : v < 0.85 ? 1 : 2;
    if (lit.has(`${x},${y}`)) lvl = 0;
    c.sq(gx + x * gp + (gp - gs) / 2, gy + y * gp + (gp - gs) / 2, gs, t.lv[lvl], 0.1 + (x + y * 0.3) * 0.02);
  }
  for (const [k, col] of lit) {
    const [x, y] = k.split(',').map(Number);
    c.sq(gx + x * gp + (gp - gs) / 2, gy + y * gp + (gp - gs) / 2, gs, t.mode === 'dark' ? t.lv[4] : t.lv[3], 1.6 + col * 0.06);
  }
  for (const [k, col] of lit) {
    const [x, y] = k.split(',').map(Number);
    c.sq(gx + x * gp + (gp - gs) / 2, gy + y * gp + (gp - gs) / 2, gs, t.sweep, col * 0.05, 'g', ' opacity="0"');
  }
  const ty = gy + rows * gp + 52;
  let y = ty;
  for (const line of wrap(cfg.role, Math.floor(790 / (26 * 0.6)))) { c.text(gx, y, line, { size: 26, d: 3.2 }); y += 34; }
  c.text(gx, y + 4, cfg.tagline, { size: 18, fill: t.sub, d: 3.4 });
  c.text(gx, y + 40, `// ${cfg.location}`, { size: 16, fill: t.lv[3], d: 3.6 });
  return c;
}

function cardAbout(t) {
  const items = cfg.about, rowH = 52, h = 100 + items.length * rowH;
  const c = makeCard(1280, h, 12, t, 'About me as a git log');
  c.text(40, 54, '$ git log --graph --oneline', { size: 20, fill: t.sub, d: 0.1 });
  const x = 60, top = 100, bot = top + (items.length - 1) * rowH;
  c.add(`<path class="l" style="animation-delay:0.4s" d="M${x} ${top} V${bot}" pathLength="1" stroke-dasharray="1" stroke="${t.lv[3]}" stroke-width="3" fill="none"/>`);
  items.forEach((it, i) => {
    const y = top + i * rowH, d = 0.5 + i * 0.7;
    const hash = crypto.createHash('sha1').update(it.msg).digest('hex').slice(0, 7);
    const date = resolveDate(it.date);
    c.sq(x - 8, y - 8, 16, i === 0 ? t.lv[3] : t.card, d, 'p', ` stroke="${t.lv[3]}" stroke-width="3"`);
    c.text(100, y + 7, hash, { size: 20, fill: t.lv[3], d });
    let mx = 100 + 7 * 12 + 18;
    if (i === 0) { c.text(mx, y + 7, '(HEAD -> main)', { size: 20, fill: t.lv[4 - (t.mode === 'light' ? 0 : 1)], d }); mx += 15 * 12 + 6; }
    c.text(mx, y + 7, it.msg, { size: 20, d });
    c.text(1240, y + 7, date, { size: 18, fill: t.sub, anchor: 'end', d });
  });
  return c;
}
function resolveDate(s) {
  return String(s)
    .replace('{joined}', data.createdAt ? dMonYear(data.createdAt) : '')
    .replace(/\{repo:([^}]+)\}/, (_, n) => { const r = (data.repos || []).find(r => r.name === n); return r ? dMonYear(r.createdAt) : 'recently'; });
}

function cardStack(t) {
  const items = cfg.stack, per = 8, rows = Math.ceil(items.length / per), tile = 136, gap = 16;
  const h = 76 + rows * (tile + gap) + 10;
  const c = makeCard(1280, h, 12, t, 'Tech stack');
  c.text(40, 48, '$ ls stack/', { size: 20, fill: t.sub, d: 0.1 });
  items.forEach((it, i) => {
    const col = i % per, row = Math.floor(i / per);
    const x = 40 + col * (tile + gap), y = 70 + row * (tile + gap), d = 0.3 + i * 0.22;
    c.add(`<g class="f" style="animation-delay:${n2(d)}s"><rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="14" fill="${t.lv[0]}" stroke="${t.border}" stroke-width="1.5"/>${c.icon(it.icon, x + tile / 2 - 24, y + 28, 48, t.lv[3])}`);
    for (const ch of it.name) c.chars.add(ch);
    c.add(`<text x="${x + tile / 2}" y="${y + tile - 22}" font-size="16" fill="${t.text}" text-anchor="middle">${esc(it.name)}</text></g>`);
  });
  return c;
}

function cardStats(t) {
  const c = makeCard(630, 340, 12, t, 'GitHub stats');
  c.text(30, 48, '$ git shortlog', { size: 20, fill: t.sub, d: 0.1 });
  const s = data.stats;
  const items = [['commits', s.commits], ['PRs', s.prs], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos]];
  const base = 270, bh = 20, bg = 4;
  items.forEach(([label, v], ti) => {
    const n = v <= 0 ? 0 : Math.max(1, Math.round(Math.log10(v + 1) / Math.log10(5000) * 10));
    const x = 30 + ti * 114 + 29;
    for (let i = 0; i < Math.min(n, 10); i++) {
      const y = base - (i + 1) * (bh + bg) + bg;
      c.add(`<rect class="d" style="animation-delay:${n2(0.3 + ti * 0.25 + i * 0.12)}s" x="${x}" y="${y}" width="56" height="${bh}" rx="4" fill="${i === n - 1 ? t.lv[4] : t.lv[3]}"/>`);
    }
    const topY = base - n * (bh + bg) - 8;
    c.text(x + 28, topY, fmt(v), { size: 22, anchor: 'middle', d: 0.3 + ti * 0.25 + n * 0.12 });
    c.text(x + 28, base + 28, label, { size: 15, fill: t.sub, anchor: 'middle' });
  });
  c.text(30, 328, 'commits: last 12 months, log scale', { size: 12, fill: t.sub });
  c.sampleLabel();
  return c;
}

function cardLangs(t) {
  const c = makeCard(630, 340, 12, t, 'Top languages');
  c.text(30, 48, '$ git languages', { size: 20, fill: t.sub, d: 0.1 });
  const total = data.languages.reduce((a, l) => a + l.size, 0) || 1;
  let top = data.languages.slice(0, 4).map(l => ({ name: l.name, share: l.size / total * 100 }));
  const other = 100 - top.reduce((a, l) => a + l.share, 0);
  if (data.languages.length > 4) top.push({ name: 'Other', share: other });
  const sum = top.reduce((a, l) => a + l.share, 0);
  top = top.map(l => ({ ...l, share: l.share / sum * 100 }));
  // largest remainder -> 100 squares
  const counts = top.map(l => Math.floor(l.share));
  let left = 100 - counts.reduce((a, b) => a + b, 0);
  top.map((l, i) => [l.share - counts[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { counts[i]++; left--; } });
  const cols = [t.lv[4], t.lv[3], t.lv[2], t.lv[1], t.sub];
  let idx = 0;
  top.forEach((l, li) => {
    for (let k = 0; k < counts[li]; k++, idx++) {
      const gx = idx % 10, gy = Math.floor(idx / 10);
      c.sq(30 + gx * 26, 68 + gy * 26, 22, cols[li], 0.3 + idx * 0.03);
    }
  });
  top.forEach((l, i) => {
    const y = 100 + i * 46, d = 0.8 + i * 0.4;
    c.sq(320, y - 16, 20, cols[i], d);
    c.text(352, y, l.name, { size: 18, d });
    c.text(352, y + 20, `${counts[i]}%`, { size: 15, fill: t.sub, d });
  });
  c.sampleLabel();
  return c;
}

function streaks(weeks) {
  const days = weeks.flat();
  let best = { len: 0, start: 0, end: -1 }, cur = null;
  days.forEach((d, i) => {
    if (d.count > 0) { if (!cur) cur = { start: i, len: 0 }; cur.len++; if (cur.len > best.len) best = { len: cur.len, start: cur.start, end: i }; } else cur = null;
  });
  let i = days.length - 1; if (i >= 0 && days[i].count === 0) i--;
  let cl = 0, ce = i; while (i >= 0 && days[i].count > 0) { cl++; i--; }
  return { days, best, current: { len: cl, start: ce - cl + 1, end: ce } };
}

function cardStreak(t) {
  const c = makeCard(1280, 300, 14, t, 'Contribution streak');
  c.text(40, 44, '$ git log --since="1 year ago"', { size: 20, fill: t.sub, d: 0.1 });
  const weeks = data.calendar.weeks, p = 17, s = 14, x0 = 40, y0 = 82;
  const st = streaks(weeks);
  let lastMonth = -1;
  weeks.forEach((w, wi) => {
    const m = new Date(w[0].date + 'T00:00:00Z').getUTCMonth();
    if (m !== lastMonth && wi < 50) { c.text(x0 + wi * p, y0 - 10, MON[m], { size: 12, fill: t.sub, d: 0.2 }); }
    lastMonth = m;
  });
  const pos = new Map();
  weeks.forEach((w, wi) => w.forEach(d => {
    const dow = new Date(d.date + 'T00:00:00Z').getUTCDay();
    pos.set(d.date, [x0 + wi * p, y0 + dow * p]);
    c.sq(x0 + wi * p, y0 + dow * p, s, t.lv[d.level], 0.2 + wi * 0.03);
  }));
  const span = Math.min(0.14, 4.5 / Math.max(1, st.best.len));
  for (let k = st.best.start; k <= st.best.end; k++) {
    const d = st.days[k]; const [x, y] = pos.get(d.date);
    c.sq(x, y, s, t.lv[4], 2.6 + (k - st.best.start) * span, 'p', ` stroke="${t.text}" stroke-width="1.5"`);
  }
  // legend
  c.text(x0, y0 + 7 * p + 30, 'Less', { size: 13, fill: t.sub });
  t.lv.forEach((col, i) => c.sq(x0 + 44 + i * 18, y0 + 7 * p + 18, 14, col, 0));
  c.text(x0 + 44 + 5 * 18 + 6, y0 + 7 * p + 30, 'More', { size: 13, fill: t.sub });
  if (st.best.len > 0) c.text(x0 + 330, y0 + 7 * p + 30, `outlined squares: longest streak, ${st.best.len} days`, { size: 13, fill: t.sub });
  // stats
  const sx = 990;
  const range = (a, b) => (a < 0 || b < a) ? '' : `${dShort(st.days[a].date)} - ${dShort(st.days[b].date)}`;
  const blocks = [
    ['Total contributions', fmt(data.calendar.total), 'last 12 months'],
    ['Current streak', `${st.current.len} days`, st.current.len ? range(st.current.start, st.current.end) : 'start one today'],
    ['Longest streak', `${st.best.len} days`, range(st.best.start, st.best.end)]
  ];
  blocks.forEach(([l, v, sub], i) => {
    const y = 78 + i * 74, d = 0.6 + i * 0.5;
    c.text(sx, y, l, { size: 14, fill: t.sub, d });
    c.text(sx, y + 30, v, { size: 30, fill: i === 0 ? t.text : t.lv[3], d });
    c.text(sx, y + 50, sub, { size: 13, fill: t.sub, d });
  });
  c.sampleLabel();
  return c;
}

function cardProjectsHead(t) {
  const c = makeCard(1280, 90, 12, t, 'Projects');
  c.text(40, 54, '$ ls ~/projects', { size: 24, d: 0.1 });
  const r = rng(seed ^ 7);
  for (let i = 0; i < 24; i++) {
    const v = r(); c.sq(940 + i * 13, 34 + (i % 2) * 0, 10, t.lv[v < 0.4 ? 1 : v < 0.7 ? 2 : v < 0.9 ? 3 : 4], 0.2 + i * 0.05);
  }
  return c;
}

function cardProject(t, p) {
  const c = makeCard(630, 210, 12, t, `Project ${p.name}`);
  c.text(30, 52, p.name, { size: 26, fill: t.lv[3], d: 0.2 });
  let y = 88;
  for (const line of wrap(p.description, 54).slice(0, 3)) { c.text(30, y, line, { size: 16, d: 0.5 }); y += 24; }
  if (p.language) { c.sq(30, 158, 14, t.lv[3], 0.9); c.text(52, 170, p.language, { size: 15, fill: t.sub, d: 0.9 }); }
  let x = p.language ? 52 + p.language.length * 9 + 24 : 30;
  (p.tags || []).forEach((tag, i) => {
    const w = tag.length * 8.4 + 22;
    c.add(`<rect class="p" style="animation-delay:${n2(1.1 + i * 0.2)}s" x="${n2(x)}" y="154" width="${n2(w)}" height="24" rx="5" fill="${t.lv[1]}"/>`);
    c.text(x + w / 2, 171, tag, { size: 14, fill: t.lv[4], anchor: 'middle', d: 1.1 + i * 0.2, extra: t.mode === 'dark' ? '' : '' });
    x += w + 8;
  });
  return c;
}

function cardLink(t, l) {
  const c = makeCard(300, 90, 12, t, `Link: ${l.label}`);
  c.add(`<g class="p" style="animation-delay:0.3s">${c.icon(l.icon, 30, 22, 46, t.lv[3])}</g>`);
  c.text(98, 46, l.label, { size: 22, d: 0.5 });
  c.text(98, 68, l.sub || '', { size: 14, fill: t.sub, d: 0.6 });
  return c;
}

function cardFooter(t) {
  const c = makeCard(1280, 150, 12, t, 'git push origin main');
  c.typed(40, 46, '$ git push origin main', { size: 22, d: 0.3, step: 0.06 });
  const n = 40;
  for (let i = 0; i < n; i++) c.sq(40 + i * 29, 68, 24, t.lv[i < n ? 3 : 0], 1.9 + i * 0.04);
  c.text(40, 128, 'Everything up-to-date', { size: 20, fill: t.lv[3], d: 3.8 });
  return c;
}

// ---------- build ----------
const projects = [...cfg.projects];
if (projects.length % 2 === 1)
  projects.push({ name: 'More on GitHub', url: `https://github.com/${cfg.username}?tab=repositories`, description: 'More tools and experiments are on the way. Follow along on GitHub.', language: '', tags: ['follow'] });

const cards = [
  { id: 'header', build: cardHeader, alt: `${cfg.name}: ${cfg.role}`, width: '100%' },
  { id: 'about', build: cardAbout, alt: 'About me, shown as a git log', width: '100%' },
  { id: 'stack', build: cardStack, alt: 'Tech stack', width: '100%' },
  { id: 'stats', build: cardStats, alt: 'GitHub stats', width: '49%' },
  { id: 'languages', build: cardLangs, alt: 'Top languages', width: '49%' },
  { id: 'streak', build: cardStreak, alt: 'Contribution graph and streaks', width: '100%' },
  { id: 'projects', build: cardProjectsHead, alt: 'Projects', width: '100%' },
  ...projects.map((p, i) => ({ id: `project-${i + 1}`, build: t => cardProject(t, p), alt: `Project: ${p.name}. ${p.description}`, width: '49%', href: p.url })),
  ...cfg.links.map((l, i) => ({ id: `link-${i + 1}`, build: t => cardLink(t, l), alt: `${l.label} ${l.sub || ''}`.trim(), width: '23%', href: l.url })),
  { id: 'footer', build: cardFooter, alt: 'git push origin main: everything up-to-date', width: '100%' }
];

await fs.rm(cardsDir, { recursive: true, force: true });
await fs.mkdir(cardsDir, { recursive: true });
for (const card of cards) for (const mode of ['light', 'dark']) {
  const svg = await finish(card.build(THEMES[mode]));
  await fs.writeFile(path.join(cardsDir, `${card.id}-${mode}.svg`), svg);
}

const pic = card => {
  const img = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${card.id}-dark.svg"><img src="profile/cards/${card.id}-light.svg" alt="${esc(card.alt)}" width="${card.width}"></picture>`;
  return card.href ? `<a href="${esc(card.href)}">${img}</a>` : img;
};
const groups = [];
for (const card of cards) {
  const last = groups[groups.length - 1];
  if (last && last.width === card.width && card.width !== '100%') last.items.push(card); else groups.push({ width: card.width, items: [card] });
}
const readme = `<div align="center">\n\n${groups.map(g => g.items.map(pic).join('\n')).join('\n\n')}\n\n</div>\n`;
await fs.writeFile(path.join(root, 'README.md'), readme);

// local preview page (GitHub README width)
const prev = `<!doctype html><meta charset="utf-8"><title>Preview</title><style>body{margin:0;padding:24px;font-family:system-ui}.m{display:flex;gap:24px;flex-wrap:wrap}.c{width:888px;padding:24px;border-radius:8px}.l{background:#fff}.d{background:#0d1117}img{max-width:100%}</style><div class="m">${['light', 'dark'].map(m => `<div class="c ${m[0]}"><div align="center">${cards.map(cd => `<img src="cards/${cd.id}-${m}.svg" style="width:${cd.width}" alt="">`).join('')}</div></div>`).join('')}</div>`;
await fs.writeFile(path.join(here, 'preview.html'), prev);
console.log(`Rendered ${cards.length * 2} SVGs and README.md${isSample ? ' (sample data)' : ''}`);
