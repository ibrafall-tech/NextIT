// Inventaire physique : le poste de travail du recensement sur le terrain.
// Campagnes, tableau de bord, liste de travail + fiche de contrôle, écarts, introuvables, découvertes, rapport.
// Le statut d'inventaire ne change que par une action explicite ; la fiche du Parc n'est jamais modifiée en silence.
import { api, qs, auteur } from '../api.js';
import { esc, icon, fmtNum, fmtDate, fmtDateTime, toast, showError, confirmDialog, modal, emptyState, debounce, materiel, led, menu, fieldHtml, showFieldErrors, clearFieldError } from '../ui.js';
import { navigate, replaceHash, paintProfile } from '../app.js';

const ST = { a_inventorier: 'À inventorier', conforme: 'Conforme', ecart: 'Avec écart', introuvable: 'Introuvable', non_accessible: 'Non accessible', reporte: 'Reporté' };
const ST_LONG = { ...ST, conforme: 'Inventorié conforme', ecart: 'Inventorié avec écart' };
const SIT = { production: 'En production', panne: 'En panne', reparation: 'En réparation', stock: 'En stock', reforme: 'Réformé', inconnu: 'Non renseignée' };
const CAMP = { preparation: 'En préparation', en_cours: 'En cours', en_pause: 'En pause', terminee: 'Terminée' };
const FIELD_LABEL = {
  num_serie: 'N° de série', num_inventaire: "N° d'inventaire", type_equipement: 'Type', marque: 'Marque', modele: 'Modèle', nom_hote: "Nom d'hôte",
  site: 'Site', emplacement: 'Emplacement', service: 'Service', utilisateur: 'Utilisateur', statut: 'Statut', etat: 'État',
};
const MONO = new Set(['num_serie', 'num_inventaire', 'nom_hote']);

const stTag = (k) => `<span class="ist ist-${k}">${esc(ST[k] || k)}</span>`;
const sitTag = (s) => `<span class="sit-tag">${led(s)}${esc(SIT[s] || SIT.inconnu)}</span>`;
const nameOf = (e) => e.nom_hote || e.num_inventaire || e.num_serie || materiel(e.marque, e.modele) || `Fiche ${e.id}`;
const subOf = (e) => [e.type_equipement, materiel(e.marque, e.modele)].filter(Boolean).join(' · ');
const whereOf = (e) => [e.site, e.emplacement].filter(Boolean).join(' · ');
const norm = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const pct = (n) => `${fmtNum(n, { maximumFractionDigits: 1 })} %`;
const today = () => new Date().toISOString().slice(0, 10);

/** Zone de travail du technicien (site, catégorie…), retenue d'une session à l'autre sur ce poste. */
const ZONE_KEYS = ['site', 'famille', 'type_equipement', 'service', 'utilisateur', 'situation', 'statut', 'sort'];
function loadZone() {
  try { return JSON.parse(localStorage.getItem('inv-zone') || '{}') || {}; } catch { return {}; }
}
function saveZone(z) {
  try { localStorage.setItem('inv-zone', JSON.stringify(Object.fromEntries(ZONE_KEYS.filter((k) => z[k]).map((k) => [k, z[k]])))); } catch { /* préférence facultative */ }
}

/** Barre d'avancement : conformes, écarts, introuvables, puis le reste à faire. */
function progressBar(c) {
  if (!c.total) return '<div class="inv-bar"></div>';
  const w = (n) => `${(n / c.total) * 100}%`;
  return `<div class="inv-bar" role="img" aria-label="${esc(pct(c.progression))} traités"><i class="b-ok" style="width:${w(c.conforme)}"></i><i class="b-ecart" style="width:${w(c.ecart)}"></i><i class="b-introuvable" style="width:${w(c.introuvable)}"></i></div>`;
}

const PAGES = [
  ['tableau', "Vue d'ensemble", '', 'home'],
  ['travail', 'À inventorier', '/travail', 'scan'],
  ['inventories', 'Inventoriés', '/inventories', 'check'],
  ['ecarts', 'Écarts', '/ecarts', 'flag'],
  ['introuvables', 'Introuvables', '/introuvables', 'search'],
  ['decouverts', 'Découverts', '/decouverts', 'sparkle'],
  ['campagnes', 'Campagnes', '/campagnes', 'calendar'],
];

export async function render({ el, params, query, meta }) {
  const page = params.page || 'tableau';
  const camps = await api.get('/inventaire/campagnes');
  const campId = Number(query.campagne) || camps.courante;
  const ctx = { el, meta, query, camps, page, cleanups: [] };
  const withCamp = (path, extra = {}) => `${path}${qs({ ...(query.campagne ? { campagne: query.campagne } : {}), ...extra })}`;
  ctx.link = withCamp;
  ctx.camp = campId ? await api.get(`/inventaire/campagnes/${campId}`) : null;

  // Même cadre que les autres pages de NexIT : en-tête de page, onglets de section, contenu.
  el.innerHTML = `${bar(ctx)}${ctx.camp ? banner(ctx) : ''}<div id="inv-page"></div>`;
  wireHeader(ctx);
  const host = el.querySelector('#inv-page');
  if (!ctx.camp) {
    if (page === 'campagnes') await pageCampagnes(ctx, host);
    else renderWelcome(ctx, host);
    return cleanup(ctx);
  }
  const pages = { tableau: pageTableau, travail: pageTravail, inventories: pageInventories, ecarts: pageEcarts, introuvables: pageIntrouvables, decouverts: pageDecouverts, campagnes: pageCampagnes, rapport: pageRapport };
  await (pages[page] || pageTableau)(ctx, host);
  return cleanup(ctx);
}

const cleanup = (ctx) => () => ctx.cleanups.forEach((f) => f());

// ------------------------------------------------------------------ En-tête de page et onglets (composants communs)
function bar(ctx) {
  const c = ctx.camp;
  const who = auteur();
  const initials = who ? who.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() : '';
  const whoBtn = `<button class="ih-who ${who ? '' : 'missing'}" id="inv-who" type="button" data-tip="${who ? `Technicien : ${esc(who)} (cliquer pour changer)` : 'Indiquer le technicien enregistré avec chaque contrôle'}">${who ? `<span class="ih-av">${esc(initials)}</span><span class="ih-name">${esc(who)}</span>` : `${icon('user')}<span class="ih-name">Technicien ?</span>`}</button>`;
  if (!c) return `<div id="inv-top"><div class="page-head"><h1>Inventaire physique</h1><div class="actions">${whoBtn}</div></div></div>`;
  const k = c.compteurs;
  // Compteurs d'onglets : seulement là où ils aident à décider (pas de doublon avec l'avancement).
  const n = { travail: k.restants, ecarts: c.ecarts_a_traiter, introuvables: k.introuvable, decouverts: c.decouverts };
  const main = c.statut === 'preparation' ? `<button class="btn primary" data-statut="demarrer">${icon('play')}Démarrer</button>`
    : c.statut === 'en_pause' ? `<button class="btn primary" data-statut="reprendre">${icon('play')}Reprendre</button>` : '';
  return `<div id="inv-top">
    <div class="ih">
      <div class="ih-title"><span class="ih-kicker">Inventaire physique</span>
        <div class="ih-line"><h1 title="${esc(c.nom)}">${esc(c.nom)}</h1><span class="camp-st cs-${c.statut}">${esc(CAMP[c.statut])}</span></div></div>
      <div class="ih-prog" data-tip="${fmtNum(k.conforme)} conformes · ${fmtNum(k.ecart)} avec écart · ${fmtNum(k.introuvable)} introuvables"><strong>${esc(pct(k.progression))}</strong><div>${progressBar(k)}<small>${fmtNum(k.traites)} / ${fmtNum(k.total)} traités</small></div></div>
      ${whoBtn}
      ${main}
      <button class="btn" id="inv-more" type="button" aria-haspopup="menu">Actions ${icon('down')}</button>
    </div>
    <nav class="tabs tabs-ic mb" aria-label="Inventaire physique">${PAGES.map(([key, l, p, ic]) => `<a href="#${ctx.link(`/inventaire${p}`)}" class="${key === ctx.page ? 'on' : ''}" ${key === ctx.page ? 'aria-current="page"' : ''}>${icon(ic)}${esc(l)}${n[key] ? ` <span class="tab-n">${fmtNum(n[key])}</span>` : ''}</a>`).join('')}</nav>
  </div>`;
}

function banner(ctx) {
  const c = ctx.camp;
  if (c.statut === 'en_pause') return '<div class="note warn mb"><strong>Campagne en pause</strong>Reprenez-la pour enregistrer de nouveaux contrôles.</div>';
  if (c.statut === 'terminee') return `<div class="note mb"><strong>Campagne terminée le ${esc(fmtDate(c.terminee_le))}</strong>Ses résultats sont conservés en consultation.</div>`;
  if (c.statut === 'preparation') return `<div class="note mb"><strong>Campagne en préparation</strong>${fmtNum(c.compteurs.total)} équipements dans le périmètre : démarrez-la pour commencer le recensement.</div>`;
  return '';
}

function wireHeader(ctx) {
  const top = ctx.el.querySelector('#inv-top');
  const c = ctx.camp;
  top.querySelector('#inv-who').addEventListener('click', () => askTechnicien(ctx));
  if (!c) return;
  top.querySelectorAll('[data-statut]').forEach((b) => b.addEventListener('click', () => changeStatut(ctx, b.dataset.statut)));
  // Toutes les actions secondaires de la campagne dans un seul menu.
  top.querySelector('#inv-more').addEventListener('click', (ev) => {
    const anchor = ev.currentTarget;
    const items = [
      { label: 'Exporter le bilan (Excel)', icon: 'download', action: () => download(c, 'export.xlsx') },
      { label: 'Exporter une liste (CSV)…', icon: 'list', action: () => setTimeout(() => exportMenu(anchor, c), 0) },
      { label: 'Rapport imprimable', icon: 'print', action: () => navigate(ctx.link('/inventaire/rapport')) },
    ];
    if (c.statut === 'en_cours') items.push({ label: 'Mettre en pause', icon: 'clock', action: () => changeStatut(ctx, 'pause') });
    if (c.statut !== 'terminee') items.push({ label: 'Modifier la campagne', icon: 'edit', action: () => campagneModal(ctx, c) });
    if (c.statut === 'en_cours' || c.statut === 'en_pause') items.push({ label: 'Terminer la campagne', icon: 'check', action: () => changeStatut(ctx, 'terminer') });
    items.push({ label: 'Changer de campagne', icon: 'layers', action: () => navigate('/inventaire/campagnes') });
    menu(anchor, items);
  });
}

async function download(c, path) {
  try { const r = await api.download(`/inventaire/campagnes/${c.id}/${path}`); toast(`Fichier enregistré : ${r.name}`); } catch (err) { showError(err); }
}

/** Nom du technicien (celui de Réglages) : demandé dans une petite fenêtre, pas dans la page. */
function askTechnicien(ctx, after) {
  const dlg = modal({
    title: 'Qui réalise l\'inventaire ?',
    body: `<p class="muted small mb">Ce nom est enregistré avec chaque contrôle. C'est le même que dans Réglages.</p><form id="who-form"><label class="field">Votre nom<input id="who-name" maxlength="80" value="${esc(auteur())}" autocomplete="name"></label></form>`,
    footer: '<button class="btn" data-close>Annuler</button><button class="btn primary" id="who-ok">Enregistrer</button>',
  });
  const save = () => {
    const v = dlg.el.querySelector('#who-name').value.trim();
    if (!v) { dlg.el.querySelector('#who-name').focus(); return; }
    try { localStorage.setItem('auteur', v); } catch { /* stockage indisponible */ }
    paintProfile();
    dlg.close();
    const b = ctx.el.querySelector('#inv-who');
    if (b) refreshHeader(ctx);
    toast(`Contrôles enregistrés au nom de ${v}.`);
    after?.();
  };
  dlg.el.querySelector('#who-ok').addEventListener('click', save);
  dlg.el.querySelector('#who-form').addEventListener('submit', (ev) => { ev.preventDefault(); save(); });
}

