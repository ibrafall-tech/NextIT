// Graphiques SVG : courbes, barres, anneaux, jauge. Chaque point a son infobulle (attribut data-tip).
import { esc, fmtNum } from './ui.js';

const CATEGORIES = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];
const W = 320;
const H = 176;
const M = { top: 16, right: 8, bottom: 22, left: 34 };

const short = (n) => {
  if (Math.abs(n) >= 1e6) return `${fmtNum(Math.round((n / 1e6) * 10) / 10)} M`;
  if (Math.abs(n) >= 1e4) return `${fmtNum(Math.round(n / 1e3))} k`;
  return fmtNum(n);
};

/** Pas d'axe lisible : 1, 2, 5 × 10^n. */
function niceMax(max, ticks = 4) {
  if (max <= 0) return ticks;
  const step = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(step));
  const nice = [1, 2, 2.5, 5, 10].find((m) => m * mag >= step) * mag;
  return nice * ticks;
}

function frame(min, max, labels, unit = '') {
  const ticks = 4;
  const y = (v) => M.top + (H - M.top - M.bottom) * (1 - (v - min) / (max - min));
  let out = '';
  for (let i = 0; i <= ticks; i++) {
    const v = min + ((max - min) * i) / ticks;
    out += `<line class="gridline" x1="${M.left}" x2="${W - M.right}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${M.left - 7}" y="${y(v) + 4}" text-anchor="end">${esc(short(v))}${unit}</text>`;
  }
  const step = (W - M.left - M.right) / labels.length;
  const x = (i) => M.left + step * (i + 0.5);
  const every = labels.length > 8 ? 2 : 1;
  labels.forEach((l, i) => {
    if ((labels.length - 1 - i) % every === 0) out += `<text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(l.split(' ')[0])}</text>`;
  });
  return { out, x, y, step };
}

function callout(x, y, text) {
  const w = text.length * 6.6 + 14;
  const bx = Math.max(M.left, Math.min(x - w / 2, W - M.right - w));
  const by = Math.max(0, y - 30);
  return `<g class="callout" pointer-events="none"><rect x="${bx}" y="${by}" width="${w}" height="21" rx="6"/><text x="${bx + w / 2}" y="${by + 14.5}" text-anchor="middle">${esc(text)}</text></g>`;
}

/** Courbe lissée (Catmull-Rom) entre les points. */
function smooth(pts) {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [p0, p1, p2, p3] = [pts[i - 1] || pts[i], pts[i], pts[i + 1], pts[i + 2] || pts[i + 1]];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0]} ${Math.min(c1[1], H - M.bottom)} ${c2[0]} ${Math.min(c2[1], H - M.bottom)} ${p2[0]} ${p2[1]}`;
  }
  return d;
}

let gradientId = 0;

/** rows : [{ label, nombre }]. */
export function lineChart(rows, { color = 'var(--primary)', unit = '', suffix = '', min = 0, max, tip = fmtNum } = {}) {
  const values = rows.map((r) => r.nombre).filter((v) => v !== null);
  if (!values.length) return '<p class="muted small">Rien à afficher pour le moment.</p>';
  const top = max ?? niceMax(Math.max(...values));
  const f = frame(min, top, rows.map((r) => r.label), unit);
  const pts = rows.map((r, i) => (r.nombre === null ? null : [f.x(i), f.y(r.nombre)])).filter(Boolean);
  const id = `g${++gradientId}`;
  const base = H - M.bottom;
  const last = pts[pts.length - 1];
  const peakI = rows.reduce((b, r, i) => ((r.nombre ?? -Infinity) > (rows[b].nombre ?? -Infinity) ? i : b), 0);
  const markI = suffix === '%' ? rows.length - 1 : peakI;
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(rows.map((r) => `${r.label} : ${tip(r.nombre)}${suffix}`).join(', '))}">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${f.out}
    <path d="${smooth(pts)}L${last[0]} ${base}L${pts[0][0]} ${base}Z" fill="url(#${id})"/>
    <path d="${smooth(pts)}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>
    ${rows.map((r, i) => (r.nombre === null ? '' : `<circle cx="${f.x(i)}" cy="${f.y(r.nombre)}" r="${i === markI ? 4.5 : 3}" fill="${i === markI ? color : 'var(--card)'}" stroke="${color}" stroke-width="2"/>`)).join('')}
    ${rows[markI].nombre !== null ? callout(f.x(markI), f.y(rows[markI].nombre), `${tip(rows[markI].nombre)}${suffix}`) : ''}
    ${rows.map((r, i) => `<rect class="hit" x="${f.x(i) - f.step / 2}" y="${M.top}" width="${f.step}" height="${base - M.top}" data-tip="${esc(`${r.label} : ${r.nombre === null ? 'pas de donnée' : `${tip(r.nombre)}${suffix}`}`)}"/>`).join('')}
  </svg></div>`;
}

