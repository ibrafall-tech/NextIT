// Parc : équipements par famille et par type, en liste ou en cartes, avec recherche, filtres, tri et actions groupées.
import { api, qs } from '../api.js';
import { esc, icon, fmtNum, fmtDateTime, situ, controlTags, emptyState, debounce, toast, showError, menu, materiel, sectionTabs, PARC_TABS } from '../ui.js';
import { replaceHash } from '../app.js';
import { changeSituation, declarePanne } from '../machine.js';
import { device, scene } from '../illustrations.js';

const MORE_FILTERS = [
  { key: 'etat', label: 'État', liste: 'etat' },
  { key: 'statut', label: 'Statut', liste: 'statut' },
  { key: 'statut_garantie', label: 'Garantie' },
  { key: 'statut_verification', label: 'Vérification' },
  { key: 'anomalies', label: 'Fiche' },
  { key: 'doublons', label: 'Doublons' },
  { key: 'sans_inventaire', label: 'N° d\'inventaire' },
  { key: 'glpi', label: 'GLPI' },
];
const SITUATIONS = [['production', 'En production'], ['panne', 'En panne'], ['reparation', 'En réparation'], ['stock', 'En stock'], ['reforme', 'Réformés']];
const SORTS = [['updated_at|desc', 'Modifié récemment'], ['created_at|desc', 'Ajouté récemment'], ['num_inventaire|asc', 'N° inventaire'], ['situation|asc', 'Situation'], ['site|asc', 'Site'], ['fin_garantie|asc', 'Fin de garantie']];

function options(f, meta) {
  if (f.liste) return [...(meta.listes[f.liste] || []).map((v) => [v, v]), ['__vide__', 'Non renseigné']];
  switch (f.key) {
    case 'statut_verification': return meta.statuts_verification.map((s) => [s.key, s.label]);
    case 'statut_garantie': return [['Sous garantie', 'Sous garantie'], ['Expire bientôt', 'Expire bientôt'], ['Expirée', 'Expirée'], ['__vide__', 'Non calculable']];
    case 'anomalies': return [['incomplet', 'À compléter'], ['incoherent', 'Incohérences'], ['sans', 'Sans anomalie']];
    case 'doublons': return [['exacts', 'Doublon exact'], ['conflits', 'Conflit d\'identifiants'], ['avec', 'L\'un ou l\'autre']];
    case 'sans_inventaire': return [['1', 'Sans N° d\'inventaire']];
    case 'glpi': return [['liees', 'Reliés à GLPI'], ['non_liees', 'Hors GLPI']];
    default: return [];
  }
}

const opt = (value, label, current) => `<option value="${esc(value)}" ${current === value ? 'selected' : ''}>${esc(label)}</option>`;

