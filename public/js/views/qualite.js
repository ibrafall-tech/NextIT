// Qualité des fiches : informations à compléter, incohérences, doublons exacts, conflits d'identifiants, validation.
import { api, qs } from '../api.js';
import { esc, icon, fmtNum, fmtDate, plural, emptyState, verifTag, confirmDialog, toast, showError, modal, situ, materiel } from '../ui.js';
import { meter } from '../charts.js';

const CODES = {
  hors_liste: 'Valeur absente des listes', serie_generique: 'N° de série non exploitable', annee_future: 'Année de production future',
  achat_futur: 'Date d\'achat future', production_apres_achat: 'Production après l\'achat', garantie_absente: 'Garantie non renseignée',
  achat_absent: 'Date d\'achat non renseignée', reforme_affecte: 'Réformé mais affecté à quelqu\'un', stock_affecte: 'En stock mais affecté à quelqu\'un',
  neuf_ancien: 'État « Neuf » incohérent', ligne_exemple: 'Ligne d\'exemple du modèle',
};

function tabs(active, q) {
  const list = [
    ['completer', 'À compléter', '/qualite', q.incompletes],
    ['incoherences', 'Incohérences', '/qualite/incoherences', q.incoherentes],
    ['doublons', 'Doublons exacts', '/qualite/doublons', q.doublons_exacts],
    ['conflits', 'Conflits d\'identifiants', '/qualite/conflits', q.conflits],
    ['validation', 'Validation', '/qualite/validation', null],
  ];
  return `<div class="tabs mb">${list.map(([k, l, h, n]) => `<a href="#${h}" class="${active === k || (active === 'groupe' && k === 'doublons') ? 'on' : ''}">${esc(l)}${n ? ` <span class="tab-n">${fmtNum(n)}</span>` : ''}</a>`).join('')}</div>`;
}

async function fetchAll(params) {
  const first = await api.get(`/equipements${qs({ ...params, pageSize: 1000, page: 1 })}`);
  let items = first.items;
  for (let p = 2; p <= first.pages; p++) items = items.concat((await api.get(`/equipements${qs({ ...params, pageSize: 1000, page: p })}`)).items);
  return items;
}

const name = (e) => e.num_inventaire || e.nom_hote || materiel(e.marque, e.modele) || `Fiche ${e.id}`;

