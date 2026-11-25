// Composants d'interface partagés : formats, marqueurs d'état, icônes, notifications, modales, menus, infobulles.

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ICONS = {
  devices: '<path d="M13 15H4.5A1.5 1.5 0 0 1 3 13.5v-8A1.5 1.5 0 0 1 4.5 4h11A1.5 1.5 0 0 1 17 5.5V8"/><path d="M7 19h6M10 15v4"/><rect x="15" y="10" width="6" height="10" rx="1.5"/><path d="M18 17.5h.01"/>',
  monitorCheck: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/><path d="m9 10 2 2 4-4"/>',
  alertCircle: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16.5v.01"/>',
  archive: '<rect x="3" y="4" width="18" height="4.5" rx="1"/><path d="M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5M10 12.5h4"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  home: '<rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/>',
  parc: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  panne: '<path d="M12 3.5 2.8 19.5a1 1 0 0 0 .9 1.5h16.6a1 1 0 0 0 .9-1.5L12 3.5Z"/><path d="M12 10v4.500M12 17.5v.01"/>',
  maintenance: '<path d="M14.5 6.500a4 4 0 0 0-5.3 5.300L3.5 17.500a2 2 0 0 0 3 3l5.7-5.700a4 4 0 0 0 5.3-5.300l-2.7 2.7-2.8-.7-.7-2.8 3.2-2.200Z"/>',
  qualite: '<path d="M12 3 4 6v6c0 4.5 3.3 7.8 8 9 4.7-1.2 8-4.5 8-9V6l-8-3Z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  echanges: '<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>',
  journal: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h7M9 16h7"/>',
  reglages: '<path d="M10.3 3.6a1.7 1.7 0 0 1 3.4 0l.2 1a1.7 1.7 0 0 0 2.4 1.1l.9-.5a1.7 1.7 0 0 1 2.4 2.4l-.5.9a1.7 1.7 0 0 0 1 2.4l1 .2a1.7 1.7 0 0 1 0 3.4l-1 .2a1.7 1.7 0 0 0-1 2.4l.5.9a1.7 1.7 0 0 1-2.4 2.4l-.9-.5a1.7 1.7 0 0 0-2.4 1l-.2 1a1.7 1.7 0 0 1-3.4 0l-.2-1a1.7 1.7 0 0 0-2.4-1l-.9.5a1.7 1.7 0 0 1-2.4-2.4l.5-.9a1.7 1.7 0 0 0-1-2.4l-1-.2a1.7 1.7 0 0 1 0-3.4l1-.2a1.7 1.7 0 0 0 1-2.4l-.5-.9a1.7 1.7 0 0 1 2.4-2.4l.9.5a1.7 1.7 0 0 0 2.4-1.1Z"/><circle cx="12" cy="12" r="3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.3-4.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  check: '<path d="m5 12.5 4.5 4.500L19 7.5"/>',
  bell: '<path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-5 4.5-7 8-7s7 2 8 7"/>',
  pin: '<path d="M12 21s7-6.3 7-12a7 7 0 0 0-14 0c0 5.7 7 12 7 12Z"/><circle cx="12" cy="9" r="2.5"/>',
  box: '<path d="M3.5 8 12 3.5 20.5 8v8L12 20.5 3.5 16Z"/><path d="M3.5 8 12 12.5 20.5 8M12 12.500v8"/>',
  trend: '<path d="m3 17 6-6 4 4 8-8M15 7h6v6"/>',
  bars: '<path d="M5 20v-7M12 20V5M19 20v-10"/>',
  calendar: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8Z"/><circle cx="7.5" cy="8" r="1.3"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  hash: '<path d="M5 9h15M4 15h15M10 3 8 21M16 3l-2 18"/>',
  power: '<path d="M12 3v8"/><path d="M6.6 6.5a8 8 0 1 0 10.8 0"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h11"/>',
  laptop: '<rect x="4.5" y="5" width="15" height="10" rx="1.5"/><path d="M2.5 19h19l-2-4h-15z"/>',
  printer: '<path d="M7 9V3.5h10V9"/><rect x="3.5" y="9" width="17" height="7.5" rx="2"/><path d="M7 14h10v6.5H7z"/>',
  network: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="2.5" y="16" width="6" height="5" rx="1"/><rect x="15.5" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M5.5 16v-4h13v4"/>',
  server: '<rect x="4" y="3.5" width="16" height="7" rx="1.5"/><rect x="4" y="13.5" width="16" height="7" rx="1.5"/><path d="M7.5 7h.01M7.5 17h.01M11 7h5M11 17h5"/>',
  scan: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><path d="M8 8v8M11 8v8M14 8v8M17 8v8"/>',
  play: '<path d="M8 5.5v13l10.5-6.5Z"/>',
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  print: '<path d="M7 9V4h10v5"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6H7z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  flag: '<path d="M5.5 21V4M5.5 4.5h11l-2 4 2 4h-11"/>',
  pushpin: '<path d="M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5Z"/><path d="M12 14v6"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9.5 4v16"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  chevronsUp: '<path d="m7 12.5 5-5 5 5M7 18.5l5-5 5 5"/>',
  chevronsDown: '<path d="m7 5.5 5 5 5-5M7 11.5l5 5 5-5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  barcode: '<path d="M4 6v12M7.5 6v12M11 6v12M13.5 6v12M17 6v12M20 6v12"/>',
  checkCircle: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.6-4.9"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>',
  shuffle: '<path d="M4 7h3.5c4 0 5 10 9 10H20M4 17h3.5c1.5 0 2.5-1.4 3.3-3.2M14 9.2C14.8 7.6 15.6 7 16.5 7H20M17.5 4.5 20 7l-2.5 2.5M17.5 14.5 20 17l-2.5 2.5"/>',
  fileAlert: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M12 10.5v4M12 17.5v.01"/>',
  desktop: '<rect x="2.5" y="4" width="15" height="10.5" rx="1.5"/><path d="M7 19h6M10 14.5V19"/><rect x="19" y="6" width="3" height="13" rx=".8"/><path d="M20.5 9h.01"/>',
  tablet: '<rect x="5" y="2.5" width="14" height="19" rx="2.2"/><path d="M11 18.5h2"/>',
  scanner: '<path d="M3.5 13.5h17a1 1 0 0 1 1 1v3.5a1.5 1.5 0 0 1-1.5 1.5H4a1.5 1.5 0 0 1-1.5-1.5v-3.5a1 1 0 0 1 1-1Z"/><path d="M4.5 13.5 17 5l1.5 2.2-9.5 6.3M6 16.5h4M16.5 16.5h.01"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M8.5 20h7M12 16v4"/>',
  phone: '<path d="M7.5 3.5h3l1.5 4-2 1.5a10 10 0 0 0 5 5l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 5.5 5.5a2 2 0 0 1 2-2Z"/>',
  router: '<rect x="3" y="13" width="18" height="7" rx="1.5"/><path d="M7 16.5h.01M10.5 16.5h.01M15 13V9M9.5 6.5a7 7 0 0 1 11 0M12 9a3.5 3.5 0 0 1 6 0"/>',
  building: '<path d="M4 21V5.5A1.5 1.5 0 0 1 5.5 4h7A1.5 1.5 0 0 1 14 5.5V21M14 10h4.5a1.5 1.5 0 0 1 1.5 1.5V21M3 21h18M7.5 8h3M7.5 12h3M7.5 16h3"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6"/><path d="M3.5 4.5V8H7M12 8v4.2l2.8 1.8"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
};