async function changeStatut(ctx, action) {
  const c = ctx.camp;
  if (action === 'terminer') {
    const ok = await confirmDialog({
      title: 'Terminer la campagne',
      message: `<p>« ${esc(c.nom)} » sera close : ses résultats (${fmtNum(c.compteurs.inventories)} inventoriés, ${fmtNum(c.compteurs.introuvable)} introuvables, ${fmtNum(c.compteurs.restants)} restants) sont figés et conservés.</p><p class="muted small">Plus aucun contrôle ne pourra y être ajouté. Les écarts restent traitables.</p>`,
      confirmLabel: 'Terminer la campagne',
    });
    if (!ok) return;
  }
  try {
    await api.post(`/inventaire/campagnes/${c.id}/statut/${action}`);
    toast({ demarrer: 'Campagne démarrée.', pause: 'Campagne en pause.', reprendre: 'Campagne reprise.', terminer: 'Campagne terminée : résultats conservés.' }[action]);
    navigate(ctx.link(`/inventaire${action === 'demarrer' ? '/travail' : ''}`));
  } catch (err) { showError(err); }
}

function exportMenu(anchor, c) {
  const dl = (path) => () => download(c, path);
  menu(anchor, [
    { label: 'Bilan (CSV)', icon: 'list', action: dl('export.csv?liste=bilan') },
    { label: 'Inventoriés', icon: 'list', action: dl('export.csv?liste=inventories') },
    { label: 'Restant à inventorier', icon: 'list', action: dl('export.csv?liste=restants') },
    { label: 'Introuvables', icon: 'list', action: dl('export.csv?liste=introuvables') },
    { label: 'Écarts constatés', icon: 'list', action: dl('export.csv?liste=ecarts') },
    { label: 'Découverts, pour GLPI', icon: 'list', action: dl('export.csv?liste=decouverts') },
    { label: 'Avancement par site', icon: 'list', action: dl('export.csv?liste=sites') },
    { label: 'Avancement par catégorie', icon: 'list', action: dl('export.csv?liste=categories') },
  ]);
}

/** Création ou modification d'une campagne : nom, dates, périmètre (sites, catégories, types). */
function campagneModal(ctx, camp) {
  const { meta } = ctx;
  const creating = !camp;
  const p = camp?.perimetre || { sites: [], familles: [], types: [], reformes: false };
  const box = (name, value, label, checked) => `<label class="chk"><input type="checkbox" name="${name}" value="${esc(value)}" ${checked ? 'checked' : ''}><span>${esc(label)}</span></label>`;
  const first = !ctx.camps.items.length;
  const dlg = modal({
    title: creating ? 'Nouvelle campagne d\'inventaire' : 'Modifier la campagne',
    body: `<form class="form-grid" novalidate>
      ${fieldHtml({ name: 'nom', label: 'Nom', required: true, wide: true, control: `<input name="nom" maxlength="120" value="${esc(camp?.nom || (first ? 'Recensement initial du parc informatique' : ''))}">` })}
      ${fieldHtml({ name: 'date_debut', label: 'Début', required: true, control: `<input type="date" name="date_debut" value="${esc(camp?.date_debut || today())}">` })}
      ${fieldHtml({ name: 'date_fin', label: 'Fin prévue', hint: 'Facultative', control: `<input type="date" name="date_fin" value="${esc(camp?.date_fin || '')}">` })}
      <fieldset class="wide perim"><legend>Sites <span class="muted small">aucun coché = tous</span></legend><div class="chk-grid">${(meta.listes.site || []).map((s) => box('sites', s, s, p.sites.includes(s))).join('') || '<span class="muted small">Aucun site défini.</span>'}</div></fieldset>
      <fieldset class="wide perim"><legend>Catégories <span class="muted small">aucune cochée = toutes</span></legend><div class="chk-grid">${meta.familles.filter((f) => f.actif !== false).map((f) => box('familles', f.cle, f.libelle, p.familles.includes(f.cle))).join('')}</div></fieldset>
      <fieldset class="wide perim"><legend>Types <span class="muted small">facultatif, pour un périmètre plus fin</span></legend><div class="chk-grid" id="types-box"></div></fieldset>
      <label class="chk wide"><input type="checkbox" name="reformes" ${p.reformes ? 'checked' : ''}><span>Inclure les équipements réformés <span class="muted small">(cédés, perdus, au rebut : exclus par défaut)</span></span></label>
      ${fieldHtml({ name: 'observations', label: 'Observations', wide: true, control: `<textarea name="observations" rows="2" maxlength="1000">${esc(camp?.observations || '')}</textarea>` })}
    </form>`,
    footer: `<button class="btn" data-close>Annuler</button>${creating ? '<button class="btn" data-go="0">Créer</button><button class="btn primary" data-go="1">Créer et démarrer</button>' : '<button class="btn primary" data-go="0">Enregistrer</button>'}`,
  });
  dlg.el.querySelector('.modal').classList.add('wide');
  const form = dlg.el.querySelector('form');
  const paintTypes = () => {
    const fams = [...form.querySelectorAll('[name=familles]:checked')].map((i) => i.value);
    const keep = new Set([...form.querySelectorAll('[name=types]:checked')].map((i) => i.value).concat(form.dataset.init ? [] : p.types));
    form.dataset.init = '1';
    const types = meta.types.filter((t) => t.actif !== false && (!fams.length || fams.includes(t.famille)));
    form.querySelector('#types-box').innerHTML = types.map((t) => box('types', t.type, t.type, keep.has(t.type))).join('') || '<span class="muted small">Aucun type.</span>';
  };
  paintTypes();
  form.addEventListener('change', (ev) => { if (ev.target.name === 'familles') paintTypes(); });
  form.addEventListener('input', (ev) => clearFieldError(ev.target));
  dlg.el.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', async () => {
    const vals = (n) => [...form.querySelectorAll(`[name=${n}]:checked`)].map((i) => i.value);
    const body = {
      nom: form.nom.value.trim(), date_debut: form.date_debut.value, date_fin: form.date_fin.value || null, observations: form.observations.value.trim() || null,
      perimetre: { sites: vals('sites'), familles: vals('familles'), types: vals('types'), reformes: form.reformes.checked },
    };
    b.disabled = true;
    try {
      const r = creating ? await api.post('/inventaire/campagnes', { ...body, demarrer: b.dataset.go === '1' }) : await api.put(`/inventaire/campagnes/${camp.id}`, body);
      dlg.close();
      toast(creating ? `Campagne créée : ${fmtNum(r.compteurs.total)} équipements à inventorier.` : 'Campagne modifiée.');
      navigate(`/inventaire${creating && b.dataset.go === '1' ? '/travail' : ''}${qs({ campagne: r.id })}`);
    } catch (err) {
      b.disabled = false;
      if (!showFieldErrors(form, err)) showError(err);
    }
  }));
}

function renderWelcome(ctx, host) {
  host.innerHTML = `<div class="inv-hello">
    <div class="panel inv-hello-card">
      <span class="inv-hello-ic">${icon('scan')}</span>
      <h2>Recenser le parc sur le terrain</h2>
      <p>Retrouvez chaque équipement, site par site. Chaque contrôle est confirmé explicitement, chaque écart est noté, rien n'est modifié dans le Parc sans votre décision.</p>
      <ol class="inv-steps"><li><b>1</b>Lancez une campagne : tout le périmètre part « À inventorier ».</li><li><b>2</b>Scannez ou recherchez un équipement, vérifiez, confirmez.</li><li><b>3</b>Suivez l'avancement, traitez les écarts, exportez le bilan.</li></ol>
      <button class="btn primary lg" id="hello-go">${icon('play')}Lancer le recensement initial</button>
    </div></div>`;
  host.querySelector('#hello-go').addEventListener('click', () => campagneModal(ctx, null));
}

// ------------------------------------------------------------------ Tableau de bord
const AXES = [['par_site', 'Site'], ['par_famille', 'Catégorie'], ['par_type', 'Type'], ['par_service', 'Service']];
const AXE_PARAM = { par_site: 'site', par_famille: 'famille', par_type: 'type_equipement', par_service: 'service' };

