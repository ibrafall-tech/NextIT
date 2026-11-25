// Espace « Inventaire » : vue d'ensemble de la campagne en cours, liste de travail par zone,
// fiche de vérification physique. Le technicien choisit une zone, contrôle un équipement, enregistre
// et revient à la liste, à l'endroit où il était. Chaque contrôle peut être annulé juste après.
// Peu de texte : le menu du haut dit où l'on est, les icônes et les couleurs d'état font le reste.
import { api, qs, auteur } from '../api.js';
import { esc, icon, fmtNum, fmtDate, fmtDateTime, toast, showError, modal, confirmDialog, debounce, materiel, familyIcon, typeIcon, zoneLisible, zoneHtml } from '../ui.js';
import { navigate, replaceHash, withName } from '../app.js';

// ------------------------------------------------------------------ Vocabulaire commun
export const ST = {
  a_inventorier: ['À contrôler', 'k-off'], conforme: ['Conforme', 'k-ok'], ecart: ['Avec différences', 'k-warn'],
  introuvable: ['Introuvable', 'k-bad'], non_accessible: ['Non accessible', 'k-off'], reporte: ['Reporté', 'k-off'],
};
export const ETATS = [['production', 'En production', 'k-ok'], ['panne', 'En panne', 'k-bad'], ['reparation', 'En réparation', 'k-warn'], ['stock', 'En stock', 'k-stock'], ['reforme', 'Réformé', 'k-off']];
export const ETAT_LABEL = Object.fromEntries(ETATS.map(([k, l]) => [k, l]));
export const st = (statut) => {
  const [l, k] = ST[statut] || [statut, 'k-off'];
  return statut === 'a_inventorier' ? `<span class="muted nowrap">${esc(l)}</span>` : `<span class="nx-pill ${k}">${esc(l)}</span>`;
};
export const nameOf = (e) => e.nom_hote || e.num_inventaire || e.num_serie || `Fiche ${e.id}`;

/** Carte de type ou de zone : icône et nom en tête, chiffre au centre, reste à contrôler et barre en pied. */
function carteHtml(attr, label, n, todo, ic, cls = '') {
  const fait = n - todo;
  const p = n ? Math.round((fait / n) * 100) : 0;
  return `<button type="button" class="nx-tcard ${cls}" ${attr} title="${todo ? `${fmtNum(todo)} à contrôler sur ${fmtNum(n)}` : 'Tout est contrôlé'}">
    <span class="tc-head"><span class="tc-ic">${ic}</span><span class="tc-l">${esc(label).replace(/\//g, '/<wbr>')}</span></span>
    <span class="tc-n">${todo ? `${fmtNum(todo)}<small>à contrôler sur ${fmtNum(n)}</small>` : `${fmtNum(n)}<small>${icon('check')}tout est contrôlé</small>`}</span>
    <span class="tc-bar" role="img" aria-label="${p} % contrôlés, ${fmtNum(todo)} à contrôler"><i style="width:${p}%"></i></span></button>`;
}
const subOf = (e) => [materiel(e.marque, e.modele) || e.type_equipement, e.utilisateur].filter(Boolean).join(' · ');
const pct = (n) => `${fmtNum(n, { maximumFractionDigits: 1 })} %`;
const plur = (n, un, plusieurs) => (n > 1 ? plusieurs : un);
const VIDE = '__vide__';
const zoneKey = (s) => s.cle ?? VIDE;
const zoneNom = (s) => (s.cle === null ? 'Sans zone' : zoneLisible(s.libelle));
/** Clé d'une zone pour les cartes de zones d'Inventorier (« ~ » : sans zone). */
const zoneLieu = (s) => (s.cle === null || s.cle === undefined ? '~' : s.cle);
const ssGet = (k, d = null) => { try { return sessionStorage.getItem(k) ?? d; } catch { return d; } };
const ssSet = (k, v) => { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* facultatif */ } };
const LOT = 10;

/** Barre de progression : conformes, écarts, introuvables, puis non accessibles et reportés. */
export function progress(c, cls = '') {
  if (!c.total) return `<div class="nx-progress ${cls}"></div>`;
  const w = (n) => `${(n / c.total) * 100}%`;
  return `<div class="nx-progress ${cls}" role="img" aria-label="${esc(pct(c.progression))} contrôlés"><i style="width:${w(c.conforme)};background:var(--state-ok)"></i><i style="width:${w(c.ecart)};background:var(--state-warn)"></i><i style="width:${w(c.introuvable)};background:var(--state-bad)"></i><i style="width:${w((c.non_accessible || 0) + (c.reporte || 0))};background:var(--state-off)"></i></div>`;
}

/** Campagne ouverte (en cours ou en pause), sinon en préparation ; liste complète. */
export async function campagneOuverte() {
  const r = await api.get('/inventaire/campagnes');
  const open = r.items.find((c) => c.statut === 'en_cours' || c.statut === 'en_pause') || r.items.find((c) => c.statut === 'preparation') || null;
  return { open, items: r.items };
}

const CAMP_ST = { preparation: ['En préparation', 'k-off'], en_cours: ['En cours', 'k-ok'], en_pause: ['En pause', 'k-warn'], terminee: ['Terminée', 'k-off'] };
export const campPill = (s) => `<span class="nx-pill ${CAMP_ST[s]?.[1] || 'k-off'}">${esc(CAMP_ST[s]?.[0] || s)}</span>`;

/** En-tête de page : un titre, et les actions à droite. Le menu du haut dit déjà où l'on est. */
export const pageHead = ({ title, pill = '', side = '' }) => `<div class="nx-head"><div class="grow"><h1 class="nx-title"><span class="t">${esc(title)}</span>${pill ? ` ${pill}` : ''}</h1></div>${side}</div>`;

/** Annule un contrôle (erreur de bouton) ; `after` est appelé une fois l'annulation faite. */
export async function annulerControle(controleId, nom, after) {
  try {
    const r = await api.post(`/inventaire/controles/${controleId}/annuler`);
    toast(`${nom} : contrôle annulé.`);
    after?.(r);
  } catch (err) { showError(err); }
}

export async function render(ctx) {
  if (ctx.params.page === 'liste') return pageListe(ctx);
  if (ctx.params.page === 'fiche') return pageFiche(ctx);
  return pageAccueil(ctx);
}

/** Dernière adresse de la liste de travail (zone, filtre, tri), pour y revenir. */
const listeHref = () => ssGet('inv-liste', '/inventaire/liste');