export const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;

export function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return d ? `${d}/${m}/${y}` : iso;
}
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');
export const fmtNum = (n, opts) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('fr-FR', opts));
export const plural = (n, one, many) => `${fmtNum(n)} ${n > 1 ? many : one}`;
export const daysAgo = (iso) => Math.max(0, Math.round((Date.now() - new Date(`${iso}T12:00:00`).getTime()) / 86400000));

export const led = (situation) => `<i class="led s-${situation || 'inconnu'}"></i>`;

export function situ(meta, situation) {
  const s = meta.situations.find((x) => x.key === situation);
  return `<span class="situ s-${situation || 'inconnu'}">${led(situation)}${esc(s ? s.label : 'Non renseigné')}</span>`;
}

export function verifTag(meta, key) {
  const s = meta.statuts_verification.find((x) => x.key === key);
  const cls = { a_corriger: 'warn', valide: 'ok', pret_export: 'ok' }[key] || '';
  return `<span class="tag ${cls}">${esc(s ? s.label : key)}</span>`;
}

export function warrantyTag(s) {
  if (!s) return '';
  return `<span class="tag ${s === 'Expirée' ? 'alert' : s === 'Expire bientôt' ? 'warn' : ''}">${esc(s)}</span>`;
}

/** Étiquettes de contrôle d'une fiche. Rien n'est affiché si elle est saine. */
export function controlTags(e) {
  const out = [];
  if (e.doublons?.exacts) out.push('<span class="tag alert" data-tip="Un identifiant identique figure sur une autre fiche">Doublon</span>');
  if (e.doublons?.conflits) out.push('<span class="tag warn" data-tip="Identifiant partagé avec un équipement différent">Conflit</span>');
  if (e.incomplet) out.push('<span class="tag" data-tip="Champs obligatoires manquants">À compléter</span>');
  else if (e.nb_erreurs) out.push(`<span class="tag alert">${e.nb_erreurs} à corriger</span>`);
  return out.length ? `<div class="tags">${out.join('')}</div>` : '';
}

