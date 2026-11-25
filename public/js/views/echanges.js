// Import et export : fichiers GLPI et classeurs, en entrée comme en sortie.
import { api, qs } from '../api.js';
import { esc, fmtNum, fmtDate, fmtDateTime, plural, toast, showError, confirmDialog, emptyState } from '../ui.js';
import { setLeaveGuard, reloadMeta } from '../app.js';

const STATUS = {
  nouveau: { label: 'Nouvelle', cls: 'ok' }, existant: { label: 'Déjà importée', cls: '' }, correspondance: { label: 'Correspondance exacte', cls: '' },
  doublon_fichier: { label: 'Doublon dans le fichier', cls: 'warn' }, conflit: { label: 'Conflit d\'identifiants', cls: 'warn' },
  invalide: { label: 'Inexploitable', cls: 'alert' }, exemple: { label: 'Ligne d\'exemple', cls: '' },
};
const MAINT_STATUS = {
  nouveau: { label: 'À importer', cls: 'ok' }, invalide: { label: 'Invalide', cls: 'alert' }, inconnu: { label: 'Machine inconnue', cls: 'alert' },
  existant: { label: 'Déjà présente', cls: '' }, exemple: { label: 'Ligne d\'exemple', cls: '' },
};
const PAGE = 100;

const tabs = (active) => `<div class="tabs mb">${[['importer', 'Importer', '/echanges'], ['exporter', 'Exporter', '/echanges/exporter'], ['historique', 'Historique', '/echanges/historique']].map(([k, l, h]) => `<a href="#${h}" class="${active === k ? 'on' : ''}">${l}</a>`).join('')}</div>`;

async function importTab(el, ctx) {
  if (ctx.embedded) {
    el.innerHTML = `<div style="max-width:720px"><label class="drop" id="drop" for="file"><h2>Déposez le fichier GLPI ici</h2><p>Ou cliquez pour le choisir. CSV, SLK ou XLSX.</p>
        <input type="file" id="file" accept=".xlsx,.csv,.slk" hidden></label>
      <label class="field" style="margin-top:12px">Objets GLPI contenus dans le fichier
        <select id="objet"><option value="">Détecter à partir de la colonne Type</option>${ctx.meta.objets_glpi.map((o) => `<option value="${o.key}">${esc(o.label)}</option>`).join('')}</select></label>
      <div id="status" style="margin-top:10px"></div></div>`;
    return bindDrop(el, ctx);
  }
  const glpi = (await api.get('/tableau-de-bord')).glpi;
  el.innerHTML = `<div class="cols cols-2">
      <section class="stack">
        <label class="drop" id="drop" for="file"><h2>Déposez votre fichier ici</h2><p>Ou cliquez pour le choisir. Formats acceptés : CSV, SLK et XLSX.</p>
          <input type="file" id="file" accept=".xlsx,.csv,.slk" hidden></label>
        <label class="field">Objets GLPI contenus dans le fichier
          <select id="objet"><option value="">Détecter à partir de la colonne Type</option>${ctx.meta.objets_glpi.map((o) => `<option value="${o.key}">${esc(o.label)}</option>`).join('')}</select>
          <span class="hint">Utile pour un export GLPI : ses identifiants sont propres à chaque type d'objet. Une liste d'ordinateurs est reconnue seule.</span></label>
        <div id="status"></div>
      </section>
      <section class="panel"><div class="panel-head"><h2>Récupérer le parc depuis GLPI</h2></div>
        <div class="panel-body stack">
          <ol class="steps"><li>Dans GLPI, ouvrez la liste à reprendre (Parc, puis Ordinateurs par exemple).</li>
            <li>Affichez les colonnes utiles : ID, Nom, Statut, Fabricant, Modèle, Type, Numéro de série, Numéro d'inventaire, Lieu, Groupe, Utilisateur.</li>
            <li>Lancez l'export de toutes les pages au format CSV.</li>
            <li>Déposez le fichier ici. Vous vérifiez tout avant que rien ne soit enregistré.</li></ol>
          <p class="note">Une fiche déjà suivie n'est jamais écrasée sans votre accord. Sa ligne GLPI la relie au parc, ce qui permet de retrouver les écarts à l'import suivant.</p>
          <div class="facts"><a class="fact" href="#/parc?glpi=liees"><strong>${fmtNum(glpi.liees)}</strong><span>reliées à GLPI</span></a><a class="fact" href="#/parc?glpi=non_liees"><strong>${fmtNum(glpi.non_liees)}</strong><span>hors GLPI</span></a></div>
        </div></section></div>`;
  return bindDrop(el, ctx);
}