// ------------------------------------------------------------------ Vue d'ensemble
async function pageAccueil({ el }) {
  const { open, items } = await campagneOuverte();
  if (!open) {
    const last = items.find((c) => c.statut === 'terminee');
    el.innerHTML = `<div class="nx-welcome">
      <img src="logo.svg" alt="" width="44" height="44">
      <h1 class="nx-title" style="margin-top:18px">Aucune campagne en cours</h1>
      <div class="nx-steps-intro">
        <div>${icon('layers')}<p><b>Préparer</b><span>Sites, liste GLPI, doublons.</span></p></div>
        <div>${icon('scan')}<p><b>Contrôler, zone par zone</b><span>Scanner, confirmer, noter ce qui diffère.</span></p></div>
        <div>${icon('download')}<p><b>Faire le bilan</b><span>Corrections pour GLPI, introuvables.</span></p></div>
      </div>
      <div class="nx-row wrap" style="margin-top:24px;gap:16px"><a class="btn primary lg" href="#/campagnes/nouvelle">${icon('plus')}Préparer une campagne</a>${items.length ? '<a class="lnk" href="#/campagnes">Campagnes précédentes</a>' : ''}</div>
      ${last ? `<p class="muted small" style="margin-top:28px">Dernière : « ${esc(last.nom)} », terminée le ${esc(fmtDate((last.terminee_le || '').slice(0, 10)))}. <a class="lnk" href="#/campagnes/${last.id}">Bilan</a></p>` : ''}</div>`;
    return;
  }
  const d = await api.get(`/inventaire/campagnes/${open.id}`);
  const k = d.compteurs;
  const q = d.qualite;
  const memo = (() => { try { return JSON.parse(ssGet('inv-zone', '{}')); } catch { return {}; } })();
  const zoneMemo = memo.lieu ? d.par_site.find((s) => zoneLieu(s) === memo.lieu && s.a_inventorier) : null;
  const zonesTodo = d.par_site.filter((s) => s.a_inventorier);
  const prochaine = zoneMemo || zonesTodo[0] || null;

  // Une seule action principale, qui dit où l'on va.
  const action = d.statut === 'en_pause' ? `<button class="btn primary lg" data-statut="reprendre">${icon('play')}Reprendre la campagne</button>`
    : d.statut === 'preparation' ? `<button class="btn primary lg" data-statut="demarrer">${icon('play')}Démarrer la campagne</button>`
      : prochaine ? `<a class="btn primary lg nx-go" id="reprendre" href="#/inventaire/liste${qs({ type: '*', lieu: zoneLieu(prochaine) })}">${icon('scan')}<span>${k.conforme + k.ecart + k.introuvable + k.non_accessible + k.reporte ? 'Continuer l’inventaire' : 'Démarrer l’inventaire'}<small>Zone ${esc(zoneNom(prochaine))} · ${fmtNum(prochaine.a_inventorier)} à contrôler</small></span></a>`
        : `<a class="btn primary lg" href="#/campagnes/${d.id}">${icon('bars')}Voir le bilan</a>`;

  // « À faire » : seulement ce qui attend une décision, une ligne cliquable par sujet.
  const faire = [
    [d.ecarts_a_traiter, 'Différences à valider', 'k-warn', 'shuffle', '#/inventaire/liste?statut=ecart&type=*'],
    [k.introuvable, 'Équipements introuvables', 'k-bad', 'search', '#/inventaire/liste?statut=introuvable&type=*'],
    [k.reporte + k.non_accessible, 'À revoir plus tard', 'k-off', 'clock', '#/inventaire/liste?statut=reporte,non_accessible&type=*'],
    [q.exacts, 'Équipements en double', 'k-bad', 'copy', `#/anomalies${qs({ campagne: d.id, type: 'exact' })}`],
    [q.potentiels, 'Peut-être en double', 'k-warn', 'link', `#/anomalies${qs({ campagne: d.id, type: 'potentiel' })}`],
    [q.conflits, 'Numéros en conflit', 'k-warn', 'alertCircle', `#/anomalies${qs({ campagne: d.id, type: 'conflit' })}`],
    [q.incompletes, 'Fiches à compléter', 'k-off', 'fileAlert', `#/anomalies${qs({ campagne: d.id, type: 'incomplet' })}`],
    [q.incoherences, 'Informations à vérifier', 'k-off', 'flag', `#/anomalies${qs({ campagne: d.id, type: 'incoherent' })}`],
  ].filter(([n]) => n > 0);
  // Autant de lignes que la fenêtre en montre sans défilement.
  const fit = Math.max(3, Math.min(10, Math.floor((window.innerHeight - 520) / 60)));
  const row = (cls, ic, label, n, lien) => `<a class="nx-todo ${cls}" href="${esc(lien)}"><span class="td-ic">${icon(ic)}</span><span class="td-l">${esc(label)}</span><b class="td-n">${fmtNum(n)}</b>${icon('right')}</a>`;
  const zoneRow = (s) => `<a class="nx-todo" href="#/inventaire/liste${qs({ type: '*', lieu: zoneLieu(s) })}"><span class="td-l">${esc(zoneNom(s)).replace(/\//g, '/<wbr>')}</span><span class="td-bar">${progress(s)}</span><b class="td-n">${fmtNum(s.a_inventorier)}</b>${icon('right')}</a>`;

  // En-tête : ce qu'est cette page (une campagne), depuis quand, qui l'a lancée, sur quelles zones.
  const sitesP = d.perimetre?.sites || [];
  const sousTitre = [
    { en_cours: 'Campagne en cours', en_pause: 'Campagne en pause', preparation: 'Campagne en préparation' }[d.statut] || 'Campagne',
    d.date_debut ? `depuis le ${fmtDate(d.date_debut)}` : '',
    d.auteur || '',
    sitesP.length ? (sitesP.length > 2 ? `${fmtNum(sitesP.length)} zones` : sitesP.map(zoneLisible).join(', ')) : 'toutes les zones',
  ].filter(Boolean).join(' · ');
  const jour = d.jour || { controles: 0, par_technicien: {} };
  const moi = auteur();
  const miens = moi ? jour.par_technicien[moi] || 0 : 0;

  // Derniers contrôles : qui, quoi, quand ; le dernier de chaque équipement peut être annulé.
  const heure = (iso) => {
    const t = new Date(iso);
    const memeJour = t.toDateString() === new Date().toDateString();
    return memeJour ? t.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : fmtDate(iso.slice(0, 10));
  };
  const recent = (e) => `<li class="nx-recent" data-eq="${e.id}">
      <span class="rc-t">${esc(heure(e.controle.created_at))}</span>
      <a class="rc-main" href="#/inventaire/fiche/${e.id}"><b>${esc(nameOf(e))}</b><span class="sub">${esc([materiel(e.marque, e.modele) || e.type_equipement, e.controle.technicien].filter(Boolean).join(' · '))}</span></a>
      ${st(e.statut)}
      ${d.statut === 'en_cours' ? `<button type="button" class="btn sm text rc-undo" data-undo="${e.controle.id}" data-nom="${esc(nameOf(e))}" data-tip="Annuler ce contrôle (erreur de bouton)">${icon('undo')}Annuler</button>` : ''}</li>`;
  const recents = d.recents || [];

  // « Zones restantes » seulement s'il y a un choix à faire : une seule zone, c'est le bouton principal.
  const afficherZones = zonesTodo.length > 1;

  el.classList.add('nx-dash');
  el.innerHTML = `<div class="nx-head"><div class="grow"><h1 class="nx-title"><span class="t">${esc(d.nom)}</span> ${campPill(d.statut)}</h1>
      <p class="nx-subtitle">${esc(sousTitre)}</p></div>
      <div class="nx-head-act"><a class="btn" href="#/campagnes/${d.id}">${icon('bars')}Bilan et exports</a></div></div>
    <section class="nx-block nx-hero3" aria-label="Avancement">
      <div class="grow">
        <div class="nx-hero-n"><b>${esc(pct(k.progression))}</b><span><b>${fmtNum(k.traites)}</b> équipements contrôlés sur ${fmtNum(k.total)}</span></div>
        ${progress(k, 'lg')}
        <div class="nx-hero-legend">${[[k.conforme, 'conformes', 'k-ok'], [k.ecart, 'avec différences', 'k-warn'], [k.introuvable, 'introuvables', 'k-bad'], [k.non_accessible + k.reporte, 'à revoir', 'k-off'], [k.a_inventorier, 'restants', '']].filter(([n], i) => n > 0 || i === 4).map(([n, l, c]) => `<span class="${c}"><i></i><b>${fmtNum(n)}</b> ${esc(l)}</span>`).join('')}</div>
      </div>
      <div class="nx-hero-side">
        ${action}
        <p class="nx-today">${icon('clock')}<span>Aujourd'hui : <b>${fmtNum(jour.controles)}</b> contrôlé${jour.controles > 1 ? 's' : ''}${moi && miens ? (miens === jour.controles ? ', tous par vous' : `, dont <b>${fmtNum(miens)}</b> par vous`) : ''}</span></p>
      </div>
    </section>
    <div class="nx-dgrid2">
      <section class="nx-block"><div class="nx-block-head"><h2 class="nx-h2">${icon('history')}Derniers contrôles</h2>${recents.length ? `<a class="lnk small" href="#/inventaire/liste${qs({ type: '*', statut: 'inventories' })}">Tout voir</a>` : ''}</div>
        ${recents.length ? `<ul class="nx-recents">${recents.map(recent).join('')}</ul>`
    : `<div class="nx-empty">${icon('scan')}<b>Aucun contrôle pour l'instant</b><span>Ils apparaîtront ici au fur et à mesure, avec la possibilité de les annuler.</span></div>`}</section>
      <div class="nx-dcol">
        <section class="nx-block"><div class="nx-block-head"><h2 class="nx-h2">${icon('alertCircle')}À faire</h2></div>
          ${faire.length ? `<div class="nx-todos">${faire.slice(0, fit).map(([n, l, c, ic, lien]) => row(c, ic, l, n, lien)).join('')}</div>${faire.length > fit ? `<a class="nx-blocklink" href="#/anomalies${qs({ campagne: d.id })}">Voir tout${icon('right')}</a>` : ''}`
    : `<div class="nx-empty">${icon('checkCircle')}<b>Rien à faire pour l'instant</b></div>`}</section>
        ${afficherZones ? `<section class="nx-block"><div class="nx-block-head"><h2 class="nx-h2">${icon('building')}Zones restantes <span class="n">${fmtNum(zonesTodo.length)}</span></h2></div>
          <div class="nx-todos">${zonesTodo.slice(0, fit).map(zoneRow).join('')}</div>${zonesTodo.length > fit ? `<a class="nx-blocklink" href="#/inventaire/liste?type=*">Toutes les zones${icon('right')}</a>` : ''}</section>` : ''}
      </div>
    </div>`;
  el.querySelectorAll('[data-undo]').forEach((b) => b.addEventListener('click', () => withName(() => annulerControle(b.dataset.undo, b.dataset.nom, () => navigate('/inventaire')))));
  el.querySelectorAll('[data-statut]').forEach((b) => b.addEventListener('click', () => changerStatut(d, b.dataset.statut)));
  const onKey = (ev) => { if (ev.key === 'Enter' && !/INPUT|TEXTAREA|SELECT|BUTTON|A|SUMMARY/.test(document.activeElement?.tagName || '')) el.querySelector('#reprendre')?.click(); };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}

export async function changerStatut(c, action, after) {
  try {
    await api.post(`/inventaire/campagnes/${c.id}/statut/${action}`);
    toast({ demarrer: 'Campagne démarrée.', reprendre: 'Campagne reprise.', pause: 'Campagne mise en pause.', terminer: 'Campagne terminée : bilan figé.', rouvrir: 'Campagne rouverte.' }[action] || 'Campagne mise à jour.');
    if (after) after(); else navigate(location.hash.slice(1));
  } catch (err) { showError(err); }
}

// ------------------------------------------------------------------ Liste de travail
const FILTRES = [
  ['tous', 'Tous', (k) => k.total], ['a_inventorier', 'À contrôler', (k) => k.a_inventorier], ['inventories', 'Déjà contrôlés', (k) => k.inventories],
  ['ecart', 'Avec différences', (k) => k.ecart], ['introuvable', 'Introuvables', (k) => k.introuvable],
  ['reporte,non_accessible', 'À revoir plus tard', (k) => k.reporte + k.non_accessible],
];
/** Ordres de la liste ; « emplacement » suit le parcours des bureaux (site puis emplacement). */
const TRIS = [['designation', 'Nom'], ['utilisateur', 'Utilisateur'], ['serie', 'N° de série'], ['type', 'Type']];
const lireZone = () => { try { return JSON.parse(ssGet('inv-zone', '{}')); } catch { return {}; } };

async function pageListe({ el, query, meta }) {
  const { open } = await campagneOuverte();
  if (!open) { navigate('/inventaire'); return; }
  let d = await api.get(`/inventaire/campagnes/${open.id}`);
  const enCours = d.statut === 'en_cours';
  const memo = lireZone();
  const f = { statut: query.statut || 'tous', site: '', q: query.q || '', decouverts: query.decouverts === '1', tri: query.tri || memo.sort || 'designation' };
  if (!TRIS.some(([key]) => key === f.tri)) f.tri = 'designation';
  const zone = () => (f.site ? d.par_site.find((s) => zoneKey(s) === f.site) : null);
  let shown = LOT;
  let items = [];
  let tous = [];
  f.type = query.type || '';
  f.lieu = query.lieu || '';
  if (query.site !== undefined && !f.lieu) { const z = d.par_site.find((x) => zoneKey(x) === query.site); if (z) { f.lieu = zoneLieu(z); f.type = f.type || '*'; } }
  let itemsType = [];
  const typeDe = (e) => e.type_equipement || 'Autre';
  const lieuDe = (e) => e.site || '~';
  const lieuNom = (k) => (k === '~' ? 'Sans zone' : zoneLisible(k));
  /** Cartes des zones : après le type, quand aucune zone n'est choisie et que la liste est longue. */
  const modeZones = () => !!f.type && !f.q && !f.site && !f.lieu && !f.decouverts && itemsType.length > LOT && new Set(itemsType.map(lieuDe)).size > 1;

  /**
   * Cartes par type d'équipement. Sans type choisi ni recherche, la page ne montre que les cartes ;
   * un clic sur une carte ouvre la liste de ce type (« * » : tous les types), avec un retour aux cartes.
   */
  const modeCartes = () => !f.type && !f.q;
  function paintTypes() {
    const host = el.querySelector('#types');
    const map = new Map();
    for (const e of tous) {
      const t = typeDe(e);
      if (!map.has(t)) map.set(t, { t, n: 0, todo: 0, famille: e.famille });
      const c = map.get(t);
      c.n++;
      if (e.statut === 'a_inventorier') c.todo++;
    }
    const cartes = [...map.values()].sort((a, b) => b.n - a.n);
    if (!modeCartes()) {
      host.className = 'nx-typebar';
      const tl = f.type === '*' ? 'Tous les équipements' : f.type;
      host.innerHTML = f.type ? `<button type="button" class="nx-backtypes" data-type="">${icon('left')}Types d'équipement</button><span class="tb-sep">/</span>${f.lieu ? `<button type="button" class="nx-crumb" data-lieu="">${esc(tl)}</button><span class="tb-sep">/</span><b>${esc(lieuNom(f.lieu))}</b>` : `<b>${esc(tl)}</b>`}<span class="muted">${fmtNum(items.length)}</span>` : '';
      return;
    }
    host.className = 'nx-types grid';
    const carte = (key, label, n, todo, ic, cls = '') => carteHtml(`data-type="${esc(key)}"`, label, n, todo, ic, cls);
    host.innerHTML = cartes.map((c) => carte(c.t, c.t, c.n, c.todo, typeIcon(meta, c.t, c.famille))).join('');
  }
  const appliquerType = () => {
    if (f.type && f.type !== '*' && !tous.some((e) => typeDe(e) === f.type)) f.type = '';
    // Un seul type : inutile de passer par les cartes.
    if (!f.type && new Set(tous.map(typeDe)).size < 2) f.type = '*';
    itemsType = f.type && f.type !== '*' ? tous.filter((e) => typeDe(e) === f.type) : tous;
    if (f.lieu && !itemsType.some((e) => lieuDe(e) === f.lieu)) f.lieu = '';
    items = f.lieu ? itemsType.filter((e) => lieuDe(e) === f.lieu) : itemsType;
    el.classList.toggle('nx-cardsmode', modeCartes() || modeZones());
  };
  function paintLieux() {
    const map = new Map();
    for (const e of itemsType) {
      const k = lieuDe(e);
      if (!map.has(k)) map.set(k, { k, n: 0, todo: 0 });
      const c = map.get(k);
      c.n++;
      if (e.statut === 'a_inventorier') c.todo++;
    }
    const cartes = [...map.values()].sort((a, b) => (a.k === '~') - (b.k === '~') || b.n - a.n);
    host.innerHTML = `<div class="nx-types grid nx-lieux" role="group" aria-label="Zones">${cartes.map((c) => carteHtml(`data-lieu="${esc(c.k)}"`, lieuNom(c.k), c.n, c.todo, icon(c.k === '~' ? 'alertCircle' : 'building'))).join('')}</div>`;
  }
  const paintMain = () => { if (modeCartes()) host.innerHTML = ''; else if (modeZones()) paintLieux(); else paintRows(); };

  el.innerHTML = `<h1 class="sr-only" id="h1">Inventorier</h1>
    <div class="nx-listhead">
      <form class="nx-searchbox open" id="search" role="search"><button type="button" class="nx-loupe" id="loupe" aria-label="Rechercher un équipement">${icon('search')}</button><input id="q" type="search" autocomplete="off" spellcheck="false" value="${esc(f.q)}" placeholder="N° de série, code immo, nom…" aria-label="Rechercher ou scanner un équipement"></form>
      <div class="nx-pick"><select id="filtre" aria-label="Afficher"></select></div>
      <div class="nx-pick" id="pk-tri"><select id="tri" aria-label="Trier par">${TRIS.map(([key, l]) => `<option value="${key}" ${f.tri === key ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      ${enCours ? `<button class="btn nx-decbtn" id="decouvert" type="button" data-tip="Équipement trouvé sur place mais absent de la liste GLPI">${icon('plus')}<span>Trouvé hors GLPI</span></button>` : ''}
    </div>
    <div id="choix"></div>
    <div id="types" class="nx-types" role="group" aria-label="Types d'équipement"></div>
    <div id="liste"></div>`;
  const input = el.querySelector('#q');
  const host = el.querySelector('#liste');
  const choix = el.querySelector('#choix');

  const paintZoneBtn = () => {
    const t = f.lieu ? lieuNom(f.lieu) : '';
    el.querySelector('#h1').textContent = `Inventorier${t ? ` : ${t}` : ''}`;
    document.title = `${t || 'Inventorier'} · NexIT`;
  };
  const save = () => {
    const qy = { statut: f.statut !== 'tous' ? f.statut : undefined, site: f.site || undefined, type: f.type || undefined, lieu: f.lieu || undefined, q: f.q || undefined, decouverts: f.decouverts ? '1' : undefined, tri: f.tri !== 'designation' ? f.tri : undefined };
    const path = `/inventaire/liste${qs(qy)}`;
    replaceHash(path);
    ssSet('inv-liste', path);
    ssSet('inv-zone', JSON.stringify({ lieu: f.lieu || undefined, sort: f.tri }));
    return path;
  };
  const vide = (ic, t, s = '') => `<div class="nx-block nx-list"><div class="nx-empty">${icon(ic)}<b>${t}</b>${s ? `<span>${s}</span>` : ''}</div></div>`;

  /** Lignes affichées : un lot à la fois, regroupées par emplacement quand la liste suit les bureaux. */
  function paintRows() {
    // Où chercher la machine : la zone (sauf si la liste est déjà celle d'une zone) et l'emplacement.
    const ou = (e) => { const p = [f.lieu ? null : zoneLisible(e.site), e.emplacement].filter(Boolean); return p.length ? `<span class="sub where">${icon('pin')}${esc(p.join(' › '))}</span>` : ''; };
    const grp = null;
    const showSt = (e) => e.statut !== 'a_inventorier';
    const counts = new Map();
    if (grp) for (const e of items) counts.set(grp(e), (counts.get(grp(e)) || 0) + 1);
    let courant = null;
    const rows = [];
    for (const e of items.slice(0, shown)) {
      if (grp && grp(e) !== courant) { courant = grp(e); rows.push(`<tr class="grp"><td colspan="6">${icon('building')}${esc(courant)}<span class="grp-n">${fmtNum(counts.get(courant))}</span></td></tr>`); }
      const dbl = e.doublons || {};
      const flag = dbl.exacts ? '<span class="nx-flag" data-tip="Un identifiant identique figure sur une autre fiche">Doublon</span>'
        : dbl.conflits || dbl.potentiels ? '<span class="nx-flag warn" data-tip="Identifiant partagé avec une autre fiche : vérifiez l\'étiquette">À vérifier</span>' : '';
      const quick = enCours && e.statut === 'a_inventorier' ? `<button type="button" class="nx-quick" data-quick="${e.id}" data-sit="${esc(e.situation || '')}" data-tip="Présent et identique à GLPI (deux clics pour valider)">${icon('check')}<span>Conforme</span></button>` : '';
      rows.push(`<tr class="link r-${e.statut}" data-id="${e.id}" tabindex="0"><td class="ic" aria-hidden="true">${typeIcon(meta, e.type_equipement, e.famille)}</td><td><span class="name">${esc(nameOf(e))}</span>${flag}<span class="sub">${esc(subOf(e) || e.type_equipement || '')}</span>${ou(e)}</td>
        <td class="serial mono">${esc(e.num_serie || '')}${e.num_immobilisation ? `<span class="sub">Immo ${esc(e.num_immobilisation)}</span>` : ''}</td><td class="stc"></td><td class="qa">${quick || (showSt(e) ? st(e.statut) : '')}</td><td class="chev" aria-hidden="true">${icon('right')}</td></tr>`);
    }
    const reste = items.length - shown;
    host.innerHTML = `<div class="nx-block nx-list"><table class="nx-table"><tbody>${rows.join('')}</tbody></table>
      ${reste > 0 ? `<button type="button" class="nx-showmore" id="more">${icon('down')}Afficher ${fmtNum(Math.min(LOT, reste))} de plus <span>${fmtNum(reste)} restants</span></button>` : ''}</div>`;
    host.querySelector('#more')?.addEventListener('click', () => { shown += LOT; paintRows(); });
  }

  async function load({ restore = false } = {}) {
    const path = save();
    paintZoneBtn();
    if (f.decouverts) { paintFiltres(null); el.querySelector('#types').innerHTML = ''; await listeDecouverts(d, host); return; }
    const r = await api.get(`/inventaire/campagnes/${d.id}/equipements${qs({ statut: f.statut, site: f.lieu ? (f.lieu === '~' ? VIDE : f.lieu) : '', type: f.type, q: f.q, sort: f.tri, pageSize: 1000 })}`);
    paintFiltres(r.compteurs);
    tous = r.items;
    appliquerType();
    save();
    paintTypes();
    if (modeCartes() && tous.length) { host.innerHTML = ''; return; }
    if (modeZones()) { paintLieux(); return; }
    if (!items.length) {
      host.innerHTML = f.q ? vide('search', 'Aucun résultat', '<button type="button" class="btn sm" data-act="effacer">Effacer la recherche</button>')
        : f.statut === 'a_inventorier' ? vide('checkCircle', f.lieu ? 'Zone terminée' : 'Inventaire terminé', f.lieu ? '<button type="button" class="btn sm" data-act="zones">Choisir une autre zone</button>' : '')
          : vide('list', 'Aucun équipement ici', '<button type="button" class="btn sm" data-act="tous">Tout afficher</button>');
      return;
    }
    let pos = null;
    if (restore) {
      try { pos = JSON.parse(ssGet('inv-scroll', 'null')); } catch { /* facultatif */ }
      ssSet('inv-scroll', null);
      if (pos && pos.path === path && pos.shown) shown = Math.max(LOT, pos.shown);
    }
    paintRows();
    if (restore) {
      const just = ssGet('inv-just');
      ssSet('inv-just', null);
      requestAnimationFrame(() => {
        if (pos && pos.path === path) window.scrollTo(0, pos.y);
        const tr = just && host.querySelector(`tr[data-id="${just}"]`);
        if (tr) { tr.classList.add('flash'); tr.scrollIntoView({ block: 'nearest' }); }
      });
    }
  }
  // Menu « Afficher » : les choix à zéro sont masqués (sauf « Tous », « À inventorier » et le choix en cours).
  let lastK = null;
  function paintFiltres(k) {
    if (k) lastK = k;
    const kk = lastK;
    const on = (key) => !f.decouverts && f.statut === key;
    el.querySelector('#filtre').innerHTML = FILTRES.filter(([key, , n]) => !kk || on(key) || key === 'a_inventorier' || key === 'tous' || n(kk) > 0)
      .map(([key, l, n]) => `<option value="${key}" ${on(key) ? 'selected' : ''}>${esc(l)}${kk ? ` (${fmtNum(n(kk))})` : ''}</option>`).join('')
      + (d.decouverts || f.decouverts ? `<option value="decouverts" ${f.decouverts ? 'selected' : ''}>Trouvés hors GLPI (${fmtNum(d.decouverts)})</option>` : '');
  }
  async function refresh() {
    d = await api.get(`/inventaire/campagnes/${open.id}`);
    paintZoneBtn();
    const r = await api.get(`/inventaire/campagnes/${d.id}/equipements${qs({ statut: f.statut, site: f.lieu ? (f.lieu === '~' ? VIDE : f.lieu) : '', type: f.type, q: f.q, pageSize: 1 })}`);
    // Toujours repeint : le nombre de « Trouvés hors GLPI » change après une déclaration.
    paintFiltres(f.decouverts ? null : r.compteurs);
  }

  el.querySelector('#types').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-type]');
    if (!b) return;
    f.type = b.dataset.type;
    f.lieu = '';
    shown = LOT;
    window.scrollTo(0, 0);
    // Rechargé à chaque changement de type : les compteurs du filtre suivent le type affiché.
    load();
  });
  el.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-lieu]');
    if (!b || !el.contains(b)) return;
    f.lieu = b.dataset.lieu;
    shown = LOT;
    window.scrollTo(0, 0);
    load();
  });
  el.querySelector('#filtre').addEventListener('change', (ev) => {
    const v = ev.target.value;
    if (v === 'decouverts') f.decouverts = true; else { f.decouverts = false; f.statut = v; }
    shown = LOT;
    load();
  });
  fancySelect(el.querySelector('#filtre'), 'Afficher');
  fancySelect(el.querySelector('#tri'), 'Trier par');
  el.querySelector('#tri').addEventListener('change', (ev) => { f.tri = ev.target.value; shown = LOT; load(); });
  // La fiche de contrôle s'ouvre dans un panneau à droite : la liste reste en place derrière.
  let fermerPanneau = null;
  const openFiche = (id) => {
    fermerPanneau?.();
    const root = document.createElement('div');
    document.getElementById('overlay-root').appendChild(root);
    root.innerHTML = `<div class="scrim"></div><aside class="drawer nx-fdrawer" role="dialog" aria-modal="true" aria-label="Contrôle de l'équipement" tabindex="-1"><div class="drawer-body"></div></aside>`;
    const body = root.querySelector('.drawer-body');
    let cleanup = null;
    const close = () => {
      if (!root.isConnected) return;
      cleanup?.();
      root.remove();
      window.removeEventListener('hashchange', close);
      fermerPanneau = null;
      host.querySelector(`tr[data-id="${id}"]`)?.focus({ preventScroll: true });
    };
    const flash = (eid) => {
      const tr = host.querySelector(`tr[data-id="${eid}"]`);
      if (tr) { tr.classList.add('flash'); tr.scrollIntoView({ block: 'nearest' }); }
    };
    const panel = {
      close,
      reload: async () => {
        cleanup?.();
        try { cleanup = await pageFiche({ el: body, params: { id }, meta, panel }); } catch (err) { close(); showError(err); }
      },
      changed: async () => { await load(); refresh(); },
      // Enregistré : avec « Machine suivante », la prochaine machine à contrôler de la liste affichée
      // (même type, même zone, même ordre) s'ouvre aussitôt ; sinon retour à la liste.
      saved: async (eid, enchainer = false) => {
        const avant = items.findIndex((x) => x.id === eid);
        close();
        await load();
        refresh();
        if (enchainer && items.length) {
          const ici = items.findIndex((x) => x.id === eid);
          const depart = ici >= 0 ? ici + 1 : Math.max(avant, 0);
          const tour = [...items.slice(depart), ...items.slice(0, depart)];
          const suivante = tour.find((x) => x.statut === 'a_inventorier' && x.id !== eid);
          if (suivante) { openFiche(suivante.id); return; }
          toast('Plus aucune machine à contrôler dans cette liste.', 'ok');
        }
        flash(eid);
      },
    };
    root.querySelector('.scrim').addEventListener('click', close);
    window.addEventListener('hashchange', close);
    fermerPanneau = close;
    panel.reload().then(() => root.querySelector('.drawer')?.focus());
  };
  host.addEventListener('click', (ev) => {
    const act = ev.target.closest('[data-act]')?.dataset.act;
    if (act === 'zones') { f.lieu = ''; f.statut = 'tous'; shown = LOT; load(); return; }
    if (act === 'tous') { f.statut = 'tous'; f.type = ''; f.lieu = ''; f.decouverts = false; shown = LOT; load(); return; }
    if (act === 'effacer') { input.value = ''; f.q = ''; choix.innerHTML = ''; searchBox.classList.remove('open'); shown = LOT; load(); return; }
    const qb = ev.target.closest('[data-quick]');
    if (qb) { ev.stopPropagation(); armer(qb); return; }
    const ub = ev.target.closest('[data-undo]');
    if (ub) { ev.stopPropagation(); undo(ub.closest('tr'), Number(ub.dataset.undo)); return; }
    const tr = ev.target.closest('tr[data-id]');
    if (tr) openFiche(tr.dataset.id);
  });
  host.addEventListener('keydown', (ev) => {
    const tr = ev.target.closest('tr[data-id]');
    if (!tr || ev.target.closest('button')) return;
    if (ev.key === 'Enter') openFiche(tr.dataset.id);
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const all = [...host.querySelectorAll('tr[data-id]')];
      all[all.indexOf(tr) + (ev.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  });

  /** Remet une ligne dans son état « à inventorier » après annulation. */
  const undo = (tr, controleId) => (tr._toast?.remove(), annulerControle(controleId, tr.querySelector('.name').textContent, (r) => {
    if (r.statut !== 'a_inventorier') { load(); refresh(); return; }
    tr.classList.remove('done', 'r-conforme', 'r-ecart');
    tr.querySelector('.stc').innerHTML = '';
    tr.querySelector('.qa').innerHTML = `<button type="button" class="nx-quick" data-quick="${tr.dataset.id}" data-sit="${esc(tr.dataset.sit || '')}" data-tip="Présent et identique à GLPI (deux clics pour valider)">${icon('check')}<span>Conforme</span></button>`;
    refresh();
  }));

  /** Premier clic : le bouton demande « Confirmer ? » (3 s) ; second clic : le contrôle est enregistré. */
  function armer(btn) {
    if (btn.classList.contains('arm')) { clearTimeout(btn._t); quickConforme(btn); return; }
    host.querySelectorAll('.nx-quick.arm').forEach((b) => { clearTimeout(b._t); b.classList.remove('arm'); b.querySelector('span').textContent = 'Conforme'; });
    btn.classList.add('arm');
    btn.querySelector('span').textContent = 'Confirmer ?';
    btn._t = setTimeout(() => { btn.classList.remove('arm'); btn.querySelector('span').textContent = 'Conforme'; }, 3000);
  }

  /** « Présent et conforme » depuis la liste : un contrôle par équipement, comme depuis la fiche. */
  function quickConforme(btn) {
    withName(async () => {
      const id = Number(btn.dataset.quick);
      const tr = btn.closest('tr');
      tr.dataset.sit = btn.dataset.sit;
      btn.disabled = true;
      try {
        const body = { equipement_id: id, resultat: 'conforme', constate: {}, observations: '' };
        if (ETAT_LABEL[btn.dataset.sit]) body.etat_constate = btn.dataset.sit;
        const res = await api.post(`/inventaire/campagnes/${d.id}/controles`, body);
        const nom = tr.querySelector('.name').textContent;
        tr.classList.add('done', 'r-' + res.statut);
        tr.querySelector('.qa').innerHTML = `${st(res.statut)} <button type="button" class="nx-undo" data-undo="${res.controle.id}" data-tip="Annuler ce contrôle">${icon('undo')}<span>Annuler</span></button>`;
        tr._toast = toast(`${nom} : ${(ST[res.statut]?.[0] || res.statut).toLowerCase()}.`, 'ok', [], { label: 'Annuler', run: () => undo(tr, res.controle.id) });
        refresh();
      } catch (err) { btn.disabled = false; showError(err); }
    });
  }

  const typing = debounce(() => { f.q = input.value.trim(); choix.innerHTML = ''; shown = LOT; load(); }, 220);
  input.addEventListener('input', typing);
  // Recherche derrière la loupe : un clic l'ouvre ; vide, elle se referme en sortant ou avec Échap.
  const searchBox = el.querySelector('#search');
  const openSearch = () => { searchBox.classList.add('open'); input.tabIndex = 0; input.focus(); };
  // Le champ reste toujours visible : une seule recherche sur cette page, prête pour le lecteur de codes-barres.
  const closeSearch = () => {};
  el.querySelector('#loupe').addEventListener('click', openSearch);
  input.addEventListener('blur', () => setTimeout(closeSearch, 150));
  input.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (input.value) { input.value = ''; f.q = ''; choix.innerHTML = ''; load(); }
    input.blur();
  });
  // Entrée (ou lecteur de codes-barres) : correspondance exacte d'identifiant. Plusieurs fiches : on choisit.
  el.querySelector('#search').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const r = await api.get(`/inventaire/campagnes/${d.id}/recherche${qs({ q: text })}`);
    if (r.exacts.length === 1) { openFiche(r.exacts[0].id); return; }
    if (r.exacts.length > 1) {
      choix.innerHTML = `<div class="nx-note k-warn" style="margin-top:14px">${icon('copy')}<div class="grow"><b class="t">${fmtNum(r.exacts.length)} fiches portent cet identifiant.</b> Ouvrez celle de l'équipement devant vous.
        <div class="nx-row wrap" style="margin-top:8px;gap:8px 22px">${r.exacts.map((e) => `<a class="lnk" href="#/inventaire/fiche/${e.id}">${esc([nameOf(e), e.site, e.utilisateur].filter(Boolean).join(' · '))}</a>`).join('')}</div></div></div>`;
      return;
    }
    choix.innerHTML = `<div class="nx-note k-off" style="margin-top:14px">${icon('search')}<div class="grow"><b class="t">Identifiant inconnu.</b> ${enCours ? '<button type="button" class="lnk" id="dec2">Le déclarer comme découvert</button>' : ''}</div></div>`;
    choix.querySelector('#dec2')?.addEventListener('click', () => decouverteModal(d, { num_serie: text }, () => { f.decouverts = true; load(); refresh(); }));
    f.q = text; load();
  });
  el.querySelector('#decouvert')?.addEventListener('click', () => decouverteModal(d, { num_serie: input.value.trim() }, () => { f.decouverts = true; load(); refresh(); }));
  // « / » ouvre la recherche ; un lecteur de codes-barres (ou une frappe) hors d'un champ l'ouvre aussi
  // et y écrit directement : on peut scanner sans cliquer nulle part.
  const onKey = (ev) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') || ev.ctrlKey || ev.metaKey || ev.altKey || document.querySelector('.modal-wrap, .nx-fdrawer')) return;
    if (ev.key === '/') { ev.preventDefault(); openSearch(); input.select(); return; }
    if (ev.key.length === 1 && /[\w\-]/.test(ev.key)) { ev.preventDefault(); openSearch(); input.value += ev.key; input.dispatchEvent(new Event('input')); }
  };
  document.addEventListener('keydown', onKey);
  await load({ restore: true });
  if (query.scan === '1') openSearch();
  if (query.decouvert === '1' && enCours) decouverteModal(d, {}, () => { f.decouverts = true; load(); refresh(); });
  return () => { document.removeEventListener('keydown', onKey); fermerPanneau?.(); };
}

async function listeDecouverts(d, host) {
  const items = await api.get(`/inventaire/campagnes/${d.id}/decouvertes`);
  host.innerHTML = items.length ? `<div class="nx-block nx-list"><div class="nx-scroll"><table class="nx-table"><thead><tr><th>Équipement trouvé</th><th>N° de série</th><th>Lieu</th><th class="r">Déclaré le</th></tr></thead><tbody>
    ${items.map((x) => `<tr><td><span class="name">${esc([x.type_equipement, materiel(x.marque, x.modele)].filter(Boolean).join(' · ') || 'Équipement')}</span><span class="sub">${esc([x.nom_hote, x.utilisateur, x.observations].filter(Boolean).join(' · '))}</span></td><td class="mono">${esc(x.num_serie || '')}</td><td>${esc([x.site, x.emplacement].filter(Boolean).join(' › '))}</td><td class="r muted">${esc(fmtDate(x.decouvert_le))}</td></tr>`).join('')}</tbody></table></div></div>`
    : `<div class="nx-block nx-list"><div class="nx-empty">${icon('plus')}<b>Aucun équipement trouvé hors GLPI</b></div></div>`;
}

/** Déclarer un équipement absent de la liste de référence ; NexIT cherche d'abord une fiche existante. */
export function decouverteModal(d, preset = {}, onDone = null) {
  const meta = window.__nexitMeta;
  const types = (meta?.listes?.type_equipement || []);
  const sites = (meta?.listes?.site || []);
  const z = lireZone();
  const siteDefaut = z.site && z.site !== VIDE ? z.site : '';
  const opt = (vals, sel = '') => `<option value="">Choisir</option>${vals.map((v) => `<option ${v === sel ? 'selected' : ''}>${esc(v)}</option>`).join('')}`;
  const dlg = modal({
    title: 'Équipement trouvé sur place',
    body: `<form id="dec" class="form-grid">
        <label class="field">Type d'équipement<select name="type_equipement" required>${opt(types)}</select></label>
        <label class="field">N° de série<input name="num_serie" maxlength="120" value="${esc(preset.num_serie || '')}" class="mono" autocomplete="off"></label>
        <label class="field">Marque<input name="marque" maxlength="120"></label>
        <label class="field">Modèle<input name="modele" maxlength="120"></label>
        <label class="field">Nom ou désignation<input name="nom_hote" maxlength="120"></label>
        <label class="field">Code immo<input name="num_immobilisation" maxlength="50" class="mono" autocomplete="off" placeholder="ex. 0005678"></label>
        <label class="field">N° d'inventaire<input name="num_inventaire" maxlength="120" class="mono" autocomplete="off"></label>
        <label class="field">Zone<select name="site">${opt(sites, siteDefaut)}</select></label>
        <label class="field">Emplacement<input name="emplacement" maxlength="120"></label>
        <label class="field">Utilisateur<input name="utilisateur" maxlength="120"></label>
        <label class="field">État constaté<select name="etat">${`<option value="">Non précisé</option>${ETATS.map(([key, l]) => `<option value="${key}">${esc(l)}</option>`).join('')}`}</select></label>
        <label class="field wide">Observation<textarea name="observations" maxlength="2000" rows="2"></textarea></label>
        <input type="hidden" name="service" value="">
      </form><div id="dec-exist"></div>`,
    footer: '<button class="btn" data-close>Annuler</button><button class="btn primary" id="dec-ok">Ajouter l’équipement</button>',
  });
  dlg.el.querySelector('.modal').classList.add('wide');
  const form = dlg.el.querySelector('#dec');
  const submit = async (forcer = false) => {
    const data = Object.fromEntries([...form.querySelectorAll('[name]')].map((i) => [i.name, i.value.trim()]));
    if (!data.type_equipement) { form.querySelector('[name="type_equipement"]').focus(); toast("Choisissez le type d'équipement.", 'warn'); return; }
    const etat = data.etat; delete data.etat;
    if (etat) data.observations = [`État constaté : ${ETAT_LABEL[etat]}.`, data.observations].filter(Boolean).join(' ');
    try {
      await api.post(`/inventaire/campagnes/${d.id}/decouvertes`, { ...data, forcer });
      dlg.close();
      toast('Équipement ajouté.');
      onDone?.();
    } catch (err) {
      const ex = err.body?.existants;
      if (err.status === 409 && ex) {
        dlg.el.querySelector('#dec-exist').innerHTML = `<div class="nx-note k-warn" style="margin-top:16px">${icon('copy')}<div><b class="t">Cet identifiant existe déjà.</b> ${ex.parc?.length ? `${ex.parc.map((e) => `<a class="lnk" href="#/inventaire/fiche/${e.id}">${esc(nameOf(e))}</a>`).join(', ')} : inventoriez plutôt cette fiche.` : 'Déjà déclaré dans cette campagne.'}
          <div style="margin-top:10px"><button class="btn sm" id="dec-force">Enregistrer quand même</button></div></div></div>`;
        dlg.el.querySelector('#dec-force').addEventListener('click', () => submit(true));
        dlg.el.querySelectorAll('#dec-exist a').forEach((a) => a.addEventListener('click', () => dlg.close()));
      } else showError(err);
    }
  };
  dlg.el.querySelector('#dec-ok').addEventListener('click', () => withName(() => submit(false)));
}

// ------------------------------------------------------------------ Fiche de vérification physique
const CHAMPS = [['num_serie', 'N° de série', true], ['num_inventaire', "N° d'inventaire", true], ['num_immobilisation', 'Code immo', true], ['nom_hote', "Nom d'hôte", true], ['site', 'Zone'], ['emplacement', 'Emplacement'], ['utilisateur', 'Utilisateur'], ['service', 'Service']];
const AUTRES = [['type_equipement', "Type d'équipement"], ['marque', 'Marque'], ['modele', 'Modèle']];
/** Champs que GLPI ne fournit pas toujours : affichés seulement s'ils ont une valeur, sinon repliés avec les autres. */
const OPTIONNELS = new Set(['num_inventaire', 'service']);
const NATURE = { exact: ['Doublon exact', 'k-bad'], potentiel: ['Doublon potentiel', 'k-warn'], conflit: ["Conflit d'identifiants", 'k-warn'] };
const RETROUVE = [['present', 'Présent', 'checkCircle'], ['non_accessible', 'Non accessible', 'lock'], ['introuvable', 'Introuvable', 'search'], ['reporte', 'Plus tard', 'clock']];
/** Code immo : « 0001234 » et « 1234 » désignent le même code (zéros de tête ignorés, comme le serveur). */
const immoNorm = (v) => { let s = String(v ?? '').replace(/\s+/g, '').toUpperCase(); if (/^[O0]+\d+$/.test(s)) s = s.replace(/O/g, '0'); return /^\d+$/.test(s) ? s.replace(/^0+/, '') : s; };
const norm = (v, k) => (k === 'num_immobilisation' ? immoNorm(v) : String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase());
const DECISION_ECART = { corriger: ['Fiche corrigée', 'k-ok'], maintenir: ['Information maintenue', 'k-off'] };

/**
 * Écarts du dernier contrôle, à décider un par un : « Corriger la fiche » reporte la valeur constatée
 * dans la fiche (confirmation demandée, tracé dans l'historique), « Maintenir » garde l'information.
 */
function ecartsHtml(c) {
  if (!c || c.resultat !== 'ecart' || !c.ecarts?.length) return '';
  const reste = c.ecarts.filter((x) => !x.decision).length;
  const ligne = (x) => {
    const dec = DECISION_ECART[x.decision];
    const actions = dec ? `<span class="nx-pill ${dec[1]}">${esc(dec[0])}</span>${x.decide_par ? `<span class="sub">${esc(x.decide_par)}</span>` : ''}`
      : `<div class="nx-row nowrap" style="gap:6px;justify-content:flex-end">${x.champ !== 'observations' ? `<button type="button" class="btn sm" data-dec="corriger" data-champ="${esc(x.champ)}" data-tip="Reporter la valeur constatée dans la fiche">Corriger la fiche</button>` : ''}<button type="button" class="btn sm text" data-dec="maintenir" data-champ="${esc(x.champ)}" data-tip="Garder l'information enregistrée">Maintenir</button></div>`;
    return `<tr><td class="lab">${esc(x.libelle)}</td><td>${x.attendu ? esc(x.attendu) : '<span class="none">—</span>'}</td><td><b>${x.constate ? esc(x.constate) : '<span class="none">— (absent)</span>'}</b></td><td class="r">${actions}</td></tr>`;
  };
  return `<section class="nx-block" id="ecarts">
    <div class="nx-block-head"><h2>${icon('flag')}${reste && !c.ecarts_resolus ? 'Écarts à décider' : 'Écarts constatés'} ${c.ecarts_resolus ? '<span class="nx-pill k-ok">Résolus</span>' : reste ? `<span class="nx-pill k-warn">${fmtNum(reste)} à décider</span>` : ''}</h2></div>
    <table class="nx-table nx-cmp"><thead><tr><th>Information</th><th>Enregistrée</th><th>Constatée</th><th class="r">Décision</th></tr></thead><tbody>${c.ecarts.map(ligne).join('')}</tbody></table>
    <div class="nx-block-foot nx-row wrap" style="gap:10px;padding:12px 18px">
      ${c.ecarts_resolus ? '<button type="button" class="btn sm" id="ec-reopen">Rouvrir</button>' : '<button type="button" class="btn sm" id="ec-resolve">Marquer comme résolu</button>'}
      <span class="muted small">Rien n'est modifié dans la fiche sans votre décision.</span></div></section>`;
}

