// Point d'entrée : routage, navigation (Inventaire, Campagnes, Paramètres), état du serveur, technicien.
import { api, auteur } from './api.js';
import { esc, icon, initTips, showError, confirmDialog, modal, toast } from './ui.js';
import * as inv from './views/inv.js';
import * as campagnes from './views/campagnes.js';
import * as anomalies from './views/anomalies.js';
import * as fiche from './views/fiche.js';
import * as reglages from './views/reglages.js';
import { initRecherche } from './search.js';

/** Le travail du technicien, dans l'ordre où il le fait ; les paramètres sont en bas du menu. */
const NAV = [
  { route: 'inventaire', label: "Vue d'ensemble", short: 'Accueil', icon: 'home' },
  { route: 'liste', href: 'inventaire/liste', label: 'Inventorier', short: 'Inventaire', icon: 'scan' },
  { route: 'anomalies', label: 'À examiner', short: 'Examiner', icon: 'alertCircle', badge: true },
  { route: 'campagnes', label: 'Campagnes', icon: 'calendar' },
];
const TOOLS = [{ route: 'parametres', label: 'Paramètres', short: 'Réglages', icon: 'reglages' }];

const ROUTES = [
  { re: /^\/?$/, redirect: '/inventaire' },
  { re: /^\/inventaire$/, view: inv, nav: 'inventaire', params: () => ({ page: 'accueil' }) },
  { re: /^\/inventaire\/liste$/, view: inv, nav: 'liste', params: () => ({ page: 'liste' }) },
  { re: /^\/inventaire\/fiche\/(\d+)$/, view: inv, nav: 'liste', params: (m) => ({ page: 'fiche', id: Number(m[1]) }) },
  { re: /^\/campagnes$/, view: campagnes, nav: 'campagnes', params: () => ({ page: 'liste' }) },
  { re: /^\/campagnes\/nouvelle$/, view: campagnes, nav: 'campagnes', params: () => ({ page: 'nouvelle' }) },
  { re: /^\/campagnes\/(\d+)$/, view: campagnes, nav: 'campagnes', params: (m) => ({ page: 'bilan', id: Number(m[1]) }) },
  { re: /^\/anomalies$/, view: anomalies, nav: 'anomalies' },
  { re: /^\/machine\/(\d+)$/, view: fiche, nav: 'liste', params: (m) => ({ id: Number(m[1]) }) },
  { re: /^\/parametres$/, view: reglages, nav: 'parametres' },
  // Anciennes adresses (favoris, liens enregistrés) : redirigées vers leur nouvelle place.
  { re: /^\/reglages$/, redirect: '/parametres' },
  { re: /^\/qualite(\/.*)?$/, redirect: '/anomalies' },
  { re: /^\/inventaire\/(campagnes|rapport)$/, redirect: '/campagnes' },
  { re: /^\/(accueil|parc|pannes|maintenance|journal|echanges(\/.*)?|inventaire\/.*)$/, redirect: '/inventaire' },
];

const state = { meta: null, cleanup: null, guard: null, token: 0 };

/** Mode de fonctionnement : « local » (ce poste) ou « reseau » (compte connecté, serveur partagé). */
export const session = { mode: 'local', utilisateur: null };
export const modeReseau = () => session.mode === 'reseau';

export const getMeta = () => state.meta;
export async function reloadMeta() {
  state.meta = await api.get("/meta");
  window.__nexitMeta = state.meta;
  return state.meta;
}

export function navigate(path) {
  if (location.hash === `#${path}`) render();
  else location.hash = path;
}

/** Une vue peut empêcher de quitter la page (saisie ou import non confirmé). */
export function setLeaveGuard(fn) { state.guard = fn; }

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, query = ''] = raw.split('?');
  return { path, query: Object.fromEntries(new URLSearchParams(query)) };
}

/** Met à jour l'adresse d'une page sans la recharger (filtres). */
export function replaceHash(path) {
  history.replaceState(null, '', `#${path}`);
  lastHash = `#${path}`;
}

// ------------------------------------------------------------------ Technicien
export function paintProfile() {
  const name = auteur();
  const b = document.getElementById('profile');
  document.getElementById('who-label').textContent = name || 'Votre nom';
  b.setAttribute('aria-label', name ? `Technicien : ${name}. Changer de nom` : 'Indiquer votre nom de technicien');
}