function bindDrop(el, ctx) {
  const input = el.querySelector('#file');
  const drop = el.querySelector('#drop');
  const status = el.querySelector('#status');
  async function send(file) {
    if (!file) return;
    if (!/\.(xlsx|csv|slk)$/i.test(file.name)) { status.innerHTML = '<div class="note alert"><strong>Ce format n\'est pas accepté.</strong>Utilisez un fichier .csv, .slk ou .xlsx. Un ancien .xls doit d\'abord être réenregistré en .xlsx.</div>'; return; }
    status.innerHTML = `<div class="note">Lecture de « ${esc(file.name)} ».</div>`;
    const fd = new FormData();
    fd.append('objet', el.querySelector('#objet').value);
    fd.append('fichier', file);
    try {
      preview(el, ctx, await api.post('/imports', fd));
    } catch (err) {
      status.innerHTML = `<div class="note alert"><strong>Ce fichier n'a pas pu être importé.</strong>${esc(err.message)}</div>`;
    }
  }
  input.addEventListener('change', () => send(input.files[0]));
  drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('over'); send(ev.dataTransfer.files[0]); });
}

function preview(el, ctx, an) {
  const { meta } = ctx;
  const actions = {};
  const actionsMaint = {};
  an.lignes.forEach((l) => { actions[l.index] = l.action_defaut; });
  an.maintenances.forEach((m) => { actionsMaint[m.index] = m.action_defaut; });
  const chosenLists = new Set(an.listes_nouvelles.map((l) => `${l.categorie}|${l.valeur}`));
  const catLabel = Object.fromEntries(meta.categories_listes.map((c) => [c.key, c.label]));
  const r = an.resume;
  let filter = 'tous';
  let page = 1;
  let finished = false;
  setLeaveGuard((silent) => finished || (!silent && window.confirm('L\'import n\'est pas confirmé. Vous pourrez le reprendre depuis l\'historique. Quitter ?')));

  const vg = an.valeurs_glpi;
  const corr = { types: {}, statuts: {}, lieux: {} };
  if (vg) {
    vg.types.forEach((t) => { corr.types[t.cle] = t.type || ''; });
    vg.statuts.forEach((t) => { corr.statuts[t.cle] = t.statut ? { statut: t.statut, etat: t.etat || null } : ''; });
    vg.lieux.forEach((t) => { corr.lieux[t.cle] = t.choix; });
  }
  const typeOptions = (current) => `<option value="">À classer (laisser vide)</option>${meta.familles.map((f) => {
    const ts = meta.types.filter((t) => t.famille === f.cle && (t.actif || t.type === current));
    return ts.length ? `<optgroup label="${esc(f.libelle)}">${ts.map((t) => `<option ${t.type === current ? 'selected' : ''}>${esc(t.type)}</option>`).join('')}</optgroup>` : '';
  }).join('')}`;
  const statutOptions = (cur) => `<option value="">À préciser (laisser vide)</option>${(meta.listes.statut || []).map((st) => `<option ${st === cur ? 'selected' : ''}>${esc(st)}</option>`).join('')}`;
  const etatOptions = (cur) => `<option value="">État inchangé</option>${(meta.listes.etat || []).map((st) => `<option ${st === cur ? 'selected' : ''}>${esc(st)}</option>`).join('')}`;
  const fact = (key, n, label, cls = '') => `<button class="fact ${cls}" data-jump="${key}" ${n ? '' : 'disabled'}><strong>${fmtNum(n)}</strong><span>${label}</span></button>`;
  const inv = an.feuilles.find((f) => f.type === 'inventaire');
  const lecture = an.lecture;

  el.innerHTML = `
    <div class="page-head"><div><h2 style="font-size:22px">${esc(an.fichier)}</h2>
      <p>${an.format === 'glpi' ? `Export GLPI reconnu${an.objet_glpi ? ` : ${esc((meta.objets_glpi.find((o) => o.key === an.objet_glpi)?.label || an.objet_glpi).toLowerCase())}` : ''}.` : 'Classeur reconnu.'} ${plural(r.lignes, 'ligne', 'lignes')} d'équipements. Rien n'est enregistré avant votre confirmation.</p></div>
      <div class="actions"><button class="btn" id="cancel">Annuler l'import</button><button class="btn primary" id="confirm">Importer</button></div></div>
    <div class="panel mb"><div class="panel-body"><div class="facts import-facts">
      ${fact('nouveau', r.nouveau, `nouvelles${r.a_completer ? `, dont ${fmtNum(r.a_completer)} à compléter` : ''}`, 'ok')}
      ${fact('existant', r.existant, `déjà importées${r.ecarts_glpi ? `, ${fmtNum(r.ecarts_glpi)} avec écarts` : ''}`)}
      ${fact('correspondance', r.correspondance, 'correspondances exactes')}
      ${fact('doublon_fichier', r.doublon_fichier, 'doublons dans le fichier', 'warn')}
      ${fact('conflit', r.conflit, "conflits d'identifiants", 'warn')}
      ${fact('invalide', r.invalide, 'inexploitables', 'alert')}
      ${an.format === 'glpi' ? `<div class="fact"><strong>${fmtNum(r.absents_glpi)}</strong><span>absentes de ce fichier</span></div>` : ''}
    </div></div></div>

    <div class="cols cols-2 mb" style="align-items:start">
      <details class="panel" ${lecture?.nb_mal_alignees ? 'open' : ''}><summary class="panel-body"><b>Lecture du fichier</b> <span class="muted small">${lecture ? `${esc(lecture.format)}, ${esc(lecture.encodage)}, séparateur ${esc(lecture.separateur)}` : esc(an.feuilles.map((f) => f.nom).join(', '))}</span></summary>
        <div class="panel-body">${lecture ? `<dl class="props">
          <div><dt>Enregistrements</dt><dd>${fmtNum(lecture.enregistrements)}</dd></div><div><dt>Lignes du fichier</dt><dd>${fmtNum(lecture.lignes_fichier)}</dd></div>
          <div><dt>Colonnes</dt><dd>${fmtNum(lecture.colonnes)}</dd></div><div><dt>Cellules sur plusieurs lignes</dt><dd>${fmtNum(lecture.multilignes)} enregistrement(s)</dd></div>
        </dl>${lecture.nb_mal_alignees ? `<div class="note alert mt"><strong>${plural(lecture.nb_mal_alignees, 'ligne mal alignée', 'lignes mal alignées')}</strong>Le nombre de colonnes diffère de l'en-tête : ${esc(lecture.mal_alignees.slice(0, 10).map((m) => `ligne ${m.ligne} (${m.colonnes} colonnes)`).join(', '))}.</div>` : "<p class=\"small muted mt\">Toutes les lignes ont le même nombre de colonnes que l'en-tête. Les numéros de ligne affichés sont ceux du fichier.</p>"}`
    : an.feuilles.map((f) => `<p><b>${esc(f.nom)}</b> : ${esc({ inventaire: 'équipements', maintenance: 'maintenance', listes: 'listes', ignoree: 'ignorée' }[f.type])}${f.ligne_entete ? `, en-têtes en ligne ${f.ligne_entete}` : ''}</p>`).join('')}</div></details>
      ${inv ? `<details class="panel"><summary class="panel-body"><b>Correspondance des colonnes</b> <span class="muted small">${plural(inv.colonnes.reconnues.length, 'reconnue', 'reconnues')}, ${plural(inv.colonnes.inconnues.length, 'ignorée', 'ignorées')}</span></summary>
        <div class="panel-body flush"><table class="data"><thead><tr><th>Colonne du fichier</th><th>Champ NexIT</th></tr></thead><tbody>
          ${inv.colonnes.reconnues.map((c) => `<tr><td>${esc(c.entete)}</td><td>${esc(c.libelle)}</td></tr>`).join('')}
          ${inv.colonnes.inconnues.map((c) => `<tr class="muted"><td>${esc(c)}</td><td><i>Ignorée</i></td></tr>`).join('')}
        </tbody></table>${inv.colonnes.manquantes.length ? `<p class="small muted" style="padding:10px 16px">Absents du fichier, à compléter dans NexIT : ${esc(inv.colonnes.manquantes.join(', '))}.</p>` : ''}</div></details>` : ''}
    </div>

    ${vg ? `<section class="panel mb"><div class="panel-head"><div><h2>Valeurs GLPI</h2><p>Correspondance avec les références NexIT. Vos choix sont retenus pour les prochains imports.</p></div></div>
      <div class="panel-body map-grid">
        <div><h3>Types <span class="muted small">${plural(vg.types.length, 'valeur', 'valeurs')}</span></h3><table class="data map"><tbody>${vg.types.map((t) => `<tr><td><b>${esc(t.brut)}</b><small>${fmtNum(t.nombre)}</small></td><td><select data-map-type="${esc(t.cle)}" aria-label="Type NexIT pour ${esc(t.brut)}" class="${t.type ? '' : 'todo'}">${typeOptions(t.type)}</select></td></tr>`).join('')}</tbody></table></div>
        <div><h3>Statuts <span class="muted small">${plural(vg.statuts.length, 'valeur', 'valeurs')}</span></h3><table class="data map"><tbody>${vg.statuts.map((t) => `<tr><td><b>${esc(t.brut)}</b><small>${fmtNum(t.nombre)}</small></td><td><select data-map-statut="${esc(t.cle)}" aria-label="Statut NexIT pour ${esc(t.brut)}" class="${t.statut ? '' : 'todo'}">${statutOptions(t.statut)}</select><select data-map-etat="${esc(t.cle)}" aria-label="État pour ${esc(t.brut)}">${etatOptions(t.etat)}</select></td></tr>`).join('')}</tbody></table></div>
        <div><h3>Lieux <span class="muted small">${vg.lieux.length ? plural(vg.lieux.length, 'nouveau', 'nouveaux') : 'tous connus'}</span></h3>${vg.lieux.length ? `<table class="data map"><tbody>${vg.lieux.map((t) => `<tr><td><b>${esc(t.brut)}</b><small>${fmtNum(t.nombre)}</small></td><td><div class="seg small" data-map-lieu="${esc(t.cle)}"><button type="button" data-v="site" class="${t.choix === 'site' ? 'on' : ''}">Site</button><button type="button" data-v="hors_site" class="${t.choix === 'hors_site' ? 'on' : ''}">Pas un site</button></div></td></tr>`).join('')}</tbody></table><p class="small muted mt">« Pas un site » : sortie du parc ou situation administrative (cession, perte, don…). La valeur GLPI reste visible sur la fiche.</p>` : ''}</div>
      </div>
      ${vg.ignores.length ? `<div class="panel-body" style="border-top:1px solid var(--line)"><h3>Valeurs non reprises</h3>${vg.ignores.map((i) => `<p class="small"><b>${esc(i.libelle)}</b> : ${plural(i.nombre, 'valeur', 'valeurs')} ${esc(i.motif)} (${esc(i.exemples.slice(0, 4).join(', '))}…)${i.champ === 'uuid' ? '. Elles sont recopiées dans les observations.' : '.'}</p>`).join('')}</div>` : ''}
    </section>` : ''}

    ${an.absents_glpi.length ? `<details class="panel mb"><summary class="panel-body" style="cursor:pointer;font-weight:600">${plural(r.absents_glpi, 'équipement relié à GLPI absent de ce fichier', 'équipements reliés à GLPI absents de ce fichier')}</summary><div class="panel-body"><p class="muted small">Ils ont pu être supprimés de GLPI, ou l'export est partiel. Rien n'est modifié.</p>${an.absents_glpi.slice(0, 40).map((e) => `<a class="tag" href="#/machine/${e.id}">${esc(e.num_inventaire || `Fiche ${e.id}`)}</a>`).join(' ')}</div></details>` : ''}
    ${an.listes_nouvelles.length ? `<section class="panel mb"><div class="panel-head"><div><h2>Nouvelles valeurs de listes</h2><p>Absentes de vos listes. Cochez celles à ajouter.</p></div></div>
      <div class="panel-body row">${an.listes_nouvelles.slice(0, 80).map((l) => `<label class="check"><input type="checkbox" data-list="${esc(`${l.categorie}|${l.valeur}`)}" checked> ${esc(l.valeur)} <span class="muted small">${esc(catLabel[l.categorie] || '')}</span></label>`).join('')}</div></section>` : ''}
    <section class="panel">
      <div class="panel-head"><h2>Lignes</h2><div class="row small">
        <select id="bulk-action" style="width:auto" aria-label="Action groupée"><option value="">Action pour les lignes affichées</option>${Object.entries(an.actions_libelles).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select>
        <button class="btn sm" id="bulk-apply">Appliquer</button></div></div>
      <div class="tabs" id="ftabs" style="padding:0 8px">${[['tous', 'Toutes', r.lignes], ...Object.entries(STATUS).map(([k, st]) => [k, st.label, r[k]])].filter(([, , n]) => n > 0).map(([k, l, n]) => `<button data-f="${k}" class="${k === 'tous' ? 'on' : ''}">${esc(l)} (${fmtNum(n)})</button>`).join('')}</div>
      <div id="rows"></div>
    </section>
    ${an.maintenances.length ? `<section class="panel mt"><div class="panel-head"><div><h2>Interventions</h2><p>${fmtNum(r.maintenances_importables)} importable(s) sur ${fmtNum(r.maintenances)}</p></div></div>
      <div class="panel-body flush"><div class="table-wrap"><table class="data"><thead><tr><th>Ligne</th><th>Statut</th><th>Équipement</th><th>Date</th><th>Intervention</th><th>Action</th></tr></thead><tbody>
      ${an.maintenances.map((m) => `<tr><td class="muted nowrap">${esc(m.feuille)}, ligne ${m.ligne}</td><td><span class="tag ${MAINT_STATUS[m.statut].cls}">${esc(MAINT_STATUS[m.statut].label)}</span>${m.erreurs.map((e) => `<div class="line-err">${esc(e.message)}</div>`).join('')}</td>
        <td>${esc(m.valeurs.num_inventaire || m.brutes.num_inventaire || '')}</td><td class="nowrap">${esc(fmtDate(m.valeurs.date_intervention))}</td><td>${esc([m.valeurs.type_intervention, m.valeurs.description].filter(Boolean).join(' : '))}</td>
        <td><select class="action" data-maint="${m.index}" aria-label="Action">${m.actions_possibles.map((a) => `<option value="${a}" ${a === m.action_defaut ? 'selected' : ''}>${esc(an.actions_libelles[a])}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table></div></div></section>` : ''}`;

  el.querySelectorAll('[data-map-type]').forEach((sel) => sel.addEventListener('change', () => { corr.types[sel.dataset.mapType] = sel.value; sel.classList.toggle('todo', !sel.value); }));
  el.querySelectorAll('[data-map-statut]').forEach((sel) => sel.addEventListener('change', () => {
    const k = sel.dataset.mapStatut;
    const etat = el.querySelector(`[data-map-etat="${CSS.escape(k)}"]`).value || null;
    corr.statuts[k] = sel.value ? { statut: sel.value, etat } : '';
    sel.classList.toggle('todo', !sel.value);
  }));
  el.querySelectorAll('[data-map-etat]').forEach((sel) => sel.addEventListener('change', () => {
    const k = sel.dataset.mapEtat;
    if (corr.statuts[k]) corr.statuts[k] = { ...corr.statuts[k], etat: sel.value || null };
  }));
  el.querySelectorAll('[data-map-lieu]').forEach((seg) => seg.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-v]');
    if (!b) return;
    corr.lieux[seg.dataset.mapLieu] = b.dataset.v;
    seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  }));
  el.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => {
    const tab = el.querySelector(`#ftabs [data-f="${b.dataset.jump}"]`);
    if (tab) { tab.click(); tab.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  }));

  const visible = () => an.lignes.filter((l) => filter === 'tous' || l.statut === filter);

  function rowHtml(l) {
    const s = STATUS[l.statut];
    const v = l.valeurs;
    const notes = [];
    if (l.motif) notes.push(`<div class="line-note">${esc(l.motif)}</div>`);
    l.erreurs.forEach((e) => notes.push(`<div class="line-err">${esc(e.message)} Valeur lue : « ${esc(e.valeur)} ».</div>`));
    l.notes?.forEach((n) => notes.push(`<div class="line-note">${esc(n)}</div>`));
    if (l.statut === 'conflit' || l.statut === 'correspondance') l.correspondances.slice(0, 3).forEach((m) => notes.push(`<div class="line-note">${esc(m.partages.join(', '))} identique à <a href="#/machine/${m.id}">${esc(m.fiche?.num_inventaire || m.fiche?.nom_hote || `Fiche ${m.id}`)}</a>${m.contradictions.length ? ` ; ${esc(m.contradictions.join(', '))} différent(s)` : ''}</div>`));
    if (l.conflits.length) notes.push(`<div class="line-diff"><b>Écarts avec la fiche :</b>${l.conflits.slice(0, 6).map((c) => `<div>${esc(c.libelle)} : <del>${esc(String(c.base).slice(0, 80))}</del> → <ins>${esc(String(c.fichier).slice(0, 80))}</ins></div>`).join('')}<div class="muted">« Mettre à jour » remplace ces valeurs ; « Relier et compléter » ne touche qu'aux champs vides.</div></div>`);
    if (l.completables.length) notes.push(`<div class="line-note">Champs vides complétés : ${esc(l.completables.map((c) => c.libelle).join(', '))}</div>`);
    if (l.incomplet && l.statut === 'nouveau') notes.push(`<div class="line-note muted">Fiche à compléter après import : ${esc(l.anomalies.filter((a) => a.code === 'champ_obligatoire').map((a) => meta.champs.find((f) => f.key === a.field)?.label || a.field).join(', '))}</div>`);
    return `<tr><td class="muted nowrap">${l.ligne}</td><td><span class="tag ${s.cls}">${esc(s.label)}</span></td>
      <td><div class="t1">${esc(v.num_inventaire || v.nom_hote || l.brutes.num_inventaire || 'Sans identifiant')}</div><div class="t2">${esc([v.type_equipement || (l.glpi?.type_brut ? `${l.glpi.type_brut} (à classer)` : ''), v.marque, v.modele].filter(Boolean).join(', '))}</div><div class="t2 mono">${esc(v.num_serie || '')}${l.glpi?.id ? ` · GLPI ${esc(l.glpi.id)}` : ''}</div></td>
      <td>${notes.join('')}</td>
      <td><select class="action" data-row="${l.index}" aria-label="Action pour la ligne ${l.ligne}">${l.actions_possibles.map((a) => `<option value="${a}" ${a === actions[l.index] ? 'selected' : ''}>${esc(an.actions_libelles[a])}</option>`).join('')}</select></td></tr>`;
  }

  function paintRows() {
    const rows = visible();
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    page = Math.min(page, pages);
    el.querySelector('#rows').innerHTML = rows.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Ligne</th><th>Résultat</th><th>Équipement</th><th>Détail</th><th>Action</th></tr></thead><tbody>${rows.slice((page - 1) * PAGE, page * PAGE).map(rowHtml).join('')}</tbody></table></div>
      ${pages > 1 ? `<div class="pager"><span>Page ${page} sur ${pages}</span><div class="actions"><button class="btn sm" data-p="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Précédente</button><button class="btn sm" data-p="${page + 1}" ${page >= pages ? 'disabled' : ''}>Suivante</button></div></div>` : ''}`
      : '<p class="muted" style="padding:12px 16px">Aucune ligne d\'équipement dans ce fichier.</p>';
  }
  paintRows();

  const rowsEl = el.querySelector('#rows');
  rowsEl.addEventListener('change', (ev) => { if (ev.target.dataset.row !== undefined) actions[ev.target.dataset.row] = ev.target.value; });
  rowsEl.addEventListener('click', (ev) => {
    const p = ev.target.closest('[data-p]');
    if (p) { page = Number(p.dataset.p); paintRows(); }
  });
  el.querySelectorAll('[data-maint]').forEach((s) => s.addEventListener('change', () => { actionsMaint[s.dataset.maint] = s.value; }));
  el.querySelectorAll('[data-list]').forEach((c) => c.addEventListener('change', () => { if (c.checked) chosenLists.add(c.dataset.list); else chosenLists.delete(c.dataset.list); }));
  el.querySelector('#ftabs').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-f]');
    if (!b) return;
    filter = b.dataset.f;
    page = 1;
    el.querySelectorAll('#ftabs button').forEach((x) => x.classList.toggle('on', x === b));
    paintRows();
  });
  el.querySelector('#bulk-apply').addEventListener('click', () => {
    const a = el.querySelector('#bulk-action').value;
    if (!a) return;
    let n = 0;
    for (const l of visible()) if (l.actions_possibles.includes(a)) { actions[l.index] = a; n++; }
    paintRows();
    toast(n ? `Action appliquée à ${n} ligne(s).` : 'Cette action ne s\'applique à aucune ligne affichée.', n ? 'ok' : 'warn');
  });
  el.querySelector('#cancel').addEventListener('click', async () => {
    const ok = await confirmDialog({ title: 'Annuler l\'import', message: 'Aucune donnée ne sera importée.', confirmLabel: 'Annuler l\'import', danger: true });
    if (!ok) return;
    try { await api.post(`/imports/${an.id}/annuler`); finished = true; setLeaveGuard(null); if (ctx.embedded) { ctx.onCancel?.(); importTab(el, ctx); } else ctx.navigate('/echanges'); } catch (err) { showError(err); }
  });
  el.querySelector('#confirm').addEventListener('click', async () => {
    const count = (a) => an.lignes.filter((l) => actions[l.index] === a).length;
    const line = (n, text) => (n ? `<li><b>${fmtNum(n)}</b> ${text}</li>` : '');
    const ok = await confirmDialog({
      title: 'Importer ce fichier',
      message: `<ul style="margin:0;padding-left:18px">${line(count('ajouter'), 'équipement(s) ajouté(s)')}${line(count('ajouter_corriger'), 'équipement(s) ajouté(s) sans leurs valeurs invalides')}${line(count('completer'), 'fiche(s) reliée(s) ou complétée(s), si un champ est vide')}${line(count('mettre_a_jour'), 'fiche(s) mise(s) à jour avec ce fichier')}${line(count('ignorer'), 'ligne(s) ignorée(s)')}${line(an.maintenances.filter((m) => actionsMaint[m.index] === 'ajouter').length, 'intervention(s)')}${line(chosenLists.size, 'valeur(s) ajoutée(s) aux listes')}</ul>`,
      confirmLabel: 'Importer',
    });
    if (!ok) return;
    const btn = el.querySelector('#confirm');
    btn.disabled = true;
    try {
      const res = await api.post(`/imports/${an.id}/confirmer`, {
        actions, actions_maintenance: actionsMaint,
        listes: [...chosenLists].map((k) => { const [categorie, ...rest] = k.split('|'); return { categorie, valeur: rest.join('|') }; }),
        correspondances: corr,
      });
      finished = true;
      setLeaveGuard(null);
      ctx.meta = await reloadMeta();
      if (ctx.onImported) { toast(`Import terminé : ${fmtNum(res.bilan.ajoutees)} ajoutée(s), ${fmtNum(res.bilan.completees + (res.bilan.mises_a_jour || 0))} complétée(s) ou mise(s) à jour.`); ctx.onImported(res); return; }
      bilan(el, an, res);
    } catch (err) { btn.disabled = false; showError(err); }
  });
  window.scrollTo(0, 0);
}

function bilan(el, an, res) {
  const b = res.bilan;
  el.innerHTML = `<div class="page-head"><div><h2 style="font-size:22px">Import terminé</h2><p>${esc(an.fichier)}</p></div>
      <div class="actions"><a class="btn" href="#/echanges">Importer un autre fichier</a><a class="btn primary" href="#/parc?import_id=${res.id}">Voir les équipements importés</a></div></div>
    <div class="panel mb"><div class="panel-body"><div class="facts">
      <div class="fact"><strong>${fmtNum(b.lignes_traitees)}</strong><span>lignes traitées</span></div>
      <div class="fact"><strong>${fmtNum(b.ajoutees)}</strong><span>ajoutées</span></div>
      <div class="fact"><strong>${fmtNum(b.completees)}</strong><span>complétées</span></div>
      <div class="fact"><strong>${fmtNum(b.mises_a_jour)}</strong><span>mises à jour</span></div>
      <div class="fact"><strong>${fmtNum(b.liees)}</strong><span>reliées à GLPI</span></div>
      <div class="fact"><strong>${fmtNum(b.inchangees || 0)}</strong><span>déjà à jour</span></div>
      <div class="fact"><strong>${fmtNum(b.ignorees)}</strong><span>ignorées</span></div>
      <div class="fact"><strong>${fmtNum(b.maintenances.ajoutees)}</strong><span>interventions</span></div>
    </div></div></div>
    ${b.a_verifier ? `<div class="note warn mb"><strong>${plural(b.a_verifier, 'fiche ajoutée est', 'fiches ajoutées sont')} à compléter ou à vérifier (champs manquants, doublon ou conflit).</strong><a href="#/qualite">Ouvrir la qualité des fiches</a></div>` : ''}
    ${b.correspondances_memorisees ? `<p class="small muted mb">${plural(b.correspondances_memorisees, 'correspondance GLPI retenue', 'correspondances GLPI retenues')} pour les prochains imports (modifiables dans Réglages).</p>` : ''}
    ${b.details_ignorees.length ? `<section class="panel"><div class="panel-head"><h2>Lignes ignorées</h2></div><div class="panel-body flush"><div class="table-wrap"><table class="data"><tbody>${b.details_ignorees.slice(0, 200).map((d) => `<tr><td class="nowrap muted">${esc(d.feuille)}, ligne ${d.ligne}</td><td>${esc(d.motif)}</td></tr>`).join('')}</tbody></table></div></div></section>` : ''}`;
  window.scrollTo(0, 0);
}

async function exportTab(el, ctx) {
  const { meta, query } = ctx;
  const known = ['q', 'type_equipement', 'service', 'site', 'etat', 'situation', 'groupe', 'statut_verification', 'statut_garantie', 'anomalies', 'doublons', 'glpi', 'import_id'];
  const filters = Object.fromEntries(Object.entries(query).filter(([k, v]) => v && known.includes(k)));
  let perimetre = Object.keys(filters).length ? 'tous' : 'valides';
  el.innerHTML = `<div class="cols cols-2">
      <section class="panel"><div class="panel-head"><h2>Quels équipements ?</h2></div><div class="panel-body stack">
        <div style="display:grid;gap:8px">${Object.entries(meta.perimetres_export).map(([k, l]) => `<label class="check"><input type="radio" name="p" value="${k}" ${k === perimetre ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</div>
        ${Object.keys(filters).length ? `<div class="note"><strong>Filtres du parc appliqués</strong>${esc(Object.values(filters).join(', '))} <a class="small" href="#/echanges/exporter">Retirer</a></div>` : ''}
        <div id="apercu"></div></div></section>
      <section class="panel"><div class="panel-head"><h2>Quel format ?</h2></div><div class="panel-body stack">
        <div class="row between"><div class="grow"><h3>Classeur Excel</h3><p class="small muted">Structure du classeur d'origine, situation incluse, réimportable.</p></div><button class="btn" data-f="excel">Excel</button></div>
        <div class="row between"><div class="grow"><h3>CSV</h3><p class="small muted">Séparateur point-virgule, compatible Excel français.</p></div><button class="btn" data-f="csv">CSV</button></div>
        <div class="row between"><div class="grow"><h3>Paquet pour GLPI</h3><p class="small muted">Un CSV par type d'objet, une notice de correspondance et un JSON.</p></div><button class="btn primary" data-f="glpi">GLPI</button></div>
        <p class="note">Le paquet GLPI prépare la saisie ou l'injection de données : il faut le tester sur quelques lignes, car le résultat dépend de votre version de GLPI et de son paramétrage.</p>
      </div></section></div>`;
  async function apercu() {
    const box = el.querySelector('#apercu');
    const p = await api.get(`/exports/apercu${qs({ perimetre, ...filters })}`);
    box.innerHTML = p.total
      ? `<div class="facts"><div class="fact"><strong>${fmtNum(p.total)}</strong><span>équipements</span></div><div class="fact"><strong>${fmtNum(p.avec_anomalies)}</strong><span>avec anomalies</span></div></div><p class="small muted mt">GLPI : ${Object.entries(p.glpi_par_type).map(([t, n]) => `${esc(t)} ${fmtNum(n)}`).join(', ')}</p>`
      : `<div class="note warn"><strong>Aucune machine dans ce périmètre.</strong>${perimetre !== 'tous' ? 'Validez des fiches depuis <a href="#/qualite/validation">la qualité des fiches</a>.' : ''}</div>`;
  }
  el.querySelectorAll('input[name=p]').forEach((r) => r.addEventListener('change', () => { perimetre = r.value; apercu(); }));
  el.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const r = await api.download(`/exports/${b.dataset.f}${qs({ perimetre, ...filters })}`);
      toast(`« ${r.name} » téléchargé, ${plural(r.count, 'équipement', 'équipements')}.`);
    } catch (err) { showError(err); } finally { b.disabled = false; }
  }));
  await apercu();
}