async function pageFiche({ el, params, meta, panel = null }) {
  const { open } = await campagneOuverte();
  if (!open) { navigate('/inventaire'); return; }
  const r = await api.get(`/inventaire/campagnes/${open.id}/equipements/${params.id}`);
  const e = r.fiche;
  const dernier = r.historique.find((h) => h.campagne_id === open.id && h.actif) || null;
  const enCours = r.campagne.statut === 'en_cours';
  const etatInit = dernier?.constate?.etat_operationnel || (ETAT_LABEL[e.situation] ? e.situation : null);
  const ref = (k) => e[k] ?? null;
  const vu = (k) => (dernier?.constate && k in dernier.constate ? dernier.constate[k] : ref(k));
  const retour = listeHref();
  const z = lireZone();
  const zoneTxt = z.site ? (z.site === VIDE ? 'Sans zone' : z.site) : 'Toutes les zones';
  const groupes = r.groupes.map((g) => {
    const [l, k] = NATURE[g.nature] || ['Identifiant partagé', 'k-warn'];
    const autres = g.autres.map((o) => `<b>${esc(nameOf(o))}</b>`).join(', ');
    return `<div class="nx-note ${k}">${icon('copy')}<div class="grow"><b class="t">${esc(l)}</b> · ${esc(g.partages.map((p) => p.libelle).join(', '))} aussi sur ${autres}. <a class="lnk" href="#/anomalies?campagne=${open.id}&cle=${encodeURIComponent(g.cle)}">Examiner</a></div></div>`;
  }).join('');
  const row = ([k, l, mono]) => `<tr><td class="lab">${esc(l)}</td><td class="ref ${mono && ref(k) ? 'mono' : ''}">${ref(k) ? esc(ref(k)) : '<span class="none">—</span>'}</td>
    <td><div class="nx-field" data-k="${k}"><input name="${k}" value="${esc(vu(k) ?? '')}" class="${mono ? 'mono' : ''}" autocomplete="off" spellcheck="false" aria-label="${esc(l)} constaté sur place"><span class="cmp"></span></div></td></tr>`;
  const lieu = [zoneLisible(e.site), e.emplacement].filter(Boolean).join(' › ');
  // L'écran reste centré sur ce qu'on lit sur l'étiquette : série, code immo, nom, zone, utilisateur.
  const principaux = CHAMPS.filter(([k]) => !OPTIONNELS.has(k) || ref(k));
  const autres = [...CHAMPS.filter(([k]) => OPTIONNELS.has(k) && !ref(k)), ...AUTRES];
  // Un seul bouton à droite : son libellé dit ce qui sera enregistré (« Enregistrer : conforme »).
  // « Machine suivante » : après l'enregistrement, la prochaine machine à contrôler s'ouvre (choix retenu sur ce poste).
  // Désactivé par défaut : on revient à la liste ; la case se coche à la demande (choix retenu).
  const chainOn = (() => { try { return localStorage.getItem('nx-enchainer') === '1'; } catch { return false; } })();
  const chainToggle = enCours ? `<label class="nx-chain" data-tip="Après l'enregistrement, ouvrir la prochaine machine à contrôler"><input type="checkbox" id="chain" ${chainOn ? 'checked' : ''}><span>Machine suivante</span></label>` : '';
  const saveBtn = (id) => `<button type="submit" form="verif" class="btn primary lg nx-save" id="${id}" ${enCours ? '' : 'disabled'}>${icon('check')}<span class="sv-l">Enregistrer</span><kbd>Ctrl+Entrée</kbd></button>`;
  if (!panel) el.classList.add('has-savebar');
  el.innerHTML = `
    ${panel ? `<div class="nx-dbar"><button type="button" class="icon-btn" id="fd-x" aria-label="Fermer" data-tip="Fermer (Échap)">${icon('x')}</button><span class="grow"></span>${chainToggle}${saveBtn('save')}</div>` : `<div class="nx-fbar"><a class="nx-back" href="#${esc(retour)}">${icon('left')}Retour à la liste <span class="muted">· ${esc(zoneTxt)}</span></a><span class="crumb"></span>${chainToggle}${saveBtn('save')}</div>`}
    <div class="nx-fhead"><span class="fic" aria-hidden="true">${typeIcon(meta, e.type_equipement, e.famille)}</span>
      <div class="grow"><div class="nx-fname"><h1 class="nx-title" style="margin:0">${esc(nameOf(e))}</h1>${e.num_immobilisation ? `<span class="nx-immo" data-tip="Code immo (N° d'immobilisation)"><small>Immo</small><b>${esc(e.num_immobilisation)}</b></span>` : `<span class="nx-immo none" data-tip="Aucun code immo dans GLPI : notez-le s'il figure sur l'étiquette"><small>Immo</small><b>absent</b></span>`}</div>
        <div class="nx-meta"><span>${esc(materiel(e.marque, e.modele) || e.type_equipement || 'Type non renseigné')}</span>
          <span>${icon('pin')}${esc(lieu || 'Lieu non renseigné')}</span>
          ${e.utilisateur ? `<span>${icon('user')}${esc(e.utilisateur)}</span>` : ''}
          <a class="lnk nx-meta-link" href="#/machine/${e.id}">Voir la fiche complète</a></div></div></div>
    <div class="nx-fgrid">
      ${dernier ? `<div class="nx-note k-total">${icon('history')}<div class="grow">Déjà contrôlé : ${st(dernier.resultat)} <span class="muted">le ${esc(fmtDateTime(dernier.created_at))}${dernier.technicien ? `, ${esc(dernier.technicien)}` : ''}</span>
        ${enCours && !dernier.ecarts?.some((x) => x.decision) ? ' · <button type="button" class="lnk" id="undo-last">Annuler ce contrôle</button>' : ''}</div></div>` : ''}
      ${ecartsHtml(dernier)}
      ${groupes}
      ${r.hors_perimetre ? `<div class="nx-note k-off">${icon('pin')}<div><b class="t">Hors du périmètre de la campagne</b> · il la rejoindra si vous le contrôlez.</div></div>` : ''}
      ${!enCours ? `<div class="nx-note k-warn">${icon('lock')}<div><b class="t">Campagne ${esc(r.campagne.statut === 'en_pause' ? 'en pause' : r.campagne.statut === 'preparation' ? 'en préparation' : 'terminée')}</b> · aucun contrôle possible.</div></div>` : ''}
      <form id="verif" class="nx-fgrid" style="margin:0" novalidate>
        <section class="nx-block">
          <div class="nx-q"><span class="lab">Retrouvé ?</span><div class="nx-choice" id="present" role="group" aria-label="Équipement retrouvé">
            ${RETROUVE.map(([k, l, ic]) => `<button type="button" data-v="${k}" aria-pressed="${k === 'present'}">${icon(ic)}${esc(l)}</button>`).join('')}</div></div>
          <div class="nx-q" id="q-etat"><span class="lab">État<small>GLPI : ${esc(ETAT_LABEL[e.situation] || '—')}</small></span><div class="nx-choice state" id="etat" role="group" aria-label="État opérationnel constaté">
            ${ETATS.map(([k, l, c]) => `<button type="button" class="${c}" data-v="${k}" aria-pressed="${k === etatInit}"><span class="nx-st ${c}">${esc(l)}</span></button>`).join('')}</div></div>
          <div class="nx-q" id="q-motif" hidden><label class="lab" for="motif">Motif</label><input id="motif" maxlength="300" placeholder="Facultatif"></div>
        </section>
        <section class="nx-block" id="b-cmp">
          <table class="nx-table nx-cmp" id="cmp"><thead><tr><th>Information</th><th>GLPI</th><th>Sur place</th></tr></thead><tbody>${principaux.map(row).join('')}</tbody><tbody id="autres" hidden>${autres.map(row).join('')}</tbody></table>
          <button type="button" class="nx-expand" id="plus" aria-expanded="false" aria-controls="autres">${icon('down')}Autres informations <span class="muted">(${esc(autres.map(([, l]) => l.toLowerCase()).join(', '))})</span></button>
        </section>
        <details class="nx-block nx-hist" id="obs-box" ${dernier?.observations ? 'open' : ''}><summary>${icon('edit')}Observation</summary><div style="padding:0 18px 16px"><textarea id="obs" maxlength="2000" rows="2" aria-label="Observation">${esc(dernier?.observations || '')}</textarea></div></details>
      </form>
      ${r.historique.length ? `<details class="nx-block nx-hist"><summary>${icon('history')}Contrôles précédents <span class="muted">(${fmtNum(r.historique.length)})</span></summary><table class="nx-table" style="border-top:1px solid var(--color-hair)"><tbody>
        ${r.historique.map((h) => `<tr><td style="padding-left:18px">${st(h.resultat)}${h.constate?.etat_operationnel ? ` <span class="muted">· ${esc(ETAT_LABEL[h.constate.etat_operationnel])}</span>` : ''}${h.actif ? '' : ' <span class="muted small">· remplacé ou annulé</span>'}<span class="sub">${esc(h.campagne_nom)}${h.observations ? ` · ${esc(h.observations)}` : ''}${h.motif ? ` · ${esc(h.motif)}` : ''}</span></td><td class="r muted small" style="padding-right:18px">${esc(fmtDateTime(h.created_at))}${h.technicien ? `<span class="sub">${esc(h.technicien)}</span>` : ''}</td></tr>`).join('')}</tbody></table></details>` : ''}
    </div>
    ${panel ? '' : `<div class="nx-savebar">${saveBtn('save2')}</div>`}`;

  const form = el.querySelector('#verif');
  let present = 'present';
  let etat = etatInit;
  const fields = [...el.querySelectorAll('.nx-field')];
  function refresh() {
    let diffs = 0;
    for (const fd of fields) {
      const k = fd.dataset.k;
      const v = fd.querySelector('input').value;
      const a = ref(k);
      const same = norm(v, k) === norm(a, k);
      fd.classList.toggle('diff', !same);
      fd.querySelector('.cmp').innerHTML = same ? (a ? `<span class="nx-same" data-tip="Identique à GLPI">${icon('check')}</span>` : '') : `<span class="nx-pill k-warn">${!a ? 'nouveau' : !norm(v) ? 'effacé' : 'écart'}</span>`;
      if (!same) diffs++;
    }
    const p = present === 'present';
    el.querySelector('#b-cmp').hidden = !p;
    el.querySelector('#q-etat').hidden = !p;
    el.querySelector('#q-motif').hidden = p;
    const res = !p ? present : diffs ? 'ecart' : 'conforme';
    const label = {
      conforme: 'Enregistrer : conforme',
      ecart: `Enregistrer : écart (${fmtNum(diffs)} champ${diffs > 1 ? 's' : ''})`,
      introuvable: 'Enregistrer : introuvable',
      non_accessible: 'Enregistrer : non accessible',
      reporte: 'Enregistrer : à revoir plus tard',
    }[res];
    el.querySelectorAll('.nx-save').forEach((b) => {
      b.querySelector('.sv-l').textContent = label;
      b.classList.toggle('is-warn', res === 'ecart');
      b.classList.toggle('is-bad', res === 'introuvable');
      b.classList.toggle('is-off', res === 'non_accessible' || res === 'reporte');
    });
  }
  const choose = (groupEl, value, set) => {
    groupEl.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === value)));
    set(value);
    refresh();
  };
  el.querySelector('#present').addEventListener('click', (ev) => { const b = ev.target.closest('[data-v]'); if (b) choose(el.querySelector('#present'), b.dataset.v, (v) => { present = v; }); });
  el.querySelector('#etat').addEventListener('click', (ev) => { const b = ev.target.closest('[data-v]'); if (b) choose(el.querySelector('#etat'), b.dataset.v, (v) => { etat = v; }); });
  form.addEventListener('input', refresh);
  el.querySelector('#plus').addEventListener('click', (ev) => { const t = el.querySelector('#autres'); t.hidden = !t.hidden; ev.currentTarget.setAttribute('aria-expanded', String(!t.hidden)); });
  el.querySelector('#fd-x')?.addEventListener('click', () => panel.close());
  // Décisions sur les écarts du dernier contrôle : la page est rechargée après chaque décision.
  const recharger = () => (panel ? (panel.changed(), panel.reload()) : navigate(location.hash.slice(1)));
  const decider = (fn, msg) => withName(async () => {
    try { await fn(); toast(msg); recharger(); } catch (err) { showError(err); }
  });
  el.querySelectorAll('#ecarts [data-dec]').forEach((b) => b.addEventListener('click', async () => {
    const x = dernier.ecarts.find((y) => y.champ === b.dataset.champ);
    if (b.dataset.dec === 'corriger') {
      const ok = await confirmDialog({ title: 'Corriger la fiche', message: `<p>${esc(x.libelle)} : « ${esc(x.attendu ?? 'vide')} » devient « ${esc(x.constate ?? 'vide')} » dans la fiche. La modification est tracée dans son historique.</p>`, confirmLabel: 'Corriger la fiche' });
      if (!ok) return;
    }
    decider(() => api.post(`/inventaire/controles/${dernier.id}/ecarts`, { champ: x.champ, decision: b.dataset.dec }),
      b.dataset.dec === 'corriger' ? `${x.libelle} : fiche corrigée.` : `${x.libelle} : information maintenue.`);
  }));
  el.querySelector('#ec-resolve')?.addEventListener('click', () => decider(() => api.post(`/inventaire/controles/${dernier.id}/resoudre`, { resolu: true }), 'Écarts marqués comme résolus.'));
  el.querySelector('#ec-reopen')?.addEventListener('click', () => decider(() => api.post(`/inventaire/controles/${dernier.id}/resoudre`, { resolu: false }), 'Écarts rouverts.'));
  el.querySelector('#undo-last')?.addEventListener('click', () => withName(() => annulerControle(dernier.id, nameOf(e), () => (panel ? (panel.changed(), panel.reload()) : navigate(location.hash.slice(1))))));
  let sending = false;
  const send = () => withName(async () => {
    if (sending || !enCours) return;
    sending = true;
    el.querySelectorAll('#save, #save2').forEach((b) => { b.disabled = true; });
    const body = { equipement_id: e.id, observations: el.querySelector('#obs').value.trim(), zone: { sort: z.sort || 'site', site: z.lieu ? (z.lieu === '~' ? VIDE : z.lieu) : undefined } };
    if (present === 'present') {
      body.resultat = 'conforme';
      body.constate = Object.fromEntries([...CHAMPS, ...AUTRES].map(([k]) => [k, form.querySelector(`[name="${k}"]`).value.trim()]));
      if (etat) body.etat_constate = etat;
    } else {
      body.resultat = present;
      body.motif = el.querySelector('#motif').value.trim();
    }
    try {
      const res = await api.post(`/inventaire/campagnes/${open.id}/controles`, body);
      const nom = nameOf(e);
      toast(`${nom} : ${(ST[res.statut]?.[0] || res.statut).toLowerCase()}.`, 'ok', [], {
        label: 'Annuler',
        run: () => annulerControle(res.controle.id, nom, () => { if (panel) panel.changed(); else if (location.hash.slice(1).startsWith('/inventaire/liste')) navigate(location.hash.slice(1)); }),
      });
      const enchainer = el.querySelector('#chain')?.checked;
      if (panel) { panel.saved(e.id, enchainer); return; }
      if (enchainer && res.suivant) { navigate(`/inventaire/fiche/${res.suivant.id}`); return; }
      ssSet('inv-just', String(e.id));
      navigate(retour);
    } catch (err) {
      sending = false;
      el.querySelectorAll('#save, #save2').forEach((b) => { b.disabled = false; });
      showError(err);
    }
  });
  el.querySelector('#chain')?.addEventListener('change', (ev) => { try { localStorage.setItem('nx-enchainer', ev.target.checked ? '1' : '0'); } catch { /* facultatif */ } });
  form.addEventListener('submit', (ev) => { ev.preventDefault(); send(); });
  const onKey = (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); send(); }
    if (ev.key === 'Escape' && !document.querySelector('.modal-wrap') && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) { if (panel) panel.close(); else navigate(retour); }
  };
  document.addEventListener('keydown', onKey);
  refresh();
  if (!auteur()) toast('Indiquez votre nom : menu NexIT en haut à gauche, puis « Votre nom ».', 'warn');
  return () => document.removeEventListener('keydown', onKey);
}