/** Liste paginée de fiches avec leurs anomalies d'une nature donnée. */
async function anomalyList(el, meta, { title, chips, filter, nature, emptyTitle, emptyText }) {
  const state = { chip: '', page: 1 };
  el.innerHTML = `<p class="muted mb">${esc(title)}</p><div class="chips-row mb" id="chips"></div><div class="panel" id="list"></div>`;
  const list = el.querySelector('#list');
  el.querySelector('#chips').innerHTML = `<button class="chip-btn on" data-c="">Toutes</button>${chips.map(([k, l, n]) => `<button class="chip-btn" data-c="${esc(k)}">${esc(l)} <b>${fmtNum(n)}</b></button>`).join('')}`;
  async function load() {
    const d = await api.get(`/equipements${qs({ ...filter(state.chip), details: 1, pageSize: 50, page: state.page, sort: 'num_inventaire', dir: 'asc' })}`);
    list.innerHTML = d.items.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Équipement</th><th>${nature === 'incomplet' ? 'Champs manquants' : 'À corriger'}</th><th>Situation</th><th></th></tr></thead>
      <tbody>${d.items.map((e) => `<tr><td><a class="t1" href="#/machine/${e.id}">${esc(name(e))}</a><div class="t2">${esc([e.type_equipement || 'Type à classer', e.marque, e.modele].filter(Boolean).join(', '))}</div></td>
        <td>${nature === 'incomplet'
    ? `<div class="tags">${e.anomalies.filter((a) => a.code === 'champ_obligatoire').map((a) => `<span class="tag">${esc(meta.champs.find((f) => f.key === a.field)?.label || a.field)}</span>`).join('')}</div>`
    : e.anomalies.filter((a) => a.nature !== 'incomplet').map((a) => `<div>${esc(a.message)}</div>`).join('')}</td>
        <td>${situ(meta, e.situation)}</td>
        <td class="n"><a class="btn sm" href="#/machine/${e.id}">Ouvrir</a></td></tr>`).join('')}</tbody></table></div>
      ${d.pages > 1 ? `<div class="pager"><span>${plural(d.total, 'fiche', 'fiches')}, page ${d.page} sur ${d.pages}</span><div class="actions"><button class="btn sm" data-p="${d.page - 1}" ${d.page <= 1 ? 'disabled' : ''}>Précédente</button><button class="btn sm" data-p="${d.page + 1}" ${d.page >= d.pages ? 'disabled' : ''}>Suivante</button></div></div>` : ''}`
      : emptyState(emptyTitle, emptyText);
  }
  el.querySelector('#chips').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-c]');
    if (!b) return;
    state.chip = b.dataset.c;
    state.page = 1;
    el.querySelectorAll('#chips .chip-btn').forEach((x) => x.classList.toggle('on', x === b));
    load();
  });
  list.addEventListener('click', (ev) => {
    const p = ev.target.closest('[data-p]');
    if (p) { state.page = Number(p.dataset.p); load(); }
  });
  await load();
  return load;
}

function completerTab(el, meta, q) {
  const label = (k) => meta.champs.find((f) => f.key === k)?.label || k;
  const chips = Object.entries(q.manquants || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, label(k), n]);
  return anomalyList(el, meta, {
    title: 'Fiches importables mais incomplètes : il manque des informations obligatoires. Elles restent dans le parc ; complétez-les quand l\'information est connue.',
    chips, nature: 'incomplet',
    filter: (c) => (c ? { anomalie_code: 'champ_obligatoire', anomalie_champ: c } : { anomalies: 'incomplet' }),
    emptyTitle: 'Aucune fiche à compléter', emptyText: 'Toutes les informations obligatoires sont renseignées.',
  });
}

function incoherencesTab(el, meta, q) {
  const chips = Object.entries(q.incoherences || {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, CODES[k] || k, n]);
  return anomalyList(el, meta, {
    title: 'Valeurs présentes mais contradictoires, impossibles ou absentes des listes de référence.',
    chips, nature: 'incoherent',
    filter: (c) => (c ? { anomalie_code: c } : { anomalies: 'incoherent' }),
    emptyTitle: 'Aucune incohérence', emptyText: 'Les valeurs renseignées sont cohérentes entre elles.',
  });
}

const partage = (g) => g.partages.map((p) => `<span class="ident"><small>${esc(p.libelle)}</small><b class="mono">${esc(p.valeur)}</b></span>`).join('');

/** Groupes de fiches partageant un identifiant (doublons exacts ou conflits). */
async function groupsTab(el, meta, nature) {
  const state = { statut: 'a_traiter' };
  const intro = nature === 'exact'
    ? 'Des fiches portent exactement le même identifiant, sans contradiction : le même équipement est probablement enregistré plusieurs fois.'
    : 'Un identifiant est partagé alors qu\'un autre identifiant diffère (par exemple, même N° d\'inventaire mais N° de série différents) : ce sont probablement des équipements distincts dont une référence est fausse. Rien n\'est fusionné automatiquement.';
  el.innerHTML = `<p class="muted mb">${esc(intro)}</p><div class="toolbar">
      <div class="seg" id="st">${[['a_traiter', 'À traiter'], ['verification', 'À vérifier sur place'], ['resolus', 'Équipements distincts']].map(([k, l]) => `<button data-s="${k}" class="${k === state.statut ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div><div id="list"></div>`;
  const list = el.querySelector('#list');
  async function load() {
    const d = await api.get(`/doublons${qs({ nature, statut: state.statut })}`);
    list.innerHTML = d.items.length ? `<div class="groups">${d.items.slice(0, 200).map((g) => `<a class="group-card panel" href="#/qualite/groupe${qs({ cle: g.cle })}">
        <div class="group-head">${partage(g)}<span class="tag ${nature === 'exact' ? 'alert' : 'warn'}">${plural(g.ids.length, 'fiche', 'fiches')}</span></div>
        ${g.contradictions.length ? `<div class="small muted">${esc(g.contradictions.map((c) => `${c.libelle} différent${c.valeurs.length > 2 ? 's' : ''}`).join(', '))}${g.ids.length > 5 ? ' : ce numéro ressemble à un numéro de commande ou de lot' : ''}</div>` : ''}
        <div class="group-members">${g.fiches.slice(0, 4).map((f) => `<span>${esc((g.partages.some((p) => p.type === 'inventaire') ? f.nom_hote : null) || f.num_inventaire || f.nom_hote || `Fiche ${f.id}`)}<small>${esc(materiel(f.marque, f.modele))}${f.num_serie ? ` · ${esc(f.num_serie)}` : ''}</small></span>`).join('')}${g.fiches.length > 4 ? `<span class="muted">et ${g.fiches.length - 4} autre(s)</span>` : ''}</div>
        ${g.decision ? `<div class="t2">Décision : ${esc(meta.decisions_doublons[g.decision.decision] || g.decision.decision)}${g.decision.perimee ? ' (à revoir : les fiches du groupe ont changé)' : ''}</div>` : ''}
      </a>`).join('')}</div>${d.items.length > 200 ? '<p class="muted small mt">Les 200 premiers groupes sont affichés.</p>' : ''}`
      : `<div class="panel">${emptyState(nature === 'exact' ? 'Aucun doublon exact' : 'Aucun conflit d\'identifiants', state.statut === 'a_traiter' ? 'Les identifiants (N° de série, N° d\'inventaire, UUID, identifiant GLPI, adresse MAC) sont uniques.' : '')}</div>`;
  }
  el.querySelector('#st').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-s]');
    if (!b) return;
    state.statut = b.dataset.s;
    el.querySelectorAll('#st button').forEach((x) => x.classList.toggle('on', x === b));
    load();
  });
  await load();
  return load;
}