async function pageTableau(ctx, host) {
  const c = ctx.camp;
  const k = c.compteurs;
  let axe = 'par_site';
  try { axe = localStorage.getItem('inv-axe') || axe; } catch { /* facultatif */ }
  // Chaque indicateur : une icône et une couleur douce, selon son sens (bleu : général, orange : écart, rouge : problème).
  const cell = (n, label, href, extra = '', cls = '', ic = 'layers') => `<a class="sum-cell ${cls}" href="#${ctx.link(href)}"><span class="sum-ic">${icon(ic)}</span><span class="sum-txt"><b>${fmtNum(n)}</b><span>${esc(label)}</span>${extra ? `<small>${extra}</small>` : ''}</span></a>`;
  const dontRest = [k.reporte ? `${fmtNum(k.reporte)} reporté${k.reporte > 1 ? 's' : ''}` : '', k.non_accessible ? `${fmtNum(k.non_accessible)} non accessible${k.non_accessible > 1 ? 's' : ''}` : ''].filter(Boolean).join(', ');
  const dup = c.doublons.fiches_exactes || c.doublons.fiches_conflits;
  // Activité : derniers contrôles (recensés et anomalies), sans doublon, du plus récent au plus ancien.
  const seen = new Set();
  const feed = [...c.derniers, ...c.anomalies].filter((e) => !seen.has(e.id) && seen.add(e.id))
    .sort((a, b) => String(b.controle?.created_at).localeCompare(String(a.controle?.created_at))).slice(0, 8);
  const TODO = { a_inventorier: ['à inventorier', 'à inventorier'], reporte: ['contrôle reporté', 'contrôles reportés'], non_accessible: ['non accessible', 'non accessibles'], ecarts: ['écart à traiter', 'écarts à traiter'], introuvable: ['introuvable à rechercher', 'introuvables à rechercher'], decouvertes: ['découverte à créer au Parc', 'découvertes à créer au Parc'] };
  host.innerHTML = `
    ${c.statut === 'en_cours' ? `<form class="inv-scanbar compact" id="scan-form"><span class="scan-ic">${icon('scan')}</span><input id="scan-q" type="search" autocomplete="off" placeholder="Rechercher un équipement : N° d'inventaire, N° de série ou nom d'hôte…" aria-label="Rechercher un équipement à inventorier"><button class="btn primary" type="submit">${icon('play')}Commencer</button></form>` : ''}
    <section class="panel inv-sum">
      <div class="sum-prog"><div class="sum-big"><strong>${esc(pct(k.progression))}</strong><span>${fmtNum(k.traites)} traité${k.traites > 1 ? 's' : ''} sur ${fmtNum(k.total)}</span></div>${progressBar(k)}
        <div class="sum-legend"><span><i class="b-ok"></i>${fmtNum(k.conforme)} conforme${k.conforme > 1 ? 's' : ''}</span><span><i class="b-ecart"></i>${fmtNum(k.ecart)} avec écart</span><span><i class="b-introuvable"></i>${fmtNum(k.introuvable)} introuvable${k.introuvable > 1 ? 's' : ''}</span></div></div>
      ${cell(k.restants, k.restants > 1 ? 'restants' : 'restant', '/inventaire/travail', dontRest ? `dont ${dontRest}` : '', 'c-rest', 'clock')}
      ${cell(k.inventories, k.inventories > 1 ? 'inventoriés' : 'inventorié', '/inventaire/inventories', k.conforme ? `${fmtNum(k.conforme)} conforme${k.conforme > 1 ? 's' : ''}` : '', 'c-done', 'check')}
      ${cell(k.ecart, 'avec écart', '/inventaire/ecarts', c.ecarts_a_traiter ? `${fmtNum(c.ecarts_a_traiter)} à traiter` : '', 'c-ecart', 'flag')}
      ${cell(k.introuvable, k.introuvable > 1 ? 'introuvables' : 'introuvable', '/inventaire/introuvables', '', 'c-introuvable', 'search')}
      ${cell(c.decouverts, c.decouverts > 1 ? 'découverts' : 'découvert', '/inventaire/decouverts', '', 'c-new', 'sparkle')}
    </section>
    ${dup ? `<details class="sum-info"><summary>${icon('link')}${fmtNum(c.doublons.fiches_exactes + c.doublons.fiches_conflits)} fiches en doublon ou en conflit : à vérifier sur place</summary><p>${fmtNum(k.total)} fiches ne font pas forcément ${fmtNum(k.total)} équipements. ${c.doublons.fiches_exactes ? `${fmtNum(c.doublons.fiches_exactes)} fiches forment ${fmtNum(c.doublons.groupes_exacts)} groupes de doublons exacts` : ''}${c.doublons.fiches_exactes && c.doublons.fiches_conflits ? ', ' : ''}${c.doublons.fiches_conflits ? `${fmtNum(c.doublons.fiches_conflits)} sont en conflit d'identifiants` : ''}. Lors du contrôle, la fiche signale les autres fiches du groupe : confirmez celle qui correspond à l'équipement présent. Rien n'est fusionné.</p></details>` : ''}
    <div class="inv-dash">
      <section class="panel"><div class="panel-head"><h2>Avancement</h2><div class="seg small" id="axes">${AXES.map(([k2, l]) => `<button data-axe="${k2}" class="${k2 === axe ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="panel-body" id="axe-body"></div></section>
      <section class="panel inv-activity">
        <div class="panel-head"><h2>Reste à faire</h2></div>
        <div class="panel-body">${c.a_faire.length ? `<ul class="todo">${c.a_faire.map((x) => `<li><a href="#${ctx.link(x.lien)}"><b>${fmtNum(x.n)}</b><span>${esc(TODO[x.cle]?.[x.n > 1 ? 1 : 0] || x.libelle)}</span>${icon('right')}</a></li>`).join('')}</ul>` : '<p class="muted small">Tout est traité.</p>'}</div>
        <div class="panel-head sep"><h2>Derniers contrôles</h2></div>
        <div class="panel-body">${feed.length ? `<ul class="inv-feed">${feed.map((e) => `<li><a href="#${ctx.link('/inventaire/travail', { eq: e.id })}">${stTag(e.statut)}<span class="grow"><b>${esc(nameOf(e))}</b><small>${esc([materiel(e.marque, e.modele), whereOf(e)].filter(Boolean).join(' · '))}</small></span><time>${esc(fmtDateTime(e.controle?.created_at))}</time></a></li>`).join('')}</ul>` : '<p class="muted small">Aucun contrôle pour l\'instant.</p>'}</div>
      </section>
    </div>`;
  const paintAxe = () => {
    const rows = c[axe] || [];
    host.querySelector('#axe-body').innerHTML = rows.length ? `<div class="table-fit"><table class="data inv-axe"><thead><tr><th>${esc(AXES.find(([x]) => x === axe)[1])}</th><th>Avancement</th><th class="n">Inventoriés</th><th class="n">Écarts</th><th class="n">Introuvables</th><th class="n">Restants</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="link" data-val="${esc(r.cle ?? '__vide__')}" title="Inventorier cette zone"><td><b>${esc(r.libelle)}</b></td><td class="w-bar">${progressBar(r)}<span class="pc">${esc(pct(r.progression))}</span></td><td class="n">${fmtNum(r.inventories)} / ${fmtNum(r.total)}</td><td class="n">${r.ecart ? fmtNum(r.ecart) : '—'}</td><td class="n">${r.introuvable ? fmtNum(r.introuvable) : '—'}</td><td class="n"><b>${fmtNum(r.restants)}</b></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">Aucun équipement dans le périmètre.</p>';
  };
  paintAxe();
  host.querySelector('#axes').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-axe]');
    if (!b) return;
    axe = b.dataset.axe;
    try { localStorage.setItem('inv-axe', axe); } catch { /* facultatif */ }
    host.querySelectorAll('[data-axe]').forEach((x) => x.classList.toggle('on', x === b));
    paintAxe();
  });
  host.querySelector('#axe-body').addEventListener('click', (ev) => {
    const tr = ev.target.closest('[data-val]');
    if (!tr) return;
    saveZone({ ...loadZone(), site: '', famille: '', type_equipement: '', service: '', [AXE_PARAM[axe]]: tr.dataset.val });
    navigate(ctx.link('/inventaire/travail'));
  });
  const form = host.querySelector('#scan-form');
  if (form) {
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const q = host.querySelector('#scan-q').value.trim();
      navigate(ctx.link('/inventaire/travail', q ? { scan: q } : {}));
    });
    host.querySelector('#scan-q').focus();
  }
}