export async function render({ el, meta, query, navigate }) {
  const state = { sort: 'updated_at', dir: 'desc', pageSize: 25, ...query, page: Number(query.page) || 1 };
  state.pageSize = Number(state.pageSize) || 25;
  const selected = new Set();
  let view = 'liste';
  try { view = localStorage.getItem('vue-parc') === 'cartes' ? 'cartes' : 'liste'; } catch { /* préférence facultative */ }
  let data = null;
  let cats = null;
  let controller = null;

  const activeMore = () => MORE_FILTERS.filter((f) => state[f.key]);
  const famLabel = (cle) => meta.familles.find((f) => f.cle === cle)?.libelle || cle;

  el.innerHTML = `
    <div class="page-head"><h1>Parc</h1>
      <div class="actions"><button class="btn tint" id="bulk-btn" hidden>Actions groupées ${icon('down')}</button><a class="btn" id="export" href="#/echanges/exporter">${icon('download')}Exporter</a></div></div>
    ${sectionTabs(PARC_TABS, 'parc', 'Parc')}
    <nav class="cat-bar" id="cats" aria-label="Catégories d'équipements"></nav>
    <div class="type-chips" id="types" hidden></div>
    <div class="toolbar">
      <input class="search" type="search" id="q" aria-label="Rechercher" placeholder="Rechercher : N° de série, utilisateur, modèle…" value="${esc(state.q || '')}">
      <select id="f-sort" aria-label="Tri">${SORTS.map(([v, l]) => opt(v, l, `${state.sort}|${state.dir}`)).join('')}</select>
      <button class="btn" id="toggle-more" aria-expanded="false">Filtres</button>
      <div class="seg" style="margin-left:auto" role="group" aria-label="Affichage"><button data-view="liste" aria-label="Liste" data-tip="Liste">${icon('list')}</button><button data-view="cartes" aria-label="Cartes" data-tip="Cartes">${icon('home')}</button></div>
    </div>
    <div class="filter-panel" id="more" hidden>
      <label class="field">Site<select data-filter="site"><option value="">Tous les sites</option>${(meta.listes.site || []).map((v) => opt(v, v, state.site)).join('')}${opt('__vide__', 'Non renseigné', state.site)}</select></label>
      <label class="field">Service<select data-filter="service"><option value="">Tous les services</option>${(meta.listes.service || []).map((v) => opt(v, v, state.service)).join('')}${opt('__vide__', 'Non renseigné', state.service)}</select></label>
      ${MORE_FILTERS.map((f) => `<label class="field">${esc(f.label)}<select data-filter="${f.key}"><option value="">Tous</option>${options(f, meta).map(([v, l]) => opt(v, l, state[f.key])).join('')}</select></label>`).join('')}</div>
    <div class="sit-bar" id="sits"></div>
    <div class="chips mb" id="chips" hidden></div>
    <div class="panel" id="results"></div>`;

  const results = el.querySelector('#results');

  function paintCategories() {
    if (!cats) return;
    // Pastilles compactes ; une famille sans équipement n'est pas affichée (l'ajout reste possible).
    const card = (key, label, ic, c, on) => `<button class="cat ${on ? 'on' : ''}" data-fam="${esc(key)}" type="button" aria-pressed="${on}">${icon(ic)}<span>${esc(label)}</span><b>${fmtNum(c.total)}</b></button>`;
    const tous = { total: cats.total, ...['production', 'panne', 'reparation', 'stock', 'reforme', 'inconnu'].reduce((o, k) => ({ ...o, [k]: cats.familles.reduce((s, f) => s + f[k], 0) + cats.sans_type[k] }), {}) };
    el.querySelector('#cats').innerHTML = card('', 'Tout le parc', 'layers', tous, !state.famille && state.type_equipement !== '__vide__')
      + cats.familles.filter((f) => f.total || state.famille === f.cle).map((f) => card(f.cle, f.libelle, f.icone || 'box', f, state.famille === f.cle)).join('')
      + (cats.sans_type.total ? card('__vide__', 'Sans type', 'tag', cats.sans_type, state.type_equipement === '__vide__') : '');
    const fam = cats.familles.find((f) => f.cle === state.famille);
    const types = el.querySelector('#types');
    types.hidden = !fam;
    if (fam) {
      types.innerHTML = `<button class="chip-btn ${!state.type_equipement ? 'on' : ''}" data-type="">Tous les types <b>${fmtNum(fam.total)}</b></button>`
        + fam.types.filter((t) => t.total || state.type_equipement === t.type).map((t) => `<button class="chip-btn ${state.type_equipement === t.type ? 'on' : ''}" data-type="${esc(t.type)}">${esc(t.type)} <b>${fmtNum(t.total)}</b></button>`).join('');
    }
    // Compteurs par situation de la catégorie affichée
    const scope = state.type_equipement && fam ? fam.types.find((t) => t.type === state.type_equipement) : fam || (state.type_equipement === '__vide__' ? cats.sans_type : tous);
    const s = scope || tous;
    el.querySelector('#sits').innerHTML = `<button class="sit ${!state.situation && !state.groupe ? 'on' : ''}" data-sit="">Toutes <b>${fmtNum(s.total)}</b></button>`
      + SITUATIONS.filter(([k]) => s[k] || state.situation === k).map(([k, l]) => `<button class="sit s-${k} ${state.situation === k ? 'on' : ''}" data-sit="${k}"><i class="led s-${k}"></i>${esc(l)} <b>${fmtNum(s[k])}</b></button>`).join('');
    // Titre et bouton d'ajout adaptés à la catégorie
    // Un seul bouton d'ajout, celui du haut, adapté à la catégorie affichée.
    const add = document.getElementById('top-add');
    if (add) {
      add.dataset.famille = fam ? fam.cle : '';
      add.dataset.type = state.type_equipement && state.type_equipement !== '__vide__' ? state.type_equipement : '';
      add.innerHTML = `${icon('plus')}<span>${add.dataset.type ? `Ajouter : ${esc(add.dataset.type.toLowerCase())}` : 'Ajouter un équipement'}</span>`;
    }
  }

  function paintChrome() {
    el.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    const labelOf = (f) => options(f, meta).find(([v]) => v === state[f.key])?.[1] ?? state[f.key];
    const chips = el.querySelector('#chips');
    const lieu = (k, l) => (state[k] ? `<span class="chip">${l} : ${esc(state[k] === '__vide__' ? 'non renseigné' : state[k])}<button data-clear="${k}" aria-label="Retirer">${icon('x')}</button></span>` : '');
    chips.innerHTML = lieu('site', 'Site') + lieu('service', 'Service') + activeMore().map((f) => `<span class="chip">${esc(f.label)} : ${esc(labelOf(f))}<button data-clear="${f.key}" aria-label="Retirer">${icon('x')}</button></span>`).join('')
      + (state.groupe ? `<span class="chip">${esc(meta.groupes_situation.find((g) => g.key === state.groupe)?.label || state.groupe)}<button data-clear="groupe" aria-label="Retirer">${icon('x')}</button></span>` : '')
      + (state.import_id ? `<span class="chip">Import n° ${esc(state.import_id)}<button data-clear="import_id" aria-label="Retirer">${icon('x')}</button></span>` : '')
      + (state.anomalie_code ? `<span class="chip">Anomalie précise<button data-clear="anomalie_code" aria-label="Retirer">${icon('x')}</button></span>` : '');
    chips.hidden = !chips.innerHTML;
    const nbFiltres = activeMore().length + (state.site ? 1 : 0) + (state.service ? 1 : 0);
    el.querySelector('#toggle-more').textContent = `Filtres${nbFiltres ? ` (${nbFiltres})` : ''}`;
    // Actions groupées : visibles seulement quand des lignes sont cochées.
    const bulk = el.querySelector('#bulk-btn');
    bulk.hidden = !selected.size;
    bulk.innerHTML = `${selected.size ? `${selected.size} sélectionné${selected.size > 1 ? 's' : ''}` : 'Actions groupées'} ${icon('down')}`;
  }

  const params = () => Object.fromEntries(Object.entries(state).filter(([k, v]) => v !== '' && v !== undefined && v !== null && !(k === 'page' && v === 1) && !(k === 'pageSize' && v === 25) && !(k === 'sort' && v === 'updated_at') && !(k === 'dir' && v === 'desc')));
  /** Filtres qui s'appliquent aussi aux compteurs des catégories. */
  const scopeParams = () => Object.fromEntries(Object.entries(params()).filter(([k]) => !['famille', 'type_equipement', 'situation', 'groupe', 'page', 'pageSize', 'sort', 'dir'].includes(k)));

  async function load() {
    replaceHash(`/parc${qs(params())}`);
    el.querySelector('#export').href = `#/echanges/exporter${qs({ ...params(), page: undefined, sort: undefined, dir: undefined, pageSize: undefined })}`;
    paintChrome();
    controller?.abort();
    controller = new AbortController();
    const url = `/equipements${qs(state)}`;
    const catUrl = `/parc/categories${qs(scopeParams())}`;
    const cached = api.cached(url);
    const cachedCats = api.cached(catUrl);
    if (cachedCats) { cats = cachedCats; paintCategories(); }
    if (cached) { data = cached; paintResults(); }
    try {
      [data, cats] = await Promise.all([api.get(url, { signal: controller.signal }), api.get(catUrl, { signal: controller.signal })]);
      paintCategories();
      paintResults();
    } catch (err) {
      if (err.name === 'AbortError') return;
      results.innerHTML = `<div class="panel-body"><div class="note alert">${esc(err.message)}</div></div>`;
    }
  }

  const showType = () => !state.type_equipement || state.type_equipement === '__vide__';
  const COLUMNS = () => [
    { key: 'num_inventaire', label: 'Équipement' }, { key: 'modele', label: 'Modèle' },
    ...(showType() ? [{ key: 'type_equipement', label: 'Type' }] : []),
    { key: 'site', label: 'Site' }, { key: 'service', label: 'Service', cls: 'hide-l' }, { key: 'utilisateur', label: 'Utilisateur', cls: 'hide-l' },
    { key: 'situation', label: 'Situation' }, { key: 'nb_erreurs', label: 'Fiche' }, { key: state.sort === 'created_at' ? 'created_at' : 'updated_at', label: state.sort === 'created_at' ? 'Ajouté le' : 'Modifié le', cls: 'hide-l' },
  ];
  const header = (c) => {
    const on = state.sort === c.key;
    return `<th class="${c.cls || ''}" aria-sort="${on ? (state.dir === 'desc' ? 'descending' : 'ascending') : 'none'}"><button data-sort="${c.key}">${esc(c.label)}${on ? (state.dir === 'desc' ? ' ▾' : ' ▴') : ''}</button></th>`;
  };

  function pager() {
    const { page, pages, total, pageSize } = data;
    const first = (page - 1) * pageSize + 1;
    const nums = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
    const buttons = nums.map((n, i) => `${i && n - nums[i - 1] > 1 ? '<span class="muted">…</span>' : ''}<button data-page="${n}" class="${n === page ? 'on' : ''}">${n}</button>`).join('');
    return `<div class="pager"><span>${fmtNum(first)} à ${fmtNum(Math.min(page * pageSize, total))} sur ${fmtNum(total)} équipements</span>
      <div class="pages"><button data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''} aria-label="Précédente">‹</button>${buttons}<button data-page="${page + 1}" ${page >= pages ? 'disabled' : ''} aria-label="Suivante">›</button>
      <select id="page-size" aria-label="Équipements par page">${[25, 50, 100].map((n) => `<option value="${n}" ${pageSize === n ? 'selected' : ''}>${n} par page</option>`).join('')}</select></div></div>`;
  }

  const shortType = (t) => (t || '').replace('Ordinateur de bureau', 'PC fixe').replace('Ordinateur portable', 'Portable');
  const name = (e) => e.num_inventaire || e.nom_hote || materiel(e.marque, e.modele) || `Fiche ${e.id}`;

  function paintResults() {
    paintChrome();
    if (data.total === 0) {
      const filtered = Object.keys(params()).length > 0;
      const type = state.type_equipement && state.type_equipement !== '__vide__' ? state.type_equipement : '';
      results.innerHTML = filtered
        ? `<div class="empty"><h2>${type ? `Aucun équipement « ${esc(type)} »` : 'Aucun équipement ici'}</h2><p>${state.q || activeMore().length || state.situation ? 'Essayez sans certains filtres.' : 'Cette catégorie est encore vide.'}</p><div class="actions">${state.q || activeMore().length || state.situation || state.site || state.service ? '<button class="btn" data-reset>Retirer les filtres</button>' : ''}<button class="btn primary" data-new-machine data-famille="${esc(state.famille || '')}" data-type="${esc(type)}" type="button">${icon('plus')}Ajouter${type ? ` : ${esc(type.toLowerCase())}` : ' un équipement'}</button></div></div>`
        : `<div class="empty">${scene()}<h2>Le parc est vide</h2><div class="actions"><a class="btn primary" href="#/echanges">Importer un fichier</a><button class="btn" data-new-machine type="button">Ajouter un équipement</button></div></div>`;
      return;
    }
    if (view === 'cartes') {
      results.innerHTML = `<div class="grid-cards">${data.items.map((e) => `<a class="m-card" href="#/machine/${e.id}">${device(e.type_equipement)}<span class="t1">${esc(name(e))}</span><span class="t2">${esc(materiel(e.marque, e.modele))}</span><div class="row between">${situ(meta, e.situation)}<span class="small muted">${esc(e.site || '')}</span></div></a>`).join('')}</div>${pager()}`;
      return;
    }
    const allOn = data.items.every((e) => selected.has(e.id));
    const cols = COLUMNS();
    results.innerHTML = `<div class="table-wrap"><table class="data parc-table">
      <thead><tr><th class="cb"><input type="checkbox" id="all" aria-label="Sélectionner la page" ${allOn ? 'checked' : ''}></th>${cols.map(header).join('')}<th></th></tr></thead>
      <tbody>${data.items.map((e) => `<tr class="link ${selected.has(e.id) ? 'sel' : ''}" data-id="${e.id}">
        <td class="cb"><input type="checkbox" data-check="${e.id}" aria-label="Sélectionner ${esc(name(e))}" ${selected.has(e.id) ? 'checked' : ''}></td>
        <td><a class="t1" href="#/machine/${e.id}">${esc(name(e))}</a>${e.num_inventaire && e.nom_hote ? `<div class="t2 mono">${esc(e.nom_hote)}</div>` : e.num_serie ? `<div class="t2 mono">${esc(e.num_serie)}</div>` : ''}</td>
        <td class="model">${esc(materiel(e.marque, e.modele))}</td>
        ${showType() ? `<td class="nowrap">${e.type_equipement ? esc(shortType(e.type_equipement)) : '<span class="muted">À classer</span>'}</td>` : ''}
        <td class="nowrap">${esc(e.site || '')}</td>
        <td class="hide-l">${esc(e.service || '')}</td>
        <td class="hide-l">${esc(e.utilisateur || '')}</td>
        <td>${situ(meta, e.situation)}</td>
        <td>${controlTags(e)}</td>
        <td class="hide-l nowrap muted">${esc(fmtDateTime(state.sort === 'created_at' ? e.created_at : e.updated_at))}</td>
        <td class="n"><button class="icon-btn boxed" data-more="${e.id}" aria-label="Actions">${icon('more')}</button></td>
      </tr>`).join('')}</tbody></table></div>${pager()}`;
  }

  function bulkMenu(anchor) {
    const ids = () => [...selected];
    const done = () => { selected.clear(); paintChrome(); };
    menu(anchor, [
      ...meta.situations.filter((s) => ['production', 'stock', 'reparation', 'reforme'].includes(s.key)).map((s) => ({ label: s.label, led: s.key, action: () => changeSituation(ids(), s, done) })),
      ...meta.statuts_verification.map((s) => ({
        label: `Fiche : ${s.label}`,
        action: async () => {
          try {
            const r = await api.post('/equipements/statut', { ids: ids(), statut: s.key });
            if (r.refuses.length) toast(`${r.modifies} mise(s) à jour, ${r.refuses.length} refusée(s).`, 'warn', r.refuses.slice(0, 4).map((x) => `${x.num_inventaire || `Fiche ${x.id}`} : ${x.motifs[0]}`));
            else toast(`${r.modifies} fiche(s) mise(s) à jour.`);
            done();
          } catch (err) { showError(err); }
        },
      })),
    ]);
  }

  function reset() {
    const keep = { famille: state.famille, type_equipement: state.type_equipement };
    for (const k of Object.keys(state)) delete state[k];
    Object.assign(state, { sort: 'updated_at', dir: 'desc', pageSize: 25, page: 1, ...keep });
    el.querySelectorAll('.toolbar select:not(#f-sort), [data-filter]').forEach((s) => { s.selectedIndex = 0; });
    el.querySelector('#q').value = '';
    load();
  }
  const set = (key, value) => { state[key] = value; state.page = 1; load(); };

  el.querySelector('#cats').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-fam]');
    if (!b) return;
    selected.clear();
    if (b.dataset.fam === '__vide__') { state.famille = ''; state.type_equipement = '__vide__'; }
    else { state.famille = b.dataset.fam; state.type_equipement = ''; }
    state.situation = ''; state.groupe = '';
    state.page = 1;
    load();
  });
  el.querySelector('#types').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-type]');
    if (!b) return;
    set('type_equipement', b.dataset.type);
  });
  el.querySelector('#sits').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-sit]');
    if (!b || b.disabled) return;
    state.groupe = '';
    set('situation', b.dataset.sit);
  });
  el.querySelector('#q').addEventListener('input', debounce((ev) => set('q', ev.target.value)));
  el.querySelector('#f-sort').addEventListener('change', (ev) => { [state.sort, state.dir] = ev.target.value.split('|'); load(); });
  el.querySelector('#bulk-btn').addEventListener('click', (ev) => bulkMenu(ev.currentTarget));
  el.querySelector('#toggle-more').addEventListener('click', (ev) => {
    const more = el.querySelector('#more');
    more.hidden = !more.hidden;
    ev.currentTarget.setAttribute('aria-expanded', String(!more.hidden));
  });
  el.querySelectorAll('[data-filter]').forEach((s) => s.addEventListener('change', () => set(s.dataset.filter, s.value)));
  el.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
    view = b.dataset.view;
    try { localStorage.setItem('vue-parc', view); } catch { /* préférence facultative */ }
    paintResults();
  }));
  el.querySelector('#chips').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-clear]');
    if (!b) return;
    delete state[b.dataset.clear];
    const s = el.querySelector(`[data-filter="${b.dataset.clear}"]`);
    if (s) s.value = '';
    state.page = 1;
    load();
  });
  results.addEventListener('change', (ev) => {
    if (ev.target.id === 'page-size') { state.pageSize = Number(ev.target.value); state.page = 1; load(); }
  });
  results.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-reset]')) { reset(); return; }
    const sort = ev.target.closest('[data-sort]');
    if (sort) {
      state.dir = state.sort === sort.dataset.sort && state.dir !== 'desc' ? 'desc' : 'asc';
      state.sort = sort.dataset.sort;
      load();
      return;
    }
    const page = ev.target.closest('[data-page]');
    if (page) { state.page = Number(page.dataset.page); load(); window.scrollTo(0, 0); return; }
    if (ev.target.id === 'all') {
      data.items.forEach((e) => (ev.target.checked ? selected.add(e.id) : selected.delete(e.id)));
      paintResults();
      return;
    }
    const cb = ev.target.closest('[data-check]');
    if (cb) {
      const id = Number(cb.dataset.check);
      if (cb.checked) selected.add(id); else selected.delete(id);
      cb.closest('tr').classList.toggle('sel', cb.checked);
      paintChrome();
      return;
    }
    const more = ev.target.closest('[data-more]');
    if (more) {
      const e = data.items.find((x) => x.id === Number(more.dataset.more));
      menu(more, [
        { label: 'Ouvrir la fiche', icon: 'parc', action: () => navigate(`/machine/${e.id}`) },
        ...(e.situation !== 'reforme' && !e.panne_id ? [{ label: 'Déclarer une panne', icon: 'panne', action: () => declarePanne(meta, e) }] : []),
        ...meta.situations.filter((s) => ['production', 'stock', 'reparation', 'reforme'].includes(s.key) && s.key !== e.situation).map((s) => ({ label: s.label, led: s.key, action: () => changeSituation([e.id], s) })),
      ]);
      return;
    }
    if (ev.target.closest('td.cb') || ev.target.closest('a') || ev.target.closest('button')) return;
    const row = ev.target.closest('tr[data-id]');
    if (row) navigate(`/machine/${row.dataset.id}`);
  });

  const onChange = () => { Promise.all([api.get(`/equipements${qs(state)}`), api.get(`/parc/categories${qs(scopeParams())}`)]).then(([d, c]) => { data = d; cats = c; paintCategories(); paintResults(); }).catch(() => {}); };
  document.addEventListener('data-changed', onChange);
  await load();
  return () => document.removeEventListener('data-changed', onChange);
}