/** « Marque Modèle » sans répéter la marque quand le modèle la contient déjà (« Microsoft MICROSOFT SURFACE »). */
export const materiel = (marque, modele) => {
  if (!marque) return modele || '';
  if (!modele) return marque;
  return modele.toLowerCase().startsWith(marque.toLowerCase()) ? modele : `${marque} ${modele}`;
};

/** Icône d'une famille d'équipements (réglable dans Réglages). */
/**
 * Onglets d'une section (Parc : Équipements, Pannes, Maintenance). Même composant que les onglets de
 * Qualité, d'Import/Export et de l'Inventaire physique. `count` : clé d'un compteur global (/compteurs).
 */
export const PARC_TABS = [
  { key: 'parc', label: 'Équipements', href: '/parc' },
  { key: 'pannes', label: 'Pannes', href: '/pannes', count: 'pannes' },
  { key: 'maintenance', label: 'Maintenance', href: '/maintenance' },
];
export const sectionTabs = (tabs, active, label = 'Sections') => `<nav class="tabs mb" aria-label="${esc(label)}">${tabs.map((t) => `<a href="#${t.href}" class="${t.key === active ? 'on' : ''}" ${t.key === active ? 'aria-current="page"' : ''}>${esc(t.label)}${t.count ? ` <span class="tab-n" data-count="${t.count}"></span>` : ''}</a>`).join('')}</nav>`;

/** Icône propre au type d'équipement (mots du libellé), sinon celle de sa famille. */
const TYPE_ICONS = [
  [/tablette|ipad/, 'tablet'], [/portable|laptop|notebook/, 'laptop'], [/serveur|nas|baie/, 'server'],
  [/scanner|numéris/, 'scanner'], [/imprimante|multifonction|traceur|copieur/, 'printer'], [/écran|ecran|moniteur/, 'monitor'],
  [/téléphone|telephone|smartphone|mobile/, 'phone'], [/switch|routeur|borne|wifi|pare-feu|firewall|réseau|reseau/, 'router'],
  [/bureau|tout-en-un|all-in-one|unité centrale|unite centrale|station|poste/, 'desktop'], [/^autre/, 'box'],
];
export function typeIcon(meta, type, famille) {
  const t = String(type || '').toLowerCase();
  const hit = TYPE_ICONS.find(([re]) => re.test(t));
  return hit ? icon(hit[1]) : familyIcon(meta, famille);
}

export const familyIcon = (meta, cle) => icon(meta?.familles?.find((f) => f.cle === cle)?.icone || 'box');