// ------------------------------------------------------------------ Poste de travail : liste + fiche de contrôle
async function pageTravail(ctx, host) {
  const { meta, camp } = ctx;
  const q = ctx.query;
  const zone = { statut: 'a_faire', sort: 'nom', ...loadZone() };
  for (const k of ZONE_KEYS) if (q[k] !== undefined) zone[k] = q[k];
  const editable = camp.statut === 'en_cours';
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`;
  const STATUT_CHIPS = [['a_faire', 'À faire'], ['a_inventorier', 'Jamais contrôlés'], ['reporte', 'Reportés'], ['non_accessible', 'Non accessibles'], ['tous', 'Tous']];
  host.innerHTML = `
    <div class="ws">
      <div class="ws-bar">
        <form class="inv-scanbar compact" id="ws-form"><span class="scan-ic">${icon('scan')}</span><input id="ws-q" type="search" autocomplete="off" placeholder="Rechercher : N° d'inventaire, N° de série ou nom d'hôte…" aria-label="Scanner ou rechercher un équipement"><kbd>Entrée</kbd></form>
        <div class="ws-filters">
          <select data-z="site" aria-label="Site">${opt('', 'Tous les sites', zone.site)}${(meta.listes.site || []).map((s) => opt(s, s, zone.site)).join('')}${opt('__vide__', 'Site non renseigné', zone.site)}</select>
          <select data-z="famille" aria-label="Catégorie">${opt('', 'Toutes catégories', zone.famille)}${meta.familles.map((f) => opt(f.cle, f.libelle, zone.famille)).join('')}</select>
          <select data-z="type_equipement" aria-label="Type"></select>
          <button class="btn sm" id="more-z" type="button" aria-expanded="false">${icon('list')}<span>Plus</span></button>
        </div>
        <div class="ws-more-z" id="more-zone" hidden>
          <select data-z="service" aria-label="Service">${opt('', 'Tous les services', zone.service)}${(meta.listes.service || []).map((s) => opt(s, s, zone.service)).join('')}${opt('__vide__', 'Service non renseigné', zone.service)}</select>
          <input data-z="utilisateur" type="search" placeholder="Utilisateur" aria-label="Utilisateur" value="${esc(zone.utilisateur || '')}">
          <select data-z="situation" aria-label="Situation">${opt('', 'Toutes situations', zone.situation)}${Object.entries(SIT).filter(([k2]) => k2 !== 'inconnu').map(([k2, l]) => opt(k2, l, zone.situation)).join('')}</select>
          <button class="btn quiet sm" id="zone-reset" type="button">Effacer la zone</button>
        </div>
      </div>
      <div class="ws-split">
        <section class="panel ws-list">
          <div class="ws-list-head"><div class="seg small" id="st-chips">${STATUT_CHIPS.map(([k2, l]) => `<button data-st="${k2}" class="${zone.statut === k2 ? 'on' : ''}">${l}</button>`).join('')}</div><span class="muted small" id="ws-count"></span><select data-z="sort" aria-label="Tri">${opt('nom', 'Par emplacement', zone.sort)}${opt('type', 'Par type', zone.sort)}${opt('modele', 'Par modèle', zone.sort)}${opt('utilisateur', 'Par utilisateur', zone.sort)}${opt('date', 'Dernier contrôle', zone.sort)}</select></div>
          <div class="ws-bulk" id="ws-bulk" hidden><span id="bulk-n"></span><button class="btn sm" data-bulk="reporte">${icon('clock')}Reporter</button><button class="btn sm" data-bulk="non_accessible">${icon('lock')}Non accessibles</button><button class="btn sm quiet" data-bulk="none">Annuler</button></div>
          <div class="ws-rows" id="ws-rows" role="listbox" aria-label="Équipements"></div>
        </section>
        <section class="panel ws-sheet" id="sheet"></section>
      </div>
    </div>`;
  const rowsEl = host.querySelector('#ws-rows');
  const sheetEl = host.querySelector('#sheet');
  const typeSel = host.querySelector('[data-z=type_equipement]');
  const selected = new Set();
  let items = [];
  let total = 0;
  let page = 1;
  let current = null;
  let controller = null;

  const paintTypes = () => {
    const types = meta.types.filter((t) => t.actif !== false && (!zone.famille || t.famille === zone.famille)).map((t) => t.type);
    if (zone.type_equipement && !types.includes(zone.type_equipement) && zone.type_equipement !== '__vide__') zone.type_equipement = '';
    typeSel.innerHTML = opt('', 'Tous les types', zone.type_equipement) + types.map((t) => opt(t, t, zone.type_equipement)).join('') + opt('__vide__', 'Sans type', zone.type_equipement);
  };
  paintTypes();

  const listParams = (p = 1) => ({ ...Object.fromEntries(ZONE_KEYS.filter((k) => zone[k]).map((k) => [k, zone[k]])), q: host.querySelector('#ws-q').value.trim() || undefined, page: p, pageSize: 100 });

  function rowHtml(e) {
    const dup = e.doublons?.exacts ? '<span class="tag alert" data-tip="Même identifiant qu\'une autre fiche : vérifiez sur place">Doublon</span>' : e.doublons?.conflits ? '<span class="tag warn" data-tip="Identifiant partagé avec un autre équipement">Conflit</span>' : '';
    const second = [materiel(e.marque, e.modele) || e.type_equipement, whereOf(e), e.utilisateur].filter(Boolean).join(' · ');
    return `<div class="ws-row ${current === e.id ? 'on' : ''}" data-id="${e.id}" role="option" aria-selected="${current === e.id}">
      ${editable ? `<input type="checkbox" class="ws-cb" data-cb="${e.id}" ${selected.has(e.id) ? 'checked' : ''} aria-label="Sélectionner">` : ''}
      <div class="ws-main"><div class="ws-l1"><i class="sdot sd-${e.statut}" aria-hidden="true"></i><b title="${esc(nameOf(e))}">${esc(nameOf(e))}</b>${dup}${e.statut !== 'a_inventorier' ? stTag(e.statut) : ''}</div>
        <div class="ws-l2" title="${esc(second)}">${esc(second || '—')}</div></div>
      ${e.num_serie ? `<span class="ws-id mono" title="N° de série : ${esc(e.num_serie)}">${esc(e.num_serie)}</span>` : ''}</div>`;
  }

  function paintRows() {
    rowsEl.innerHTML = items.length
      ? items.map(rowHtml).join('') + (items.length < total ? `<button class="btn quiet ws-more" id="ws-more">Afficher plus (${fmtNum(total - items.length)} restants)</button>` : '')
      : emptyState(zone.statut === 'a_faire' ? 'Rien à faire dans cette zone' : 'Aucun équipement', zone.statut === 'a_faire' ? 'Tous les équipements de cette zone ont été traités. Changez de zone ou de filtre.' : 'Essayez d\'autres filtres.');
    host.querySelector('#ws-count').textContent = `${fmtNum(total)} équipement${total > 1 ? 's' : ''}`;
    paintBulk();
  }

  function paintBulk() {
    const bar = host.querySelector('#ws-bulk');
    bar.hidden = !selected.size;
    host.querySelector('#bulk-n').textContent = `${fmtNum(selected.size)} sélectionné${selected.size > 1 ? 's' : ''}`;
  }

  async function load(keep = false) {
    saveZone(zone);
    controller?.abort();
    controller = new AbortController();
    try {
      const d = await api.get(`/inventaire/campagnes/${camp.id}/equipements${qs(listParams(1))}`, { signal: controller.signal });
      items = d.items;
      total = d.total;
      page = 1;
      paintRows();
      if (!keep && !current && items[0] && !ctx.query.eq && !ctx.query.scan) openSheet(items[0].id, { focusSearch: false });
    } catch (err) { if (err.name !== 'AbortError') showError(err); }
  }

  async function more() {
    const d = await api.get(`/inventaire/campagnes/${camp.id}/equipements${qs(listParams(page + 1))}`);
    page++;
    items = items.concat(d.items);
    paintRows();
  }

  // --- Fiche de contrôle
  let sheetOpenedAt = 0;
  let saving = false;
  async function openSheet(id, { focusSearch = true } = {}) {
    current = Number(id);
    rowsEl.querySelectorAll('.ws-row').forEach((r) => { r.classList.toggle('on', Number(r.dataset.id) === current); r.setAttribute('aria-selected', String(Number(r.dataset.id) === current)); });
    rowsEl.querySelector(`.ws-row[data-id="${current}"]`)?.scrollIntoView({ block: 'nearest' });
    sheetEl.innerHTML = '<div class="skeleton"><i></i><i></i><i></i></div>';
    try {
      const f = await api.get(`/inventaire/campagnes/${camp.id}/equipements/${current}`);
      if (current !== f.fiche.id) return;
      paintSheet(f);
      sheetOpenedAt = Date.now();
      if (focusSearch) { const s = host.querySelector('#ws-q'); s.focus(); s.select(); }
    } catch (err) { sheetEl.innerHTML = `<div class="panel-body"><div class="note alert">${esc(err.message)}</div></div>`; }
  }

  function paintSheet(f) {
    const e = f.fiche;
    const last = f.historique.find((h) => h.campagne_id === camp.id && h.actif);
    const earlier = f.historique.filter((h) => h !== last);
    const listOf = { type_equipement: meta.listes.type_equipement, site: meta.listes.site, service: meta.listes.service, statut: meta.listes.statut, etat: meta.listes.etat };
    const valueOf = (k) => (k === 'statut' ? e.statut_parc : e[k]);
    const fact = (label, value, mono = false) => `<div class="vf"><small>${esc(label)}</small><b class="${mono ? 'mono' : ''}" title="${esc(value || '')}">${value ? esc(value) : '<span class="muted">—</span>'}</b></div>`;
    const others = [["Nom d'hôte", e.nom_hote, true], ['N° de commande', e.num_commande, true], ['Service', e.service], ['Adresse IP', e.adresse_ip, true], ['Adresse MAC', e.adresse_mac, true], ['Système', e.systeme_exploitation], ['Statut', e.statut_parc], ['État', e.etat], ['ID GLPI', e.glpi_id]].filter(([, v]) => v);
    const dup = f.groupes.map((g) => `<div class="vp-dup ${g.nature}">${icon('link')}<span><b>${g.nature === 'exact' ? 'Doublon' : 'Conflit'} :</b> ${esc(g.partages.map((p) => `${p.libelle} ${p.valeur}`).join(', '))}. Vérifiez la bonne fiche :${g.autres.map((o) => ` <a href="#" data-open="${o.id}">${esc(o.nom_hote || o.num_inventaire || `Fiche ${o.id}`)}</a>`).join(',')}</span></div>`).join('');
    sheetEl.innerHTML = `<div class="sheet vp">
      <div class="vp-head"><div class="vp-title"><span class="ih-kicker">Vérification physique</span><h2 title="${esc(nameOf(e))}">${esc(nameOf(e))}</h2><p>${esc(e.type_equipement || 'Type non renseigné')}</p></div>
        <div class="vp-tags">${e.statut !== 'a_inventorier' ? stTag(e.statut) : ''}${sitTag(e.situation)}<a class="icon-btn" href="#/machine/${e.id}" aria-label="Ouvrir la fiche du Parc" data-tip="Fiche du Parc">${icon('right')}</a></div></div>
      <div class="vp-facts">${fact("N° d'inventaire", e.num_inventaire, true)}${fact('N° de série', e.num_serie, true)}${fact('Modèle', materiel(e.marque, e.modele))}${fact('Localisation', whereOf(e))}${fact('Utilisateur', e.utilisateur)}${fact('Service', e.service)}</div>
      ${others.length ? `<details class="vp-more"><summary>Autres informations</summary><div class="vp-facts sm">${others.map(([l, v, m]) => fact(l, v, m)).join('')}</div></details>` : ''}
      ${f.hors_perimetre ? '<p class="vp-note">Hors du périmètre de la campagne : le contrôler l\'y ajoute.</p>' : ''}
      ${dup}
      ${last ? `<p class="vp-last">${stTag(last.resultat)} le ${esc(fmtDateTime(last.created_at))}${last.technicien ? ` par ${esc(last.technicien)}` : ''}${last.motif ? ` · ${esc(last.motif)}` : ''}</p>` : ''}
      ${editable ? `
      <div class="vp-alt" role="group" aria-label="Autres résultats">
        <button class="alt-btn" id="b-ecart" type="button" aria-expanded="false">${icon('flag')}Signaler un écart</button>
        <button class="alt-btn" id="b-absent" type="button" aria-expanded="false">${icon('search')}Introuvable ou inaccessible</button>
        <button class="alt-btn" id="b-comment" type="button" aria-expanded="false">${icon('edit')}Commentaire</button>
      </div>
      <div class="vp-panel" id="p-ecart" hidden>
        <table class="cmp"><thead><tr><th>Information</th><th>Enregistrée</th><th>Constatée</th><th></th></tr></thead><tbody id="ec-rows"></tbody></table>
        <div class="vp-add"><select id="ec-field" aria-label="Information à corriger"></select></div>
      </div>
      <div class="vp-panel" id="p-absent" hidden>
        <div class="abs-choices">${[['introuvable', 'search', 'Introuvable', "Pas retrouvé à l'endroit prévu"], ['non_accessible', 'lock', 'Non accessible', 'Local fermé, personne absente']]
    .map(([k2, ic, l, h], i) => `<label class="abs"><input type="radio" name="abs" value="${k2}" ${i === 0 ? 'checked' : ''}>${icon(ic)}<span><b>${l}</b><small>${h}</small></span></label>`).join('')}</div>
        <label class="field">Motif<input id="motif" maxlength="300" placeholder="Facultatif"></label>
      </div>
      <div class="vp-panel" id="p-comment" hidden><label class="field">Commentaire, état physique<textarea id="obs" rows="2" maxlength="2000" placeholder="Rayure, écran fissuré, étiquette absente…"></textarea></label></div>` : '<p class="muted small">Consultation seule : la campagne n\'est pas en cours.</p>'}
      ${earlier.length ? `<details class="sheet-hist"><summary>Contrôles précédents (${earlier.length})</summary><ul>${earlier.map((h) => `<li>${stTag(h.resultat)} <span>${esc(fmtDateTime(h.created_at))} · ${esc(h.campagne_nom)}${h.technicien ? ` · ${esc(h.technicien)}` : ''}</span>${h.motif ? `<small>${esc(h.motif)}</small>` : ''}</li>`).join('')}</ul></details>` : ''}
    </div>
    ${editable ? `<div class="sheet-foot"><button class="btn quiet" id="skip" data-tip="Alt + →">Passer ${icon('right')}</button><span class="grow"></span><button class="btn" id="later">${icon('clock')}Reporter</button><button class="btn lg ok-btn" id="go" data-tip="Ctrl + Entrée"></button></div>` : ''}`;
    sheetEl.querySelectorAll('[data-open]').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); openSheet(a.dataset.open); }));
    if (!editable) return;

    const go = sheetEl.querySelector('#go');
    const rows = new Map(); // champ -> valeur constatée
    let absent = false;
    const panel = (id, open) => { sheetEl.querySelector(`#p-${id}`).hidden = !open; sheetEl.querySelector(`#b-${id}`).classList.toggle('on', open); sheetEl.querySelector(`#b-${id}`).setAttribute('aria-expanded', String(open)); };
    const diffs = () => [...rows.entries()].filter(([k2, v]) => norm(v) !== norm(valueOf(k2))).map(([k2]) => k2);
    const paintGo = () => {
      if (absent) {
        const v = sheetEl.querySelector('[name=abs]:checked').value;
        go.className = 'btn lg primary';
        go.innerHTML = `${icon('check')}Enregistrer : ${v === 'introuvable' ? 'introuvable' : 'non accessible'}`;
        return;
      }
      const d = diffs();
      sheetEl.querySelectorAll('#ec-rows tr').forEach((tr) => tr.classList.toggle('diff', d.includes(tr.dataset.row)));
      go.className = `btn lg ${d.length ? 'warn-btn' : 'ok-btn'}`;
      go.innerHTML = d.length ? `${icon('flag')}Enregistrer avec ${d.length} écart${d.length > 1 ? 's' : ''}` : `${icon('check')}Confirmer l'inventaire`;
    };
    const fieldSelect = () => {
      const free = f.champs.filter((k2) => !rows.has(k2));
      sheetEl.querySelector('#ec-field').innerHTML = `<option value="">${rows.size ? '+ Corriger une autre information' : 'Quelle information est différente ?'}</option>${free.map((k2) => `<option value="${k2}">${esc(FIELD_LABEL[k2] || k2)}</option>`).join('')}`;
    };
    const inputFor = (k2) => {
      const v = valueOf(k2) ?? '';
      if (listOf[k2]) {
        const vals = [...(listOf[k2] || [])];
        if (v && !vals.includes(v)) vals.unshift(v);
        return `<select data-c="${k2}"><option value="">— (absent)</option>${vals.map((x) => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`;
      }
      return `<input data-c="${k2}" value="${esc(v)}" autocomplete="off" spellcheck="false" ${MONO.has(k2) ? 'class="mono"' : ''} placeholder="Vide si absent">`;
    };
    const addRow = (k2) => {
      rows.set(k2, valueOf(k2) ?? '');
      const tr = document.createElement('tr');
      tr.dataset.row = k2;
      tr.innerHTML = `<th>${esc(FIELD_LABEL[k2] || k2)}</th><td class="${MONO.has(k2) ? 'mono' : ''}">${valueOf(k2) ? esc(valueOf(k2)) : '<span class="muted">—</span>'}</td><td>${inputFor(k2)}</td><td><button class="icon-btn" data-del="${k2}" aria-label="Retirer">${icon('x')}</button></td>`;
      sheetEl.querySelector('#ec-rows').appendChild(tr);
      const inp = tr.querySelector('[data-c]');
      inp.focus();
      inp.select?.();
      fieldSelect();
      paintGo();
    };
    sheetEl.querySelector('#ec-field').addEventListener('change', (ev) => { if (ev.target.value) addRow(ev.target.value); });
    sheetEl.querySelector('#ec-rows').addEventListener('input', (ev) => { const c2 = ev.target.closest('[data-c]'); if (c2) { rows.set(c2.dataset.c, c2.value); paintGo(); } });
    sheetEl.querySelector('#ec-rows').addEventListener('change', (ev) => { const c2 = ev.target.closest('[data-c]'); if (c2) { rows.set(c2.dataset.c, c2.value); paintGo(); } });
    sheetEl.querySelector('#ec-rows').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-del]');
      if (!b) return;
      rows.delete(b.dataset.del);
      b.closest('tr').remove();
      fieldSelect();
      paintGo();
    });
    fieldSelect();
    sheetEl.querySelector('#b-ecart').addEventListener('click', () => {
      const open = sheetEl.querySelector('#p-ecart').hidden;
      if (open) { absent = false; panel('absent', false); }
      panel('ecart', open);
      if (open && !rows.size) sheetEl.querySelector('#ec-field').focus();
      paintGo();
    });
    sheetEl.querySelector('#b-absent').addEventListener('click', () => {
      absent = sheetEl.querySelector('#p-absent').hidden;
      panel('absent', absent);
      if (absent) panel('ecart', false);
      paintGo();
    });
    sheetEl.querySelector('#p-absent').addEventListener('change', paintGo);
    sheetEl.querySelector('#b-comment').addEventListener('click', () => {
      const open = sheetEl.querySelector('#p-comment').hidden;
      panel('comment', open);
      if (open) sheetEl.querySelector('#obs').focus();
    });
    paintGo();

    const submit = async (forced = null) => {
      if (saving) return;
      if (!auteur()) { askTechnicien(ctx, () => submit(forced)); return; }
      const obs = sheetEl.querySelector('#obs').value.trim() || null;
      let body;
      if (forced) body = { resultat: forced, motif: absent ? sheetEl.querySelector('#motif').value.trim() || null : null };
      else if (absent) body = { resultat: sheetEl.querySelector('[name=abs]:checked').value, motif: sheetEl.querySelector('#motif').value.trim() || null, observations: obs };
      else {
        // Valeurs enregistrées, sauf celles corrigées explicitement : le serveur compare et classe.
        const constate = Object.fromEntries(f.champs.map((k2) => [k2, rows.has(k2) ? rows.get(k2) : (valueOf(k2) ?? '')]));
        body = { resultat: diffs().length ? 'ecart' : 'conforme', constate, observations: obs };
      }
      saving = true;
      go.disabled = true;
      try {
        const r = await api.post(`/inventaire/campagnes/${camp.id}/controles`, { equipement_id: e.id, ...body, zone: { ...listParams(1), q: undefined, page: undefined, pageSize: undefined } });
        toast(`${nameOf(e)} : ${ST_LONG[r.statut]}`);
        afterSave(e.id, r);
      } catch (err) {
        go.disabled = false;
        if (err.status === 400 && /votre nom/.test(err.message)) askTechnicien(ctx, () => submit(forced));
        else showError(err);
      } finally { saving = false; }
    };
    go.addEventListener('click', () => submit());
    sheetEl.querySelector('#later').addEventListener('click', () => submit('reporte'));
    sheetEl.querySelector('#skip').addEventListener('click', () => nextInList());
    sheetEl._submit = submit;
  }

  function afterSave(id, r) {
    // Compteurs de l'en-tête et des onglets
    ctx.camp.compteurs = r.compteurs;
    refreshHeader(ctx);
    const stillListed = zone.statut === 'tous' || (zone.statut === 'a_faire' ? ['a_inventorier', 'reporte', 'non_accessible'].includes(r.statut) : zone.statut === r.statut);
    const idx = items.findIndex((x) => x.id === id);
    if (idx >= 0) {
      if (stillListed) items[idx] = { ...items[idx], statut: r.statut };
      else { items.splice(idx, 1); total--; }
    }
    current = null;
    paintRows();
    const next = r.suivant && (items.find((x) => x.id === r.suivant.id) || r.suivant);
    if (next) openSheet(next.id);
    else sheetEl.innerHTML = `<div class="sheet-empty">${icon('check')}<h2>Zone terminée</h2><p>Plus aucun équipement jamais contrôlé dans cette zone.</p></div>`;
  }

  function nextInList() {
    const i = items.findIndex((x) => x.id === current);
    const next = items[i + 1] || items[0];
    if (next && next.id !== current) openSheet(next.id);
  }

  // Liste et fiche tiennent dans la fenêtre : les boutons de validation restent toujours visibles.
  const split = host.querySelector('.ws-split');
  const listEl = host.querySelector('.ws-list');
  const fit = () => {
    const barBottom = document.querySelector('.top')?.getBoundingClientRect().bottom || 0;
    const top = Math.max(barBottom + 10, split.getBoundingClientRect().top);
    const h = `${Math.max(320, innerHeight - top - 14)}px`;
    sheetEl.style.maxHeight = h;
    listEl.style.maxHeight = h;
    sheetEl.style.top = listEl.style.top = `${Math.round(barBottom + 10)}px`;
  };
  addEventListener('scroll', fit, { passive: true });
  addEventListener('resize', fit);
  ctx.cleanups.push(() => { removeEventListener('scroll', fit); removeEventListener('resize', fit); });
  // La page est construite hors du document puis insérée : mesurer une fois qu'elle est affichée.
  let tries = 0;
  const whenShown = () => { if (host.isConnected) fit(); else if (tries++ < 100) setTimeout(whenShown, 30); };
  whenShown();

  // --- Recherche / lecteur de codes-barres : correspondance exacte unique = ouverture directe.
  async function scan(text) {
    const t = text.trim();
    if (!t) return;
    try {
      const r = await api.get(`/inventaire/campagnes/${camp.id}/recherche${qs({ q: t })}`);
      if (r.exacts.length === 1) { openSheet(r.exacts[0].id); return; }
      chooser(t, r);
    } catch (err) { showError(err); }
  }

  function chooser(t, r) {
    const list = r.exacts.length ? r.exacts : r.partiels;
    const line = (e) => `<button class="pick" data-pick="${e.id}"><span class="grow"><b>${esc(nameOf(e))}</b><small>${esc([subOf(e), whereOf(e), e.utilisateur].filter(Boolean).join(' · '))}</small>${e.correspond ? `<small class="ok-txt">Correspond : ${esc(e.correspond.join(', '))}</small>` : ''}</span>${e.hors_perimetre ? '<span class="tag">Hors périmètre</span>' : ''}${stTag(e.statut)}</button>`;
    const dlg = modal({
      title: r.exacts.length ? `${r.exacts.length} fiches portent « ${t} »` : list.length ? `Aucune correspondance exacte pour « ${t} »` : `Aucune fiche ne correspond à « ${t} »`,
      body: list.length
        ? `<p class="muted small mb">${r.exacts.length ? 'Choisissez la fiche qui correspond à l\'équipement présent.' : 'Fiches qui contiennent ce texte : vérifiez avant de choisir.'}</p><div class="picks">${list.map(line).join('')}</div>`
        : '<p>Aucune fiche ne contient ce texte. Si l\'équipement est bien devant vous, déclarez-le comme découvert.</p>',
      footer: `<button class="btn" data-close>Fermer</button>${editable ? `<button class="btn" id="as-new">${icon('plus')}Déclarer un équipement découvert</button>` : ''}`,
    });
    dlg.el.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { dlg.close(); openSheet(b.dataset.pick); }));
    dlg.el.querySelector('#as-new')?.addEventListener('click', () => { dlg.close(); decouverteModal(ctx, { num_serie: t, site: zone.site && zone.site !== '__vide__' ? zone.site : '' }); });
  }

  // --- Événements
  host.querySelector('#ws-form').addEventListener('submit', (ev) => { ev.preventDefault(); scan(host.querySelector('#ws-q').value); host.querySelector('#ws-q').select(); });
  host.querySelector('#ws-q').addEventListener('input', debounce(() => load(true), 250));
  host.querySelectorAll('[data-z]').forEach((s) => s.addEventListener(s.tagName === 'INPUT' ? 'input' : 'change', debounce(() => {
    zone[s.dataset.z] = s.value;
    if (s.dataset.z === 'famille') paintTypes();
    load(true);
  }, s.tagName === 'INPUT' ? 250 : 0)));
  const moreBtn = host.querySelector('#more-z');
  const paintMore = () => {
    const n = ['service', 'utilisateur', 'situation'].filter((k) => zone[k]).length;
    moreBtn.querySelector('span').textContent = n ? `Plus (${n})` : 'Plus';
  };
  paintMore();
  moreBtn.addEventListener('click', () => {
    const p = host.querySelector('#more-zone');
    p.hidden = !p.hidden;
    moreBtn.setAttribute('aria-expanded', String(!p.hidden));
    fit();
  });
  host.querySelectorAll('[data-z]').forEach((s2) => s2.addEventListener('change', paintMore));
  host.querySelector('#zone-reset').addEventListener('click', () => {
    for (const k of ['site', 'famille', 'type_equipement', 'service', 'utilisateur', 'situation']) zone[k] = '';
    host.querySelectorAll('[data-z]').forEach((s) => { if (s.dataset.z !== 'sort') s.value = ''; });
    paintTypes();
    paintMore();
    load(true);
  });
  host.querySelector('#st-chips').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-st]');
    if (!b) return;
    zone.statut = b.dataset.st;
    host.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('on', x === b));
    load(true);
  });
  rowsEl.addEventListener('click', (ev) => {
    if (ev.target.id === 'ws-more') { more(); return; }
    const cb = ev.target.closest('[data-cb]');
    if (cb) { const id = Number(cb.dataset.cb); if (cb.checked) selected.add(id); else selected.delete(id); paintBulk(); return; }
    const r = ev.target.closest('.ws-row');
    if (r) openSheet(r.dataset.id, { focusSearch: false });
  });
  host.querySelector('#ws-bulk').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-bulk]');
    if (!b) return;
    if (b.dataset.bulk === 'none') { selected.clear(); paintRows(); return; }
    const label = b.dataset.bulk === 'reporte' ? 'Reporter' : 'Déclarer non accessibles';
    const res = await confirmDialog({ title: `${label} ${fmtNum(selected.size)} équipement${selected.size > 1 ? 's' : ''}`, message: '<p>Aucun inventaire n\'est confirmé en lot : ces équipements restent à contrôler.</p>', confirmLabel: label, input: { label: 'Motif', placeholder: 'Facultatif : local fermé, absent…' } });
    if (!res) return;
    try {
      const r = await api.post(`/inventaire/campagnes/${camp.id}/controles-lot`, { ids: [...selected], resultat: b.dataset.bulk, motif: res.value || null });
      toast(`${fmtNum(r.traites)} équipement${r.traites > 1 ? 's' : ''} : ${ST[b.dataset.bulk].toLowerCase()}.`);
      selected.clear();
      ctx.camp.compteurs = r.compteurs;
      refreshHeader(ctx);
      load(true);
    } catch (err) { showError(err); }
  });
  // Raccourcis : Ctrl + Entrée confirme (pas dans la première demi-seconde, ni deux fois) ; Alt + → passe.
  const onKey = (ev) => {
    if (!sheetEl._submit || document.querySelector('.modal-wrap')) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
      ev.preventDefault();
      if (Date.now() - sheetOpenedAt < 600) return;
      sheetEl._submit();
    } else if (ev.altKey && ev.key === 'ArrowRight') { ev.preventDefault(); nextInList(); }
  };
  document.addEventListener('keydown', onKey);
  ctx.cleanups.push(() => document.removeEventListener('keydown', onKey));

  await load();
  if (ctx.query.eq) openSheet(ctx.query.eq, { focusSearch: false });
  if (ctx.query.scan) { host.querySelector('#ws-q').value = ctx.query.scan; scan(ctx.query.scan); }
  if (!ctx.query.eq) host.querySelector('#ws-q').focus();
  if (ctx.query.eq || ctx.query.scan) replaceHash(ctx.link('/inventaire/travail'));
}