/** Remplace l'affichage d'un <select> par un bouton et une liste déroulante ; le select reste la source. */
function fancySelect(sel, label) {
  const wrap = sel.parentElement;
  wrap.classList.add('nx-dd');
  sel.hidden = true;
  sel.tabIndex = -1;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'dd-btn';
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  const list = document.createElement('div');
  list.className = 'dd-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);
  list.hidden = true;
  wrap.append(btn, list);
  const paint = () => {
    const cur = sel.options[sel.selectedIndex];
    btn.innerHTML = `<span class="pk">${esc(label)}</span><b>${esc(cur ? cur.textContent : '')}</b>${icon('down')}`;
    list.innerHTML = [...sel.options].map((o, i) => `<button type="button" role="option" class="dd-opt${i === sel.selectedIndex ? ' on' : ''}" aria-selected="${i === sel.selectedIndex}" data-v="${esc(o.value)}"><span>${esc(o.textContent)}</span>${i === sel.selectedIndex ? icon('check') : ''}</button>`).join('');
  };
  const open = (on) => {
    list.hidden = !on;
    wrap.classList.toggle('open', on);
    btn.setAttribute('aria-expanded', String(on));
    if (on) (list.querySelector('.on') || list.querySelector('.dd-opt'))?.focus();
  };
  btn.addEventListener('click', () => open(list.hidden));
  btn.addEventListener('keydown', (ev) => { if (ev.key === 'ArrowDown') { ev.preventDefault(); open(true); } });
  list.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-v]');
    if (!b) return;
    open(false);
    btn.focus();
    if (sel.value === b.dataset.v) return;
    sel.value = b.dataset.v;
    paint();
    sel.dispatchEvent(new Event('change'));
  });
  list.addEventListener('keydown', (ev) => {
    const opts = [...list.querySelectorAll('.dd-opt')];
    const i = opts.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); opts[Math.min(opts.length - 1, i + 1)]?.focus(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); opts[Math.max(0, i - 1)]?.focus(); }
    else if (ev.key === 'Escape' || ev.key === 'Tab') { open(false); if (ev.key === 'Escape') btn.focus(); }
  });
  document.addEventListener('mousedown', (ev) => { if (wrap.isConnected && !list.hidden && !wrap.contains(ev.target)) open(false); });
  new MutationObserver(paint).observe(sel, { childList: true, subtree: true });
  paint();
}