/** Famille d'un type d'équipement, d'après les réglages. */
export const familleOf = (meta, type) => meta?.types?.find((t) => t.type === type)?.famille || null;

/**
 * Notification. `action` : { label, run } ajoute un bouton (« Annuler ») ; la notification reste alors
 * plus longtemps et disparaît dès que l'action est utilisée.
 */
export function toast(message, type = 'ok', details = [], action = null) {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'err' ? 'alert' : 'status');
  el.innerHTML = `<span class="toast-t">${esc(message)}${details.length ? `<ul>${details.slice(0, 5).map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}</span>${action ? `<button type="button" class="toast-act">${esc(action.label)}</button>` : ''}`;
  document.getElementById('toasts').appendChild(el);
  const timer = setTimeout(() => el.remove(), type === 'err' ? 9000 : action ? 9000 : 4000);
  el.querySelector('.toast-act')?.addEventListener('click', () => { clearTimeout(timer); el.remove(); action.run(); });
  return el;
}

export function showError(err, fallback = 'L\'opération n\'a pas abouti.') {
  toast(err?.message || fallback, 'err', (err?.errors || []).map((e) => e.message));
}

const overlayRoot = () => document.getElementById('overlay-root');

/** Enferme la tabulation dans un conteneur et gère Échap. */
function trapKeys(container, onEscape) {
  const onKey = (ev) => {
    if (ev.key === 'Escape') { ev.stopPropagation(); onEscape(); return; }
    if (ev.key !== 'Tab') return;
    const items = [...container.querySelectorAll('a[href], button, input, select, textarea')].filter((x) => !x.disabled && x.offsetParent !== null);
    if (!items.length) return;
    const [first, last] = [items[0], items[items.length - 1]];
    if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
  };
  container.addEventListener('keydown', onKey);
}

export function modal({ title, body = '', footer = '', onClose }) {
  const prev = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-close aria-label="Fermer">${icon('x')}</button></div>
    <div class="modal-body">${body}</div>
    ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
  </div>`;
  overlayRoot().appendChild(wrap);
  const close = () => { wrap.remove(); prev?.focus?.(); onClose?.(); };
  trapKeys(wrap, close);
  wrap.addEventListener('mousedown', (ev) => { if (ev.target === wrap) close(); });
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  (wrap.querySelector('.modal-body input, .modal-body select, .modal-body textarea') || wrap.querySelector('.modal-foot .primary') || wrap.querySelector('[data-close]')).focus();
  return { el: wrap, close };
}

/** Demande de confirmation. Résout à false, true ou { value } si un champ est demandé. */
export function confirmDialog({ title, message, confirmLabel, danger = false, input = null }) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({
      title,
      body: `<div>${message}</div>${input ? `<label class="field mt">${esc(input.label)}<textarea id="confirm-input" maxlength="500" placeholder="${esc(input.placeholder || '')}"></textarea></label>` : ''}`,
      footer: `<button class="btn" data-close>Annuler</button><button class="btn ${danger ? 'danger solid' : 'primary'}" id="confirm-ok">${esc(confirmLabel)}</button>`,
      onClose: () => { if (!done) resolve(false); },
    });
    m.el.querySelector('#confirm-ok').addEventListener('click', () => {
      done = true;
      const value = input ? m.el.querySelector('#confirm-input').value.trim() : true;
      m.close();
      resolve(input ? { value } : true);
    });
  });
}

/** Modale de formulaire : gère l'envoi, les erreurs par champ et leur effacement à la saisie. */
export function formModal({ title, fields, submitLabel, onSubmit }) {
  const dlg = modal({
    title,
    body: `<form class="form-grid" novalidate>${fields}<button type="submit" hidden></button></form>`,
    footer: `<button class="btn" data-close>Annuler</button><button class="btn primary" data-submit>${esc(submitLabel)}</button>`,
  });
  const form = dlg.el.querySelector('form');
  const btn = dlg.el.querySelector('[data-submit]');
  form.addEventListener('input', (ev) => clearFieldError(ev.target));
  const submit = async () => {
    const data = Object.fromEntries([...form.querySelectorAll('[name]')].map((i) => [i.name, i.type === 'checkbox' ? i.checked : i.value.trim() || null]));
    btn.disabled = true;
    try {
      await onSubmit(data);
      dlg.close();
    } catch (err) {
      btn.disabled = false;
      if (!showFieldErrors(form, err)) showError(err);
    }
  };
  btn.addEventListener('click', submit);
  form.addEventListener('submit', (ev) => { ev.preventDefault(); submit(); });
  return dlg;
}