/** Met à jour le bandeau (avancement, compteurs des onglets) sans recharger la page. */
async function refreshHeader(ctx) {
  try {
    ctx.camp = await api.get(`/inventaire/campagnes/${ctx.camp.id}`);
    const old = ctx.el.querySelector('#inv-top');
    const tmp = document.createElement('div');
    tmp.innerHTML = bar(ctx);
    old.replaceWith(tmp.firstElementChild);
    wireHeader(ctx);
  } catch { /* l'affichage se met à jour au prochain chargement */ }
}

// ------------------------------------------------------------------ Listes de résultats
function filterBar(ctx, f, { dates = false, resultat = false, extra = '' } = {}) {
  const { meta } = ctx;
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`;
  return `<div class="toolbar inv-filters">
    <input class="search" type="search" data-f="q" placeholder="Rechercher" aria-label="Rechercher" value="${esc(f.q || '')}">
    <select data-f="site" aria-label="Site">${opt('', 'Tous les sites', f.site)}${(meta.listes.site || []).map((s) => opt(s, s, f.site)).join('')}</select>
    <select data-f="famille" aria-label="Catégorie">${opt('', 'Toutes catégories', f.famille)}${meta.familles.map((x) => opt(x.cle, x.libelle, f.famille)).join('')}</select>
    <select data-f="type_equipement" aria-label="Type">${opt('', 'Tous les types', f.type_equipement)}${meta.types.filter((t) => t.actif !== false).map((t) => opt(t.type, t.type, f.type_equipement)).join('')}</select>
    ${resultat ? `<select data-f="resultat" aria-label="Résultat">${opt('', 'Tous résultats', f.resultat)}${opt('conforme', 'Conformes', f.resultat)}${opt('ecart', 'Avec écart', f.resultat)}</select>` : ''}
    ${dates ? `<label class="inline">Du<input type="date" data-f="du" value="${esc(f.du || '')}"></label><label class="inline">au<input type="date" data-f="au" value="${esc(f.au || '')}"></label>` : ''}
    ${extra}</div>`;
}

function wireFilters(host, f, reload) {
  host.querySelectorAll('[data-f]').forEach((s) => s.addEventListener(s.type === 'search' ? 'input' : 'change', debounce(() => { f[s.dataset.f] = s.value; reload(); }, s.type === 'search' ? 250 : 0)));
}

async function pageInventories(ctx, host) {
  const f = { resultat: ctx.query.resultat || '' };
  host.innerHTML = `${filterBar(ctx, f, { dates: true, resultat: true })}<div class="panel" id="res"></div>`;
  const res = host.querySelector('#res');
  const reload = async () => {
    const d = await api.get(`/inventaire/campagnes/${ctx.camp.id}/equipements${qs({ ...f, statut: f.resultat || 'inventories', resultat: undefined, sort: 'date', pageSize: 1000 })}`);
    res.innerHTML = d.items.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Équipement</th><th>N° de série</th><th>Catégorie · type</th><th>Marque, modèle</th><th>Site · emplacement</th><th>Utilisateur</th><th>Contrôlé le</th><th>Technicien</th><th>Résultat</th></tr></thead><tbody>
      ${d.items.map((e) => `<tr class="link" data-id="${e.id}"><td><b>${esc(e.num_inventaire || e.nom_hote || `Fiche ${e.id}`)}</b>${e.num_inventaire && e.nom_hote ? `<div class="t2 mono">${esc(e.nom_hote)}</div>` : ''}</td><td class="mono">${esc(e.num_serie || '')}</td><td>${esc(e.famille_libelle || '')}<div class="t2">${esc(e.type_equipement || '')}</div></td><td>${esc(materiel(e.marque, e.modele))}</td><td>${esc(whereOf(e))}</td><td>${esc(e.utilisateur || '')}</td><td class="nowrap">${esc(fmtDateTime(e.controle?.created_at))}</td><td>${esc(e.controle?.technicien || '')}</td><td>${stTag(e.statut)}</td></tr>`).join('')}
      </tbody></table></div><p class="muted small pad">${fmtNum(d.total)} équipement${d.total > 1 ? 's' : ''}</p>` : emptyState('Aucun équipement inventorié', 'Les équipements confirmés sur le terrain apparaissent ici.');
  };
  wireFilters(host, f, reload);
  res.addEventListener('click', (ev) => { const tr = ev.target.closest('[data-id]'); if (tr) detailDrawer(ctx, tr.dataset.id, reload); });
  await reload();
}