/** Demande le nom du technicien ; `after` est appelé une fois le nom enregistré. */
export function askName(after) {
  const dlg = modal({
    title: 'Qui réalise l\'inventaire ?',
    body: `<p class="muted small" style="margin-bottom:10px">Ce nom est enregistré avec chaque contrôle et chaque décision.</p><form id="who-form"><label class="field">Votre nom<input id="who-name" maxlength="80" value="${esc(auteur())}" autocomplete="name"></label></form>`,
    footer: '<button class="btn" data-close>Annuler</button><button class="btn primary" id="who-ok">Enregistrer</button>',
  });
  const save = () => {
    const v = dlg.el.querySelector('#who-name').value.trim();
    if (!v) { dlg.el.querySelector('#who-name').focus(); return; }
    try { localStorage.setItem('auteur', v); } catch { /* stockage indisponible */ }
    paintProfile();
    dlg.close();
    toast(`Contrôles enregistrés au nom de ${v}.`);
    after?.(v);
  };
  dlg.el.querySelector('#who-ok').addEventListener('click', save);
  dlg.el.querySelector('#who-form').addEventListener('submit', (ev) => { ev.preventDefault(); save(); });
}

/** Exécute `fn` après s'être assuré qu'un nom de technicien est connu. */
export function withName(fn) {
  if (auteur()) fn();
  else askName(() => fn());
}

// ------------------------------------------------------------------ Santé de NexIT (pastille près du nom)
const dayLabel = (iso) => {
  if (!iso) return 'aucune';
  const days = Math.round((new Date(new Date().toDateString()) - new Date(`${iso}T00:00:00`)) / 86400000);
  return days <= 0 ? "aujourd'hui" : days === 1 ? 'hier' : `il y a ${days} jours`;
};

async function paintHealth() {
  const dot = document.getElementById('health');
  let h = null;
  try { h = await (await fetch('/api/sante', { cache: 'no-store' })).json(); } catch { /* serveur injoignable */ }
  const sav = h?.sauvegarde;
  const savLate = sav && (!sav.derniere || dayLabel(sav.derniere) !== "aujourd'hui");
  const level = !h || !h.ok ? 'ko' : (savLate || h.tache_en_echec) ? 'warn' : 'ok';
  const fmt = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : null);
  const titre = level === 'ok' ? 'NexIT fonctionne normalement' : !h ? 'Serveur injoignable' : !h.ok ? 'Base à vérifier' : savLate ? 'Sauvegarde en retard' : 'Tâche en échec';
  dot.className = `health-dot ${level}`;
  document.getElementById('profile').dataset.tip = [titre, h ? `Base : ${h.base.ok ? `répond en ${h.base.ms.toFixed(1)} ms` : h.base.erreur}` : '', sav ? `Dernière sauvegarde : ${fmt(sav.fait_le) || dayLabel(sav.derniere)}` : ''].filter(Boolean).join('\n');
}