export function clearFieldError(input) {
  const l = input.closest('[data-field]');
  if (l?.classList.contains('invalid')) { l.classList.remove('invalid'); l.querySelector('.err').textContent = ''; }
}

/** Affiche les erreurs renvoyées par le serveur sur leurs champs. Retourne true si au moins une a été placée. */
export function showFieldErrors(form, err) {
  let placed = false;
  for (const fe of err.errors || []) {
    const l = form.querySelector(`[data-field="${fe.field}"]`);
    if (l) { l.classList.add('invalid'); l.querySelector('.err').textContent = fe.message; placed = true; }
  }
  if (placed) form.querySelector('.invalid input, .invalid select, .invalid textarea')?.focus();
  return placed;
}

export const fieldHtml = ({ name, label, required, hint, wide, control }) => `<label class="field ${wide ? 'wide' : ''}" data-field="${name}"><span>${esc(label)}${required ? ' <span class="req">*</span>' : ''}</span>${control}${hint ? `<span class="hint">${esc(hint)}</span>` : ''}<span class="err" aria-live="polite"></span></label>`;

export const selectHtml = (name, values, selected = '', placeholder = 'Choisir') => `<select name="${name}">${placeholder ? `<option value="">${esc(placeholder)}</option>` : ''}${values.map((v) => {
  const [value, label] = Array.isArray(v) ? v : [v, v];
  return `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`;
}).join('')}</select>`;

/** Menu déroulant ancré à un bouton. items : [{ label, icon, action, led }]. */
export function menu(anchor, items) {
  document.querySelector('.menu')?.remove();
  const el = document.createElement('div');
  el.className = 'menu';
  el.setAttribute('role', 'menu');
  el.innerHTML = items.map((it, i) => `<button role="menuitem" data-i="${i}">${it.led ? led(it.led) : it.icon ? icon(it.icon) : ''}${esc(it.label)}</button>`).join('');
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  el.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
  const below = r.bottom + 4 + el.offsetHeight < innerHeight;
  el.style.top = `${below ? r.bottom + 4 : Math.max(8, r.top - el.offsetHeight - 4)}px`;
  const close = () => {
    el.remove();
    document.removeEventListener('mousedown', outside);
  };
  const outside = (ev) => { if (!el.contains(ev.target)) close(); };
  setTimeout(() => document.addEventListener('mousedown', outside));
  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-i]');
    if (b) { close(); anchor.focus(); items[Number(b.dataset.i)].action(); }
  });
  el.addEventListener('keydown', (ev) => {
    const btns = [...el.querySelectorAll('button')];
    const i = btns.indexOf(document.activeElement);
    if (ev.key === 'Escape') { close(); anchor.focus(); ev.stopPropagation(); }
    if (ev.key === 'ArrowDown') { ev.preventDefault(); btns[(i + 1) % btns.length].focus(); }
    if (ev.key === 'ArrowUp') { ev.preventDefault(); btns[(i - 1 + btns.length) % btns.length].focus(); }
  });
  el.querySelector('button')?.focus();
}

/**
 * Infobulles : désactivées (choix de l'utilisateur, pas de bulles noires au survol). Les boutons à
 * icône seule gardent leur aria-label pour les lecteurs d'écran ; `data-tip` sert de libellé accessible.
 */
export function initTips() {
  const label = () => document.querySelectorAll('[data-tip]:not([aria-label])').forEach((x) => { if (!x.textContent.trim()) x.setAttribute('aria-label', x.dataset.tip); });
  label();
  const mo = new MutationObserver(label);
  mo.observe(document.body, { childList: true, subtree: true });
}