async function pageEcarts(ctx, host) {
  const f = { ecarts: 'a_traiter' };
  host.innerHTML = `${filterBar(ctx, f, { extra: `<div class="seg small" id="ec-st"><button data-v="a_traiter" class="on">À traiter</button><button data-v="resolus">Résolus</button><button data-v="">Tous</button></div>` })}<div class="panel" id="res"></div>`;
  const res = host.querySelector('#res');
  const reload = async () => {
    const d = await api.get(`/inventaire/campagnes/${ctx.camp.id}/equipements${qs({ ...f, statut: 'ecart', sort: 'date', pageSize: 1000 })}`);
    res.innerHTML = d.items.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Équipement</th><th>Type</th><th>Site</th><th>Écarts</th><th>Contrôlé le</th><th>Technicien</th><th>Suivi</th></tr></thead><tbody>
      ${d.items.map((e) => `<tr class="link" data-id="${e.id}"><td><b>${esc(nameOf(e))}</b><div class="t2">${esc(materiel(e.marque, e.modele))}</div></td><td>${esc(e.type_equipement || '')}</td><td>${esc(whereOf(e))}</td><td><span class="ist ist-ecart">${fmtNum(e.controle.nb_ecarts)}</span></td><td class="nowrap">${esc(fmtDateTime(e.controle.created_at))}</td><td>${esc(e.controle.technicien || '')}</td><td>${e.controle.ecarts_resolus ? '<span class="tag ok">Résolu</span>' : `<span class="tag warn">${fmtNum(e.controle.ecarts_a_traiter)} à traiter</span>`}</td></tr>`).join('')}
      </tbody></table></div>` : emptyState(f.ecarts === 'a_traiter' ? 'Aucun écart à traiter' : 'Aucun écart', 'Les différences entre la fiche et le terrain apparaissent ici, pour être corrigées ou maintenues.');
  };
  wireFilters(host, f, reload);
  host.querySelector('#ec-st').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-v]');
    if (!b) return;
    f.ecarts = b.dataset.v;
    host.querySelectorAll('#ec-st button').forEach((x) => x.classList.toggle('on', x === b));
    reload();
  });
  res.addEventListener('click', (ev) => { const tr = ev.target.closest('[data-id]'); if (tr) detailDrawer(ctx, tr.dataset.id, reload); });
  await reload();
}

async function pageIntrouvables(ctx, host) {
  const f = {};
  host.innerHTML = `${filterBar(ctx, f)}<p class="muted small mb">Un équipement introuvable n'est ni réformé ni supprimé : il reste au Parc et fait l'objet d'un suivi jusqu'à ce qu'il soit retrouvé.</p><div class="panel" id="res"></div>`;
  const res = host.querySelector('#res');
  const reload = async () => {
    const d = await api.get(`/inventaire/campagnes/${ctx.camp.id}/equipements${qs({ ...f, statut: 'introuvable', sort: 'date', pageSize: 1000 })}`);
    res.innerHTML = d.items.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Équipement</th><th>Type</th><th>Site attendu</th><th>Emplacement attendu</th><th>Utilisateur attendu</th><th>Recherché le</th><th>Par</th><th>Motif</th><th></th></tr></thead><tbody>
      ${d.items.map((e) => `<tr class="link" data-id="${e.id}"><td><b>${esc(nameOf(e))}</b><div class="t2 mono">${esc(e.num_serie || '')}</div></td><td>${esc(e.type_equipement || '')}</td><td>${esc(e.site || '—')}</td><td>${esc(e.emplacement || '—')}</td><td>${esc(e.utilisateur || '—')}</td><td class="nowrap">${esc(fmtDateTime(e.controle.created_at))}</td><td>${esc(e.controle.technicien || '')}</td><td>${esc(e.controle.motif || '')}</td><td>${ctx.camp.statut === 'en_cours' ? `<button class="btn sm" data-retry="${e.id}">${icon('search')}Reprendre</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : emptyState('Aucun équipement introuvable', 'Les équipements cherchés sans succès apparaissent ici.');
  };
  wireFilters(host, f, reload);
  res.addEventListener('click', (ev) => {
    const r = ev.target.closest('[data-retry]');
    if (r) { navigate(ctx.link('/inventaire/travail', { eq: r.dataset.retry })); return; }
    const tr = ev.target.closest('[data-id]');
    if (tr) detailDrawer(ctx, tr.dataset.id, reload);
  });
  await reload();
}

/** Détail d'un équipement dans la campagne : contrôle actif, écarts à décider, historique. */
async function detailDrawer(ctx, id, onChange) {
  const camp = ctx.camp;
  const root = document.createElement('div');
  document.getElementById('overlay-root').appendChild(root);
  const close = () => { root.remove(); document.removeEventListener('keydown', esc_); };
  const esc_ = (ev) => { if (ev.key === 'Escape') close(); };
  document.addEventListener('keydown', esc_);
  const paint = async () => {
    const f = await api.get(`/inventaire/campagnes/${camp.id}/equipements/${id}`);
    const e = f.fiche;
    const c = f.historique.find((h) => h.campagne_id === camp.id && h.actif);
    const ecarts = c?.resultat === 'ecart' ? c.ecarts : [];
    const decision = (x) => (x.decision === 'corriger' ? '<span class="tag ok">Fiche corrigée</span>' : x.decision === 'maintenir' ? '<span class="tag">Information maintenue</span>' : '');
    root.innerHTML = `<div class="scrim"></div><aside class="drawer" role="dialog" aria-modal="true" aria-label="Détail de l'inventaire" tabindex="-1">
      <div class="drawer-head"><div class="grow"><h2>${esc(nameOf(e))}</h2><p>${esc(subOf(e))}</p><div class="row mt">${stTag(e.statut)}${sitTag(e.situation)}</div></div><button class="icon-btn" data-x aria-label="Fermer">${icon('x')}</button></div>
      <div class="drawer-body">
        ${c ? `<section class="dsec"><h3>Contrôle du ${esc(fmtDateTime(c.created_at))}${c.technicien ? ` · ${esc(c.technicien)}` : ''}</h3>${c.motif ? `<p><b>Motif :</b> ${esc(c.motif)}</p>` : ''}${c.observations ? `<p class="obs">${esc(c.observations).replace(/\n/g, '<br>')}</p>` : ''}</section>` : '<p class="muted">Pas encore contrôlé dans cette campagne.</p>'}
        ${ecarts.length ? `<section class="dsec"><h3>Écarts constatés ${c.ecarts_resolus ? '<span class="tag ok">Résolus</span>' : ''}</h3>
          <table class="cmp"><thead><tr><th>Information</th><th>Enregistrée</th><th>Constatée</th><th>Décision</th></tr></thead><tbody>
          ${ecarts.map((x) => `<tr class="${x.decision ? '' : 'diff'}"><th>${esc(x.libelle)}</th><td>${esc(x.attendu ?? '—')}</td><td><b>${esc(x.constate ?? '— (absent)')}</b></td><td>${decision(x) || `<div class="row nowrap">${x.champ !== 'observations' ? `<button class="btn sm" data-dec="corriger" data-champ="${esc(x.champ)}" data-tip="Reporter la valeur constatée dans la fiche du Parc">Corriger la fiche</button>` : ''}<button class="btn sm quiet" data-dec="maintenir" data-champ="${esc(x.champ)}">Maintenir</button></div>`}</td></tr>`).join('')}
          </tbody></table>
          <form class="row mt" id="obs-form"><input id="obs-in" maxlength="1000" placeholder="Ajouter une observation" style="flex:1"><button class="btn sm" type="submit">Ajouter</button></form>
          ${c.ecarts_resolus ? '<button class="btn sm quiet mt" id="reopen">Rouvrir</button>' : '<button class="btn sm mt" id="resolve">Marquer comme résolu</button>'}
          <p class="muted small mt">Corriger la fiche est une action explicite, tracée dans l'historique de la fiche. Rien n'est modifié sans cette décision.</p></section>` : ''}
        <section class="dsec"><h3>Informations enregistrées</h3><dl class="props">${['num_inventaire', 'num_serie', 'num_commande', 'nom_hote', 'site', 'emplacement', 'service', 'utilisateur'].map((k) => `<div><dt>${esc(FIELD_LABEL[k] || 'N° de commande')}</dt><dd>${esc(e[k] || '—')}</dd></div>`).join('')}</dl></section>
        <section class="dsec"><h3>Historique des contrôles</h3>${f.historique.length ? `<ul class="hist">${f.historique.map((h) => `<li>${stTag(h.resultat)}<span>${esc(fmtDateTime(h.created_at))} · ${esc(h.campagne_nom)}${h.technicien ? ` · ${esc(h.technicien)}` : ''}${h.actif ? '' : ' <span class="muted small">(remplacé)</span>'}</span>${h.motif ? `<small>${esc(h.motif)}</small>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Aucun contrôle.</p>'}</section>
      </div>
      <div class="drawer-foot"><a class="btn" href="#/machine/${e.id}">${icon('right')}Fiche Parc</a>${camp.statut === 'en_cours' ? `<button class="btn primary" id="recheck">${icon('scan')}Contrôler à nouveau</button>` : ''}</div></aside>`;
    root.querySelector('.drawer').focus();
    root.querySelector('.scrim').addEventListener('click', close);
    root.querySelector('[data-x]').addEventListener('click', close);
    root.querySelector('#recheck')?.addEventListener('click', () => { close(); navigate(ctx.link('/inventaire/travail', { eq: e.id })); });
    const act = async (fn) => { try { await fn(); await paint(); onChange?.(); refreshHeader(ctx); } catch (err) { showError(err); } };
    root.querySelectorAll('[data-dec]').forEach((b) => b.addEventListener('click', async () => {
      if (b.dataset.dec === 'corriger') {
        const x = ecarts.find((y) => y.champ === b.dataset.champ);
        const ok = await confirmDialog({ title: 'Corriger la fiche du Parc', message: `<p>${esc(x.libelle)} : « ${esc(x.attendu ?? 'vide')} » devient « ${esc(x.constate ?? 'vide')} » dans la fiche.</p>`, confirmLabel: 'Corriger la fiche' });
        if (!ok) return;
      }
      act(() => api.post(`/inventaire/controles/${c.id}/ecarts`, { champ: b.dataset.champ, decision: b.dataset.dec }));
    }));
    root.querySelector('#obs-form')?.addEventListener('submit', (ev) => { ev.preventDefault(); const v = root.querySelector('#obs-in').value.trim(); if (v) act(() => api.post(`/inventaire/controles/${c.id}/observation`, { observation: v })); });
    root.querySelector('#resolve')?.addEventListener('click', () => act(() => api.post(`/inventaire/controles/${c.id}/resoudre`, { resolu: true })));
    root.querySelector('#reopen')?.addEventListener('click', () => act(() => api.post(`/inventaire/controles/${c.id}/resoudre`, { resolu: false })));
  };
  try { await paint(); } catch (err) { close(); showError(err); }
}

// ------------------------------------------------------------------ Découvertes (non référencés)
function decouverteModal(ctx, preset = {}, existing = null, onDone = null) {
  const { meta, camp } = ctx;
  const d = existing || preset;
  const fam0 = d.type_equipement ? meta.types.find((t) => t.type === d.type_equipement)?.famille : '';
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`;
  const text = (name, label, extra = '') => fieldHtml({ name, label, control: `<input name="${name}" maxlength="120" value="${esc(d[name] || '')}" ${extra}>` });
  const dlg = modal({
    title: existing ? 'Modifier la découverte' : 'Nouvel équipement découvert',
    body: `<p class="muted small mb">Matériel trouvé sur le terrain mais absent du Parc. Aucun identifiant GLPI ne lui est attribué.</p><form class="form-grid" novalidate>
      ${fieldHtml({ name: 'famille', label: 'Catégorie', required: true, control: `<select name="famille">${opt('', 'Choisir', fam0)}${meta.familles.filter((x) => x.actif !== false).map((x) => opt(x.cle, x.libelle, fam0)).join('')}</select>` })}
      ${fieldHtml({ name: 'type_equipement', label: 'Type', required: true, control: '<select name="type_equipement"></select>' })}
      ${text('marque', 'Marque')}${text('modele', 'Modèle')}
      ${text('num_serie', 'N° de série', 'class="mono" spellcheck="false"')}${text('num_inventaire', "N° d'inventaire (s'il existe)", 'class="mono" spellcheck="false"')}
      ${text('nom_hote', "Nom / nom d'hôte")}
      ${fieldHtml({ name: 'site', label: 'Site', control: `<select name="site">${opt('', '—', d.site)}${(meta.listes.site || []).map((s) => opt(s, s, d.site)).join('')}</select>` })}
      ${text('emplacement', 'Emplacement (bureau, salle)')}
      ${fieldHtml({ name: 'service', label: 'Service', control: `<select name="service">${opt('', '—', d.service)}${(meta.listes.service || []).map((s) => opt(s, s, d.service)).join('')}</select>` })}
      ${text('utilisateur', 'Responsable ou utilisateur')}
      ${fieldHtml({ name: 'decouvert_le', label: 'Découvert le', control: `<input type="date" name="decouvert_le" value="${esc(d.decouvert_le || today())}">` })}
      ${fieldHtml({ name: 'observations', label: 'Observation', wide: true, control: `<textarea name="observations" rows="2" maxlength="2000">${esc(d.observations || '')}</textarea>` })}
      <div class="wide" id="dup-note"></div>
    </form>`,
    footer: `<button class="btn" data-close>Annuler</button><button class="btn primary" id="dec-save">${existing ? 'Enregistrer' : 'Enregistrer la découverte'}</button>`,
  });
  dlg.el.querySelector('.modal').classList.add('wide');
  const form = dlg.el.querySelector('form');
  const paintTypes = () => {
    const fam = form.famille.value;
    const types = meta.types.filter((t) => t.actif !== false && (!fam || t.famille === fam));
    form.type_equipement.innerHTML = opt('', 'Choisir', d.type_equipement) + types.map((t) => opt(t.type, t.type, d.type_equipement)).join('');
  };
  paintTypes();
  form.famille.addEventListener('change', paintTypes);
  form.addEventListener('input', (ev) => clearFieldError(ev.target));
  let forcer = false;
  const save = async () => {
    const body = Object.fromEntries(['type_equipement', 'marque', 'modele', 'num_serie', 'num_inventaire', 'nom_hote', 'site', 'emplacement', 'service', 'utilisateur', 'decouvert_le', 'observations'].map((k) => [k, form[k].value.trim() || null]));
    const btn = dlg.el.querySelector('#dec-save');
    btn.disabled = true;
    try {
      if (existing) await api.put(`/inventaire/decouvertes/${existing.id}`, body);
      else await api.post(`/inventaire/campagnes/${camp.id}/decouvertes`, { ...body, forcer });
      dlg.close();
      toast(existing ? 'Découverte modifiée.' : 'Équipement découvert enregistré.');
      refreshHeader(ctx);
      onDone?.();
    } catch (err) {
      btn.disabled = false;
      if (err.status === 409 && err.body?.existants) {
        const ex = err.body.existants;
        form.querySelector('#dup-note').innerHTML = `<div class="note warn"><strong>${esc(err.message)}</strong>
          ${ex.parc.map((p) => `<div class="row mt"><span class="grow">${esc(p.nom_hote || p.num_inventaire || `Fiche ${p.id}`)} · ${esc(materiel(p.marque, p.modele))} · ${esc(p.partages.map((x) => x.libelle).join(', '))}</span><button type="button" class="btn sm primary" data-inv="${p.id}">Inventorier cette fiche</button></div>`).join('')}
          ${ex.decouvertes.map((x) => `<div class="mt">${esc([x.type_equipement, x.marque, x.modele, x.num_serie].filter(Boolean).join(' · '))}, découvert le ${esc(fmtDate(x.decouvert_le))}</div>`).join('')}
          <button type="button" class="btn sm quiet mt" id="force">Ce n'est pas le même équipement : enregistrer quand même</button></div>`;
        form.querySelectorAll('[data-inv]').forEach((b) => b.addEventListener('click', () => { dlg.close(); navigate(ctx.link('/inventaire/travail', { eq: b.dataset.inv })); }));
        form.querySelector('#force').addEventListener('click', () => { forcer = true; save(); });
      } else if (!showFieldErrors(form, err)) showError(err);
    }
  };
  dlg.el.querySelector('#dec-save').addEventListener('click', save);
}

async function pageDecouverts(ctx, host) {
  const { camp } = ctx;
  const editable = camp.statut === 'en_cours';
  host.innerHTML = `<div class="page-head inv-sub"><p class="muted">Matériel trouvé sur le terrain mais absent du Parc. À ne pas confondre avec un équipement introuvable (connu, mais pas retrouvé).</p>
    <div class="actions"><button class="btn" id="dec-csv">${icon('download')}Export pour GLPI (CSV)</button>${editable ? `<button class="btn primary" id="dec-new">${icon('plus')}Nouvel équipement découvert</button>` : ''}</div></div><div class="panel" id="res"></div>`;
  const res = host.querySelector('#res');
  let list = [];
  const reload = async () => {
    list = await api.get(`/inventaire/campagnes/${camp.id}/decouvertes`);
    res.innerHTML = list.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Découvert le</th><th>Type</th><th>Marque, modèle</th><th>N° de série</th><th>N° d'inventaire</th><th>Site · emplacement</th><th>Responsable</th><th>Technicien</th><th>Fiche Parc</th><th></th></tr></thead><tbody>
      ${list.map((d) => `<tr><td class="nowrap">${esc(fmtDate(d.decouvert_le))}</td><td>${esc(d.type_equipement || '')}</td><td>${esc(materiel(d.marque, d.modele))}${d.nom_hote ? `<div class="t2">${esc(d.nom_hote)}</div>` : ''}</td><td class="mono">${esc(d.num_serie || '')}</td><td class="mono">${esc(d.num_inventaire || '')}</td><td>${esc([d.site, d.emplacement].filter(Boolean).join(' · '))}</td><td>${esc(d.utilisateur || '')}</td><td>${esc(d.technicien || '')}</td>
        <td>${d.equipement_id ? `<a class="tag ok" href="#/machine/${d.equipement_id}">Créée</a>` : `<button class="btn sm" data-fiche="${d.id}">${icon('plus')}Créer la fiche</button>`}</td>
        <td>${d.equipement_id ? '' : `<button class="icon-btn" data-menu="${d.id}" aria-label="Actions">${icon('more')}</button>`}</td></tr>`).join('')}
      </tbody></table></div>` : emptyState('Aucun équipement découvert', 'Le matériel trouvé sur le terrain sans fiche dans le Parc s\'enregistre ici.', editable ? `<button class="btn primary" data-new>${icon('plus')}Nouvel équipement découvert</button>` : '');
  };
  const nouveau = () => decouverteModal(ctx, { site: loadZone().site && loadZone().site !== '__vide__' ? loadZone().site : '' }, null, reload);
  host.querySelector('#dec-new')?.addEventListener('click', nouveau);
  host.querySelector('#dec-csv').addEventListener('click', async () => { try { const r = await api.download(`/inventaire/campagnes/${camp.id}/export.csv?liste=decouverts`); toast(`Fichier enregistré : ${r.name}`); } catch (err) { showError(err); } });
  res.addEventListener('click', async (ev) => {
    if (ev.target.closest('[data-new]')) { nouveau(); return; }
    const fb = ev.target.closest('[data-fiche]');
    if (fb) {
      const d = list.find((x) => x.id === Number(fb.dataset.fiche));
      const ok = await confirmDialog({ title: 'Créer la fiche dans le Parc', message: `<p>${esc([d.type_equipement, materiel(d.marque, d.modele), d.num_serie].filter(Boolean).join(' · '))} sera ajouté au Parc, sans identifiant GLPI, et compté comme inventorié dans cette campagne.</p>`, confirmLabel: 'Créer la fiche' });
      if (!ok) return;
      try { const r = await api.post(`/inventaire/decouvertes/${d.id}/fiche`); toast('Fiche créée dans le Parc.'); refreshHeader(ctx); reload(); return r; } catch (err) { showError(err); }
      return;
    }
    const mb = ev.target.closest('[data-menu]');
    if (mb) {
      const d = list.find((x) => x.id === Number(mb.dataset.menu));
      menu(mb, [
        { label: 'Modifier', icon: 'edit', action: () => decouverteModal(ctx, {}, d, reload) },
        { label: 'Retirer', icon: 'trash', action: async () => {
          const ok = await confirmDialog({ title: 'Retirer la découverte', message: '<p>Cette déclaration sera retirée de la campagne (l\'opération reste dans l\'historique).</p>', confirmLabel: 'Retirer', danger: true });
          if (!ok) return;
          try { await api.del(`/inventaire/decouvertes/${d.id}`); toast('Découverte retirée.'); refreshHeader(ctx); reload(); } catch (err) { showError(err); }
        } },
      ]);
    }
  });
  await reload();
}

// ------------------------------------------------------------------ Campagnes
async function pageCampagnes(ctx, host) {
  const camps = (await api.get('/inventaire/campagnes')).items;
  const choisies = new Set(camps.slice(0, 2).map((c) => c.id));
  const perim = (p) => [p.sites.length ? p.sites.join(', ') : 'Tous les sites', p.familles.length ? `${p.familles.length} catégorie${p.familles.length > 1 ? 's' : ''}` : '', p.types.length ? `${p.types.length} type${p.types.length > 1 ? 's' : ''}` : '', p.reformes ? 'réformés inclus' : ''].filter(Boolean).join(' · ');
  host.innerHTML = `<div class="page-head inv-sub"><p class="muted">Chaque campagne garde ses propres résultats : un inventaire annuel ou complémentaire n'écrase jamais les précédents.</p><div class="actions"><button class="btn primary" id="camp-new">${icon('plus')}Nouvelle campagne</button></div></div>
    <div class="panel">${camps.length ? `<div class="table-wrap"><table class="data"><thead><tr><th class="cb"></th><th>Campagne</th><th>Statut</th><th>Période</th><th>Périmètre</th><th class="n">Total</th><th class="n">Inventoriés</th><th class="n">Écarts</th><th class="n">Introuvables</th><th class="n">Découverts</th><th>Avancement</th><th></th></tr></thead><tbody>
      ${camps.map((c) => `<tr><td class="cb"><input type="checkbox" data-cmp="${c.id}" ${choisies.has(c.id) ? 'checked' : ''} aria-label="Comparer"></td><td><a class="t1" href="#/inventaire${qs({ campagne: c.id })}">${esc(c.nom)}</a></td><td><span class="camp-st cs-${c.statut}">${esc(CAMP[c.statut])}</span></td><td class="nowrap">${esc(fmtDate(c.date_debut))}${c.terminee_le ? ` → ${esc(fmtDate(c.terminee_le))}` : c.date_fin ? ` → ${esc(fmtDate(c.date_fin))} (prévue)` : ''}</td><td class="small">${esc(perim(c.perimetre))}</td>
        <td class="n">${fmtNum(c.compteurs.total)}</td><td class="n">${fmtNum(c.compteurs.inventories)}</td><td class="n">${fmtNum(c.compteurs.ecart)}</td><td class="n">${fmtNum(c.compteurs.introuvable)}</td><td class="n">${fmtNum(c.decouverts)}</td><td class="w-bar">${progressBar(c.compteurs)}<span class="pc">${esc(pct(c.compteurs.progression))}</span></td>
        <td><button class="icon-btn" data-hist="${c.id}" aria-label="Historique" data-tip="Historique des opérations">${icon('journal')}</button></td></tr>`).join('')}
      </tbody></table></div>` : emptyState('Aucune campagne', 'Créez la première campagne pour lancer le recensement.')}</div>
    ${camps.length > 1 ? '<section class="panel mt"><div class="panel-head"><h2>Comparaison</h2><p>Cochez les campagnes à comparer.</p></div><div class="panel-body" id="cmp"></div></section>' : ''}
    <section class="panel mt" id="hist-panel" hidden><div class="panel-head"><h2 id="hist-title">Historique des opérations</h2></div><div class="panel-body" id="hist"></div></section>`;
  host.querySelector('#camp-new').addEventListener('click', () => campagneModal({ ...ctx, camps: { items: camps } }, null));
  const paintCmp = () => {
    const el = host.querySelector('#cmp');
    if (!el) return;
    const sel = camps.filter((c) => choisies.has(c.id));
    if (sel.length < 2) { el.innerHTML = '<p class="muted small">Cochez au moins deux campagnes.</p>'; return; }
    const rows = [['Équipements à inventorier', (c) => c.compteurs.total], ['Inventoriés', (c) => c.compteurs.inventories], ['Conformes', (c) => c.compteurs.conforme], ['Avec écart', (c) => c.compteurs.ecart], ['Introuvables', (c) => c.compteurs.introuvable], ['Non accessibles', (c) => c.compteurs.non_accessible], ['Restants', (c) => c.compteurs.restants], ['Nouveaux découverts', (c) => c.decouverts], ['Avancement', (c) => pct(c.compteurs.progression)]];
    el.innerHTML = `<table class="data"><thead><tr><th></th>${sel.map((c) => `<th class="n">${esc(c.nom)}</th>`).join('')}</tr></thead><tbody>${rows.map(([l, f]) => `<tr><td>${esc(l)}</td>${sel.map((c) => `<td class="n">${typeof f(c) === 'number' ? fmtNum(f(c)) : esc(f(c))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  };
  paintCmp();
  host.addEventListener('change', (ev) => {
    const cb = ev.target.closest('[data-cmp]');
    if (!cb) return;
    if (cb.checked) choisies.add(Number(cb.dataset.cmp)); else choisies.delete(Number(cb.dataset.cmp));
    paintCmp();
  });
  host.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-hist]');
    if (!b) return;
    const c = camps.find((x) => x.id === Number(b.dataset.hist));
    const ops = await api.get(`/inventaire/campagnes/${c.id}/historique?limit=300`);
    host.querySelector('#hist-panel').hidden = false;
    host.querySelector('#hist-title').textContent = `Historique des opérations · ${c.nom}`;
    host.querySelector('#hist').innerHTML = ops.length ? `<table class="data"><tbody>${ops.map((o) => `<tr><td class="nowrap">${esc(fmtDateTime(o.created_at))}</td><td>${esc(o.resume || o.action)}</td><td>${esc(o.auteur || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Aucune opération.</p>';
    host.querySelector('#hist-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

// ------------------------------------------------------------------ Rapport imprimable
async function pageRapport(ctx, host) {
  const c = ctx.camp;
  const k = c.compteurs;
  const [ecarts, introuvables, decouvertes] = await Promise.all([
    api.get(`/inventaire/campagnes/${c.id}/equipements${qs({ statut: 'ecart', pageSize: 1000 })}`),
    api.get(`/inventaire/campagnes/${c.id}/equipements${qs({ statut: 'introuvable', pageSize: 1000 })}`),
    api.get(`/inventaire/campagnes/${c.id}/decouvertes`),
  ]);
  const axe = (rows, title) => `<h2>${esc(title)}</h2><table class="data"><thead><tr><th>${esc(title.replace('Avancement par ', ''))}</th><th class="n">Total</th><th class="n">Inventoriés</th><th class="n">Écarts</th><th class="n">Introuvables</th><th class="n">Restants</th><th class="n">Avancement</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.libelle)}</td><td class="n">${fmtNum(r.total)}</td><td class="n">${fmtNum(r.inventories)}</td><td class="n">${fmtNum(r.ecart)}</td><td class="n">${fmtNum(r.introuvable)}</td><td class="n">${fmtNum(r.restants)}</td><td class="n">${esc(pct(r.progression))}</td></tr>`).join('')}</tbody></table>`;
  host.innerHTML = `<div class="page-head inv-sub no-print"><p class="muted">Rapport de campagne prêt à imprimer ou à enregistrer en PDF (« Microsoft Print to PDF »).</p><div class="actions"><button class="btn primary" id="print">${icon('print')}Imprimer ou PDF</button></div></div>
    <article class="report panel">
      <header class="report-head"><img src="logo.svg" alt="" width="40" height="40"><div><h1>${esc(c.nom)}</h1><p>${esc(CAMP[c.statut])} · ${esc(fmtDate(c.date_debut))}${c.terminee_le ? ` → ${esc(fmtDate(c.terminee_le))}` : ''} · édité le ${esc(new Date().toLocaleDateString('fr-FR'))}</p></div></header>
      <div class="report-kpis">${[['Total', k.total], ['Inventoriés', k.inventories], ['Conformes', k.conforme], ['Avec écart', k.ecart], ['Introuvables', k.introuvable], ['Non accessibles', k.non_accessible], ['Restants', k.restants], ['Découverts', c.decouverts]].map(([l, n]) => `<div><strong>${fmtNum(n)}</strong><span>${esc(l)}</span></div>`).join('')}<div><strong>${esc(pct(k.progression))}</strong><span>Avancement</span></div></div>
      ${axe(c.par_site, 'Avancement par site')}${axe(c.par_famille, 'Avancement par catégorie')}
      <h2>Écarts constatés (${fmtNum(ecarts.total)})</h2>${ecarts.items.length ? `<table class="data"><thead><tr><th>Équipement</th><th>Site</th><th>Écarts</th><th>Suivi</th></tr></thead><tbody>${ecarts.items.map((e) => `<tr><td>${esc(nameOf(e))}</td><td>${esc(whereOf(e))}</td><td>${fmtNum(e.controle.nb_ecarts)}</td><td>${e.controle.ecarts_resolus ? 'Résolu' : 'À traiter'}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Aucun.</p>'}
      <h2>Introuvables (${fmtNum(introuvables.total)})</h2>${introuvables.items.length ? `<table class="data"><thead><tr><th>Équipement</th><th>N° de série</th><th>Site attendu</th><th>Utilisateur attendu</th><th>Motif</th></tr></thead><tbody>${introuvables.items.map((e) => `<tr><td>${esc(nameOf(e))}</td><td>${esc(e.num_serie || '')}</td><td>${esc(whereOf(e))}</td><td>${esc(e.utilisateur || '')}</td><td>${esc(e.controle.motif || '')}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Aucun.</p>'}
      <h2>Nouveaux équipements découverts (${fmtNum(decouvertes.length)})</h2>${decouvertes.length ? `<table class="data"><thead><tr><th>Type</th><th>Marque, modèle</th><th>N° de série</th><th>Site</th><th>Fiche Parc</th></tr></thead><tbody>${decouvertes.map((d) => `<tr><td>${esc(d.type_equipement || '')}</td><td>${esc(materiel(d.marque, d.modele))}</td><td>${esc(d.num_serie || '')}</td><td>${esc([d.site, d.emplacement].filter(Boolean).join(' · '))}</td><td>${d.equipement_id ? 'Créée' : 'À créer'}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Aucun.</p>'}
    </article>`;
  host.querySelector('#print').addEventListener('click', () => window.print());
}