async function historyTab(el, ctx) {
  const list = await api.get('/imports');
  if (!list.length) { el.innerHTML = `<div class="panel">${emptyState('Aucun import', 'Les fichiers importés apparaîtront ici.', '<a class="btn" href="#/echanges">Importer un fichier</a>')}</div>`; return; }
  el.innerHTML = `<div class="panel"><div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>Fichier</th><th>Résultat</th><th></th></tr></thead><tbody>
    ${list.map((h) => `<tr><td class="nowrap">${esc(fmtDateTime(h.created_at))}</td><td>${esc(h.fichier)}</td>
      <td>${h.statut === 'termine' && h.bilan ? `${fmtNum(h.bilan.ajoutees)} ajoutée(s), ${fmtNum(h.bilan.completees + (h.bilan.mises_a_jour || 0))} complétée(s) ou mise(s) à jour${h.bilan.inchangees ? `, ${fmtNum(h.bilan.inchangees)} déjà à jour` : ''}, ${fmtNum(h.bilan.ignorees)} ignorée(s)` : h.statut === 'annule' ? 'Annulé' : 'Non confirmé'}</td>
      <td class="n">${h.statut === 'termine' ? `<a class="btn sm" href="#/parc?import_id=${h.id}">Voir</a>` : h.statut === 'analyse' ? `<button class="btn sm" data-resume="${h.id}">Reprendre</button>` : ''}</td></tr>`).join('')}
  </tbody></table></div></div>`;
  el.querySelectorAll('[data-resume]').forEach((b) => b.addEventListener('click', async () => {
    try { preview(el, ctx, await api.get(`/imports/${b.dataset.resume}`)); } catch (err) { showError(err); }
  }));
}

/** Import GLPI intégré à une autre page (préparation d'une campagne). */
export async function importer(el, { meta, navigate, onImported, onCancel }) {
  await importTab(el, { el, meta, navigate, embedded: true, onImported, onCancel });
}

export async function render(ctx) {
  const { el, params } = ctx;
  el.innerHTML = `<div class="page-head"><h1>Import et export</h1></div>${tabs(params.tab)}<div id="tab"></div>`;
  const tab = el.querySelector('#tab');
  const sub = { ...ctx, el: tab };
  if (params.tab === 'exporter') await exportTab(tab, sub);
  else if (params.tab === 'historique') await historyTab(tab, sub);
  else await importTab(tab, sub);
}