// ------------------------------------------------------------------ Affichage des pages
async function showView(route, path, query) {
  const main = document.getElementById('main');
  const token = ++state.token;
  if (state.cleanup) { try { state.cleanup(); } catch { /* sans effet */ } state.cleanup = null; }
  document.querySelectorAll('[data-route]').forEach((a) => {
    const on = a.dataset.route === route.nav;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const host = document.createElement('div');
  host.className = 'nx-page';
  const params = route.params ? route.params(path.match(route.re)) : {};
  const slow = setTimeout(() => {
    if (token !== state.token) return;
    if (!host.childElementCount) host.innerHTML = '<div class="skeleton"><i></i><i></i><i></i></div>';
    main.replaceChildren(host);
  }, 150);
  try {
    const cleanup = await route.view.render({ el: host, params, query, meta: state.meta, navigate, reloadMeta });
    if (token !== state.token) { if (typeof cleanup === 'function') cleanup(); return; }
    if (typeof cleanup === 'function') state.cleanup = cleanup;
    main.replaceChildren(host);
    const h1 = host.querySelector('h1');
    const page = (h1?.querySelector('.t') || h1)?.textContent.trim();
    document.title = page ? `${page} · NexIT` : 'NexIT';
    if (state.lastPath !== path) window.scrollTo(0, 0);
    state.lastPath = path;
  } catch (err) {
    if (token !== state.token) return;
    host.innerHTML = `<div class="nx-note k-bad"><div><b class="t">Cette page n'a pas pu s'afficher.</b> ${esc(err.message)}<div style="margin-top:10px"><button class="btn" id="retry">Réessayer</button></div></div></div>`;
    host.querySelector('#retry').addEventListener('click', render);
    main.replaceChildren(host);
  } finally {
    clearTimeout(slow);
  }
}

let lastHash = location.hash;

async function render() {
  if (state.guard && !state.guard()) {
    history.replaceState(null, '', lastHash || '#/');
    return;
  }
  state.guard = null;
  lastHash = location.hash;
  if (!state.meta) await reloadMeta();
  const { path, query } = parseHash();
  const route = ROUTES.find((r) => r.re.test(path));
  if (!route) { location.replace('#/inventaire'); return; }
  if (route.redirect) { location.replace(`#${route.redirect}`); return; }
  await showView(route, path, query);
  document.dispatchEvent(new Event('nx-route'));
  paintHealth();
  paintBadge();
}

/** Nombre d'anomalies sans décision de la campagne ouverte, à côté de « À examiner ». */
async function paintBadge() {
  const b = document.querySelector('[data-route="anomalies"] .nx-badge');
  if (!b) return;
  try {
    const r = await api.get('/inventaire/campagnes');
    const open = r.items.find((c) => c.statut === 'en_cours' || c.statut === 'en_pause');
    if (!open) { b.hidden = true; return; }
    const det = api.cached(`/inventaire/campagnes/${open.id}`) || await api.get(`/inventaire/campagnes/${open.id}`);
    const q = det.qualite || {};
    const n = (q.exacts || 0) + (q.potentiels || 0) + (q.conflits || 0) + (det.ecarts_a_traiter || 0);
    b.textContent = n > 999 ? '999+' : String(n);
    b.hidden = !n;
    b.dataset.tip = `${n} point${n > 1 ? 's' : ''} à décider`;
  } catch { b.hidden = true; }
}

function initShell() {
  const link = (n) => `<a href="#/${n.href || n.route}" data-route="${n.route}" aria-label="${esc(n.label)}" ${n.tip ? `data-tip="${esc(n.tip)}"` : ''}><span class="nx-ic">${icon(n.icon)}</span><span class="nx-lbl"><span class="full">${esc(n.label)}</span><span class="short">${esc(n.short || n.label)}</span></span>${n.badge ? '<span class="nx-badge" hidden></span>' : ''}</a>`;
  document.getElementById('nav').innerHTML = NAV.map(link).join('');
  document.getElementById('tools').innerHTML = TOOLS.map((n) => link({ ...n, tip: n.label })).join('');
  document.getElementById('who-ic').innerHTML = icon('user');
  paintProfile();
  // En réseau, le nom est celui du compte connecté : il ne se change pas ici.
  document.getElementById('profile').addEventListener('click', () => (modeReseau() ? toast(`Connecté en tant que ${session.utilisateur}.`) : askName()));
  document.addEventListener('data-changed', () => setTimeout(paintBadge, 50));
  initNavPin();
}

/**
 * Navigation : un seul bouton en haut à gauche, le logo NexIT suivi du nom de la page. Un clic (ou le
 * survol) déroule le menu : pages, paramètres, technicien, quitter. Il se referme en cliquant à côté,
 * avec Échap, en choisissant une page ou quand la souris s'en éloigne.
 */
function initNavPin() {
  const root = document.documentElement;
  const menu = document.getElementById('top');
  const handle = document.getElementById('nav-handle');
  root.classList.add('nav-auto');
  menu.setAttribute('aria-label', 'Menu');
  handle.setAttribute('aria-haspopup', 'true');
  handle.setAttribute('aria-expanded', 'false');
  let tClose = null;
  let ouvertLe = 0;
  const setOpen = (on) => {
    clearTimeout(tClose);
    if (on && !root.classList.contains('nav-open')) ouvertLe = Date.now();
    root.classList.toggle('nav-open', on);
    handle.setAttribute('aria-expanded', String(on));
  };
  const closeSoon = () => { clearTimeout(tClose); tClose = setTimeout(() => setOpen(false), 280); };
  const paintHandle = () => {
    const active = NAV.find((n) => document.querySelector(`#nav [data-route="${n.route}"].active`)) || TOOLS.find((n) => document.querySelector(`#tools [data-route="${n.route}"].active`));
    handle.innerHTML = `<img src="logo.svg" alt="" width="26" height="26"><b>Nex<em>IT</em></b>${active ? `<span class="hd-page">${esc(active.label)}</span>` : ''}${icon('down')}`;
    handle.setAttribute('aria-label', `Menu${active ? `, page actuelle : ${active.label}` : ''}`);
    placerLoupe();
  };
  // La loupe de recherche suit le bouton de menu, dont la largeur dépend du nom de la page.
  const placerLoupe = () => root.style.setProperty('--nx-handle-r', `${Math.round(handle.getBoundingClientRect().right) + 8}px`);
  window.addEventListener('resize', placerLoupe);
  // Un clic juste après l'ouverture au survol confirme l'ouverture au lieu de la refermer.
  handle.addEventListener('click', () => setOpen(!root.classList.contains('nav-open') || Date.now() - ouvertLe < 600));
  handle.addEventListener('mouseenter', () => { clearTimeout(tClose); setOpen(true); });
  handle.addEventListener('mouseleave', closeSoon);
  menu.addEventListener('mouseenter', () => clearTimeout(tClose));
  menu.addEventListener('mouseleave', closeSoon);
  menu.addEventListener('click', (ev) => { if (ev.target.closest('a[href], button')) setOpen(false); });
  document.addEventListener('mousedown', (ev) => { if (root.classList.contains('nav-open') && !menu.contains(ev.target) && !handle.contains(ev.target)) setOpen(false); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && root.classList.contains('nav-open')) { setOpen(false); handle.focus(); } });
  document.addEventListener('nx-route', paintHandle);
  paintHandle();
}

window.addEventListener('hashchange', render);
window.addEventListener('beforeunload', (ev) => { if (state.guard && !state.guard(true)) ev.preventDefault(); });
window.addEventListener('unhandledrejection', (ev) => {
  if (ev.reason?.name === 'AbortError') return;
  showError(ev.reason);
});
const healthTimer = setInterval(paintHealth, 60000);

/** Quitter NexIT : arrête le serveur local proprement (les données sont déjà enregistrées). */
const quitBtn = document.getElementById('quit');
document.getElementById('quit-ic').innerHTML = icon('power');
quitBtn.addEventListener('click', async () => {
  if (modeReseau()) { seDeconnecter(); return; }
  const ok = await confirmDialog({ title: 'Quitter NexIT ?', message: "Vos données sont enregistrées. Pour revenir, double-cliquez sur l'icône NexIT du Bureau.", confirmLabel: 'Quitter NexIT' });
  if (!ok) return;
  try {
    const res = await fetch('/api/arreter', { method: 'POST', headers: { 'X-NexIT': 'arreter' } });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || 'Arrêt impossible.');
  } catch (err) {
    showError(err);
    return;
  }
  clearInterval(healthTimer);
  document.body.insertAdjacentHTML('beforeend', '<div class="stopped"><img src="logo.svg" alt=""><h1>NexIT est fermé</h1><p>Vous pouvez fermer cette fenêtre.</p></div>');
  setTimeout(() => window.close(), 600);
});
/** Édition réseau : fin de session, retour à la page de connexion. */
async function seDeconnecter() {
  const ok = await confirmDialog({ title: 'Se déconnecter ?', message: 'Vos contrôles sont enregistrés.', confirmLabel: 'Se déconnecter' });
  if (!ok) return;
  try { await fetch('/api/deconnexion', { method: 'POST' }); } catch { /* sans effet */ }
  try { localStorage.removeItem('auteur'); } catch { /* facultatif */ }
  location.href = '/connexion.html';
}

try { Object.assign(session, await (await fetch('/api/session', { cache: 'no-store' })).json()); } catch { /* mode local par défaut */ }
if (modeReseau()) {
  try { localStorage.setItem('auteur', session.utilisateur || ''); } catch { /* facultatif */ }
  quitBtn.setAttribute('aria-label', 'Se déconnecter');
  quitBtn.dataset.tip = `Se déconnecter (${session.utilisateur})`;
  quitBtn.querySelector('.nx-lbl').textContent = 'Se déconnecter';
  document.getElementById('quit-ic').innerHTML = icon('logout') || icon('power');
}
initShell();
initRecherche();
initTips();
render();