/** Comparaison côte à côte des fiches d'un groupe, décisions et fusion contrôlée. */
async function groupPage(el, meta, cle, navigate) {
  const g = await api.get(`/doublons/groupe${qs({ cle })}`);
  const fiches = g.fiches;
  const back = g.nature === 'exact' ? '/qualite/doublons' : '/qualite/conflits';
  const show = (champ, v) => {
    if (v === null || v === undefined || v === '') return '<span class="none">Vide</span>';
    const f = meta.champs.find((x) => x.key === champ);
    return esc(f?.type === 'date' ? fmtDate(v) : v).replace(/\n/g, '<br>');
  };
  const many = fiches.length > 8;
  el.innerHTML = `<p class="small mb"><a href="#${back}">${icon('left')} Revenir à la liste</a></p>
    <div class="page-head"><div><h2 style="font-size:22px">${esc(g.nature_libelle)}</h2><div class="row mt">${partage(g)}</div>
      ${g.contradictions.length ? `<p class="mt">${esc(g.contradictions.map((c) => `${c.libelle} : ${c.valeurs.length} valeurs différentes`).join(' ; '))}</p>` : ''}</div>
      <div class="actions"><button class="btn" data-d="distincts">Équipements distincts</button><button class="btn" data-d="verification_manuelle">À vérifier sur place</button>${fiches.length >= 2 ? '<button class="btn primary" id="merge">Fusionner deux fiches…</button>' : ''}</div></div>
    ${g.nature === 'exact' && g.comparaison.some((c) => ['nom_hote', 'utilisateur', 'modele'].includes(c.champ) && c.etat === 'different') ? `<div class="note warn mb"><strong>À vérifier avant de fusionner</strong>L'identifiant est identique, mais ${esc(g.comparaison.filter((c) => ['nom_hote', 'utilisateur', 'modele'].includes(c.champ) && c.etat === 'different').map((c) => c.libelle.toLowerCase()).join(', '))} diffèrent : il peut s'agir d'équipements distincts dont le N° a été mal saisi. Dans ce cas, choisissez « Équipements distincts » et corrigez le N° sur les fiches.</div>` : ''}
    ${g.decision && !g.decision.perimee ? `<div class="note mb"><strong>Décision :${esc(meta.decisions_doublons[g.decision.decision] || g.decision.decision)}</strong>${esc(g.decision.commentaire || '')} <button class="btn sm quiet" id="undo">Annuler la décision</button></div>` : ''}
    <section class="panel"><div class="panel-body flush"><div class="table-wrap"><table class="data compare">
      <thead><tr><th>Champ</th>${fiches.map((f) => `<th><a href="#/machine/${f.id}">${esc(name(f))}</a></th>`).join('')}</tr></thead>
      <tbody>${g.comparaison.filter((c) => c.etat !== 'vide').map((c) => `<tr class="${c.etat === 'different' ? 'diff' : ''}"><td class="muted nowrap">${esc(c.libelle)}</td>${c.valeurs.map((v) => `<td class="${c.etat === 'different' ? 'diff' : c.etat === 'complementaire' ? 'only' : ''}">${show(c.champ, v)}</td>`).join('')}</tr>`).join('')}
      <tr><td class="muted nowrap">Situation</td>${fiches.map((f) => `<td>${situ(meta, f.situation)}</td>`).join('')}</tr>
      <tr><td class="muted nowrap">Interventions</td>${fiches.map((f) => `<td>${fmtNum(g.maintenances[f.id] || 0)}</td>`).join('')}</tr>
      </tbody></table></div></div></section>
    ${many ? '<p class="small muted mt">Beaucoup de fiches partagent cet identifiant : il s\'agit le plus souvent d\'un numéro de commande ou de lot saisi à la place d\'un N° d\'inventaire. Corrigez l\'identifiant sur les fiches concernées, ou marquez-les comme distinctes.</p>' : ''}`;

  el.querySelectorAll('[data-d]').forEach((btn) => btn.addEventListener('click', async () => {
    const d = btn.dataset.d;
    const r = await confirmDialog({
      title: meta.decisions_doublons[d],
      message: d === 'distincts' ? 'Ce groupe ne sera plus signalé, tant que les mêmes fiches partagent cet identifiant.' : 'La décision est notée dans l\'historique de chaque fiche.',
      confirmLabel: 'Enregistrer la décision', input: { label: 'Commentaire', placeholder: '' },
    });
    if (!r) return;
    try {
      await api.post('/doublons/decision', { cle, decision: d, commentaire: r.value || undefined });
      toast('Décision enregistrée.');
      navigate(back);
    } catch (err) { showError(err); }
  }));
  el.querySelector('#undo')?.addEventListener('click', async () => {
    try { await api.del(`/doublons/decision${qs({ cle })}`); toast('Décision annulée.'); navigate(`/qualite/groupe${qs({ cle })}`); } catch (err) { showError(err); }
  });
  el.querySelector('#merge')?.addEventListener('click', () => mergeDialog(meta, fiches, navigate));
}

/** Fusion de deux fiches choisies, avec le choix de la valeur gardée pour chaque champ différent. */
function mergeDialog(meta, fiches, navigate) {
  const opts = fiches.map((f) => `<option value="${f.id}">${esc(name(f))}</option>`).join('');
  const dlg = modal({
    title: 'Fusionner deux fiches',
    body: `<div class="form-grid"><label class="field">Fiche gardée<select id="m-keep">${opts}</select></label>
      <label class="field">Fiche écartée<select id="m-other">${opts}</select></label></div>
      <div id="m-fields" class="mt"></div>
      <div class="form-grid mt"><label class="field">Que faire de la fiche écartée ?<select id="m-trait"><option value="archiver">L'écarter (restaurable)</option><option value="supprimer">La supprimer définitivement</option></select></label>
      <label class="field">Commentaire<input type="text" id="m-comment" maxlength="300"></label></div>
      <p class="small muted mt">Pannes et interventions sont rattachées à la fiche gardée.</p>`,
    footer: '<button class="btn" data-close>Annuler</button><button class="btn primary" id="m-ok">Fusionner</button>',
  });
  dlg.el.querySelector('.modal').classList.add('wide');
  const keepSel = dlg.el.querySelector('#m-keep');
  const otherSel = dlg.el.querySelector('#m-other');
  if (fiches[1]) otherSel.value = String(fiches[1].id);
  const paint = () => {
    const keep = fiches.find((f) => f.id === Number(keepSel.value));
    const other = fiches.find((f) => f.id === Number(otherSel.value));
    if (!keep || !other || keep.id === other.id) { dlg.el.querySelector('#m-fields').innerHTML = '<p class="note warn">Choisissez deux fiches différentes.</p>'; return; }
    const diffs = meta.champs.filter((c) => (keep[c.key] ?? '') !== '' && (other[c.key] ?? '') !== '' && String(keep[c.key]) !== String(other[c.key]));
    dlg.el.querySelector('#m-fields').innerHTML = diffs.length ? `<table class="data compare"><thead><tr><th>Champ</th><th>Gardée</th><th>Écartée</th></tr></thead><tbody>${diffs.map((c) => `<tr><td class="muted">${esc(c.label)}</td>
        <td><label><input type="radio" name="ch-${c.key}" value="conserver" checked> ${esc(keep[c.key])}</label></td><td><label><input type="radio" name="ch-${c.key}" value="autre"> ${esc(other[c.key])}</label></td></tr>`).join('')}</tbody></table>`
      : '<p class="muted small">Aucune valeur contradictoire : les champs vides de la fiche gardée seront complétés.</p>';
  };
  keepSel.addEventListener('change', paint);
  otherSel.addEventListener('change', paint);
  paint();
  dlg.el.querySelector('#m-ok').addEventListener('click', async () => {
    const keepId = Number(keepSel.value);
    const otherId = Number(otherSel.value);
    if (keepId === otherId) return;
    const choix = Object.fromEntries([...dlg.el.querySelectorAll('#m-fields input[type=radio]:checked')].map((r) => [r.name.slice(3), r.value]));
    try {
      await api.post('/doublons/fusion', { keepId, otherId, choix, traitement: dlg.el.querySelector('#m-trait').value, commentaire: dlg.el.querySelector('#m-comment').value.trim() || undefined });
      dlg.close();
      toast('Fiches fusionnées.');
      navigate(`/machine/${keepId}`);
    } catch (err) { showError(err); }
  });
}

async function validationTab(el, meta) {
  const d = await api.get('/tableau-de-bord');
  const v = d.qualite.verification;
  el.innerHTML = `<div class="cols cols-2">
      <section class="panel"><div class="panel-head"><div><h2>Avancement</h2><p>${d.qualite.score !== null ? `${fmtNum(d.qualite.score)} % de fiches sans problème bloquant` : ''}</p></div></div>
        <div class="panel-body stack">${d.qualite.score !== null ? meter(d.qualite.score) : ''}<div class="facts">${meta.statuts_verification.map((s) => `<a class="fact" href="#/parc${qs({ statut_verification: s.key })}"><strong>${fmtNum(v[s.key])}</strong><span>${esc(s.label)}</span></a>`).join('')}</div></div></section>
      <section class="panel"><div class="panel-head"><div><h2>Valider par lot</h2><p>Seules les fiches sans blocage sont concernées. Chaque changement est tracé.</p></div></div>
        <div class="panel-body stack">
          <div class="row between"><span>Fiches à vérifier ou en cours, complètes, sans doublon ni conflit</span><button class="btn" id="b1">Valider ces fiches</button></div>
          <div class="row between"><span>Fiches validées</span><button class="btn" id="b2">Marquer prêtes pour GLPI</button></div>
        </div></section></div>`;
  async function bulk(target, sources, keep, title) {
    const lists = await Promise.all(sources.map((s) => fetchAll({ statut_verification: s })));
    const candidates = lists.flat().filter(keep);
    if (!candidates.length) { toast('Aucune fiche éligible pour le moment.', 'warn'); return; }
    const ok = await confirmDialog({ title, message: `<p><b>${fmtNum(candidates.length)}</b> fiche(s) changeront de statut.</p>`, confirmLabel: title });
    if (!ok) return;
    try {
      const r = await api.post('/equipements/statut', { ids: candidates.map((e) => e.id), statut: target, commentaire: 'Validation par lot' });
      toast(`${fmtNum(r.modifies)} fiche(s) mise(s) à jour.${r.refuses.length ? ` ${r.refuses.length} refusée(s).` : ''}`, r.refuses.length ? 'warn' : 'ok');
    } catch (err) { showError(err); }
  }
  const clean = (e) => e.nb_erreurs === 0 && e.doublons.exacts === 0 && e.doublons.conflits === 0;
  el.querySelector('#b1').addEventListener('click', () => bulk('valide', ['a_verifier', 'en_cours'], clean, 'Valider ces fiches'));
  el.querySelector('#b2').addEventListener('click', () => bulk('pret_export', ['valide'], clean, 'Marquer prêtes pour GLPI'));
  return () => validationTab(el, meta);
}

export async function render({ el, meta, params, query, navigate }) {
  const d = await api.get('/tableau-de-bord');
  const q = d.qualite;
  el.innerHTML = `<div class="page-head"><h1>Qualité des fiches</h1></div>${tabs(params.tab, q)}<div id="tab"></div>`;
  const tab = el.querySelector('#tab');
  let reload = null;
  if (params.tab === 'groupe') await groupPage(tab, meta, query.cle || '', navigate);
  else if (params.tab === 'doublons') reload = await groupsTab(tab, meta, 'exact');
  else if (params.tab === 'conflits') reload = await groupsTab(tab, meta, 'conflit');
  else if (params.tab === 'incoherences') reload = await incoherencesTab(tab, meta, q);
  else if (params.tab === 'validation') reload = await validationTab(tab, meta);
  else reload = await completerTab(tab, meta, q);
  const onChange = () => reload?.();
  document.addEventListener('data-changed', onChange);
  return () => document.removeEventListener('data-changed', onChange);
}