/** Ancienne infobulle au survol, conservée pour mémoire, non utilisée. */
export function initHoverTips() {
  const tip = document.getElementById('tip');
  const show = (target, x, y) => {
    tip.textContent = target.dataset.tip;
    tip.hidden = false;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    tip.style.left = `${Math.max(6, Math.min(x - w / 2, innerWidth - w - 6))}px`;
    tip.style.top = `${y - h - 12 > 4 ? y - h - 12 : y + 18}px`;
  };
  document.addEventListener('mouseover', (ev) => {
    const t = ev.target.closest?.('[data-tip]');
    if (t) show(t, ev.clientX, ev.clientY);
    else tip.hidden = true;
  });
  document.addEventListener('mousemove', (ev) => {
    if (tip.hidden) return;
    const t = ev.target.closest?.('[data-tip]');
    if (t) show(t, ev.clientX, ev.clientY);
  });
  document.addEventListener('scroll', () => { tip.hidden = true; }, { passive: true, capture: true });
}

export const emptyState = (title, text, action = '') => `<div class="empty"><h2>${esc(title)}</h2><p>${text}</p>${action ? `<div class="actions">${action}</div>` : ''}</div>`;

export function debounce(fn, ms = 140) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

// ------------------------------------------------------------------ Zones lisibles
/**
 * Affichage lisible d'un lieu GLPI : « BAT ADMIN 1IER ETAGE/INFORMATIQUE » devient
 * « Bât. Admin 1er Etage › Informatique ». Affichage seulement : la valeur enregistrée (celle de
 * GLPI) n'est jamais modifiée, et elle reste visible au survol (voir zoneHtml).
 */
const ZONE_SIGLES = new Set(['RDC', 'ADM', 'DSI', 'RH', 'IT', 'GLPI', 'PC', 'SI', 'DG', 'DAF', 'QHSE', 'HSE', 'IP']);
const ZONE_PETITS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'et', 'à', 'au', 'aux', 'en', 'sur', 'pour', 'par', 'd', 'l']);
const ZONE_MOTS = { bat: 'Bât.', bats: 'Bât.', siege: 'Siège', '1ier': '1er', '1iere': '1re', '1ere': '1re', '2ieme': '2e', '2eme': '2e', '3ieme': '3e', '3eme': '3e', '4eme': '4e', securite: 'Sécurité',
  commodite: 'Commodité', comptabilite: 'Comptabilité', mecanique: 'Mécanique', electricite: 'Électricité', batiment: 'Bâtiment', entrepot: 'Entrepôt', reseau: 'Réseau',
  ecole: 'École', materiel: 'Matériel', controle: 'Contrôle', reception: 'Réception', etage: 'Étage', general: 'Général', generale: 'Générale' };
const sansAccent = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const majuscule = (w) => w.replace(/^([^\p{L}]*)(\p{L})/u, (m, a, b) => a + b.toUpperCase());
export function zoneLisible(v) {
  if (v === null || v === undefined || v === '') return v;
  const s = String(v).trim();
  return s.split(/\s*(?:\/|>|›)\s*/).filter(Boolean).map((seg) => seg.split(/\s+/).map((w, i) => {
    const bas = w.toLowerCase();
    const cle = sansAccent(bas).replace(/[^a-z0-9]/g, '');
    if (ZONE_MOTS[cle]) return ZONE_MOTS[cle];
    if (ZONE_SIGLES.has(w.replace(/[^A-Za-z]/g, '').toUpperCase()) && /^[^a-z]*$/.test(w)) return w.toUpperCase();
    if (/\d/.test(w)) return bas;
    if (i > 0 && ZONE_PETITS.has(cle)) return bas;
    return majuscule(bas);
  }).join(' ')).join(' › ');
}
/** Zone lisible, avec la valeur GLPI exacte au survol quand elle diffère. */
export function zoneHtml(v, vide = '') {
  if (!v) return vide;
  const l = zoneLisible(v);
  return l === v ? esc(l) : `<span title="${esc(v)}">${esc(l)}</span>`;
}