/** rows : [{ label, nombre, href? }]. */
export function barChart(rows, { color = 'var(--primary)', suffix = '', tip = fmtNum, labelTop = false } = {}) {
  const peak = Math.max(...rows.map((r) => r.nombre), 0);
  if (peak === 0) return '<p class="muted small">Rien à afficher pour le moment.</p>';
  const top = niceMax(peak);
  const f = frame(0, top, rows.map((r) => r.label));
  const bw = Math.min(30, f.step * 0.62);
  const base = H - M.bottom;
  const peakI = rows.findIndex((r) => r.nombre === peak);
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(rows.map((r) => `${r.label} : ${tip(r.nombre)}${suffix}`).join(', '))}">
    ${f.out}
    ${rows.map((r, i) => {
      const y = f.y(r.nombre);
      const h = Math.max(base - y, r.nombre ? 2 : 0);
      return `<path d="M${f.x(i) - bw / 2} ${base}v${-(h - Math.min(5, h))}q0 -${Math.min(5, h)} ${Math.min(5, h)} -${Math.min(5, h)}h${bw - 2 * Math.min(5, h)}q${Math.min(5, h)} 0 ${Math.min(5, h)} ${Math.min(5, h)}v${h - Math.min(5, h)}z" fill="${color}" opacity="${labelTop || i === peakI ? 1 : 0.72}"/>${labelTop && r.nombre ? `<text class="axis" x="${f.x(i)}" y="${y - 5}" text-anchor="middle" style="font-weight:800;fill:var(--ink)">${esc(tip(r.nombre))}</text>` : ''}`;
    }).join('')}
    ${labelTop ? '' : callout(f.x(peakI), f.y(peak), `${tip(peak)}${suffix}`)}
    ${rows.map((r, i) => `<rect class="hit" x="${f.x(i) - f.step / 2}" y="${M.top}" width="${f.step}" height="${base - M.top}" data-tip="${esc(`${r.nom || r.label} : ${tip(r.nombre)}${suffix}`)}"/>`).join('')}
  </svg></div>`;
}

/** parts : [{ label, value, href? }], regroupe au-delà de 4 catégories. */
export function donut(parts, { center = 'Total', colors = CATEGORIES } = {}) {
  const sorted = [...parts].sort((a, b) => b.value - a.value);
  const shown = sorted.slice(0, 4);
  const rest = sorted.slice(4).reduce((s, p) => s + p.value, 0);
  if (rest) shown.push({ label: 'Autres', value: rest });
  const total = shown.reduce((s, p) => s + p.value, 0);
  if (!total) return '<p class="muted small">Aucune donnée.</p>';
  const r = 45;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const arcs = shown.map((p, i) => {
    const len = (p.value / total) * c;
    const arc = `<circle cx="58" cy="58" r="${r}" stroke="${colors[i % colors.length]}" stroke-dasharray="${Math.max(len - 2, 1)} ${c}" stroke-dashoffset="${-offset}" data-tip="${esc(`${p.label} : ${fmtNum(p.value)}`)}"/>`;
    offset += len;
    return arc;
  }).join('');
  const pct = (v) => (v / total < 0.005 ? '< 1 %' : `${fmtNum(Math.round((v / total) * 100))} %`);
  return `<div class="donut-wrap"><div class="donut"><svg viewBox="0 0 116 116" role="img" aria-label="${esc(shown.map((p) => `${p.label} ${pct(p.value)}`).join(', '))}">${arcs}</svg><div><b>${fmtNum(total)}</b><small>${esc(center)}</small></div></div>
    <div class="donut-legend">${shown.map((p, i) => {
      const body = `<i style="background:${colors[i % colors.length]}"></i><span title="${esc(p.label)}">${esc(p.label)}</span><b>${pct(p.value)}</b>`;
      return p.href ? `<a class="lg" href="${p.href}">${body}</a>` : `<div>${body}</div>`;
    }).join('')}</div></div>`;
}

/** Jauge en demi-cercle. */
export function gauge(percent, color = 'var(--green)') {
  const r = 58;
  const len = Math.PI * r;
  const p = Math.max(0, Math.min(100, percent));
  return `<div class="gauge"><svg viewBox="0 0 138 76" role="img" aria-label="${fmtNum(p)} %">
    <path d="M11 70a${r} ${r} 0 0 1 116 0" fill="none" stroke="var(--grey-soft)" stroke-width="12" stroke-linecap="round"/>
    <path d="M11 70a${r} ${r} 0 0 1 116 0" fill="none" stroke="${color}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${(p / 100) * len} ${len}"/>
  </svg><strong>${fmtNum(p)} %</strong></div>`;
}

export function spark(serie, color) {
  if (!serie || serie.length < 2) return '';
  const [w, h] = [70, 22];
  const min = Math.min(...serie);
  const span = Math.max(...serie) - min || 1;
  const pts = serie.map((v, i) => [(i / (serie.length - 1)) * w, h - 2 - ((v - min) / span) * (h - 4)]);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join('')}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/** Classement avec barres. rows : [{ nom, nombre }]. */
export function rank(rows, { suffix = '' } = {}) {
  if (!rows.length) return '<p class="muted small">Aucune donnée.</p>';
  const max = Math.max(...rows.map((r) => r.nombre), 1);
  return `<div class="rank">${rows.map((r) => `<div class="rank-row"><div class="t"><span title="${esc(r.nom)}">${esc(r.nom)}</span><b>${fmtNum(r.nombre)}${suffix}</b></div><div class="meter"><i style="width:${(r.nombre / max) * 100}%"></i></div></div>`).join('')}</div>`;
}

export function meter(percent) {
  return `<div class="meter" role="img" aria-label="${fmtNum(percent)} %"><i style="width:${Math.max(0, Math.min(100, percent))}%"></i></div>`;
}
