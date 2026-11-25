// Anomalies de la liste de référence : doublons exacts, doublons potentiels, conflits d'identifiants,
// fiches incomplètes et incohérences. Lecture et décision humaine uniquement : rien n'est fusionné,
// corrigé ni supprimé ici. Utilisé par la préparation d'une campagne et par la page « À examiner ».
import { api, qs } from '../api.js';
import { esc, icon, fmtNum, fmtDateTime, toast, showError, zoneLisible } from '../ui.js';
import { navigate, replaceHash, withName } from '../app.js';
import { campagneOuverte, nameOf, pageHead } from './inv.js';

export const TYPES = [
  ['exact', 'En double', 'exacts', 'k-bad'],
  ['potentiel', 'Peut-être en double', 'potentiels', 'k-warn'],
  ['conflit', 'Numéros en conflit', 'conflits', 'k-warn'],
  ['incomplet', 'Fiches à compléter', 'incompletes', 'k-off'],
  ['incoherent', 'Informations à vérifier', 'incoherences', 'k-off'],
];
/** Décisions, dites simplement : [clé, bouton (réponse à la question), pastille courte]. */
const CHOIX = [
  ['confirme', 'Oui, c\'est le même appareil', 'Même appareil', 'k-bad', 'copy'],
  ['distincts', 'Non, ce sont des appareils différents', 'Appareils différents', 'k-ok', 'checkCircle'],
  ['verification_manuelle', 'Je vais vérifier sur place', 'À vérifier sur place', 'k-warn', 'search'],
  ['resolu', 'Déjà corrigé dans GLPI', 'Corrigé', 'k-ok', 'check'],
  ['reporte', 'Plus tard', 'Plus tard', 'k-off', 'clock'],
];
export const DECISIONS = CHOIX.map(([k, , l]) => [k, l]);
const DECISION_LABEL = Object.fromEntries(DECISIONS);
const DECISION_K = Object.fromEntries(CHOIX.map(([k, , , c]) => [k, c]));
const QUESTION = { exact: 'Est-ce le même appareil ?', potentiel: 'Est-ce le même appareil ?', conflit: 'Est-ce le même appareil ?' };
const EXPLIQUE = {
  exact: 'Ces fiches portent le même numéro : c\'est sans doute un seul appareil enregistré plusieurs fois.',
  potentiel: 'Ces fiches partagent une adresse réseau. C\'est peut-être le même appareil : à confirmer.',
  conflit: 'Un même numéro figure sur des appareils qui semblent différents : une des étiquettes est sans doute fausse.',
  incomplet: 'Il manque des informations sur ces fiches. Elles se complètent dans GLPI.',
  incoherent: 'Certaines informations de ces fiches ne collent pas entre elles. À corriger dans GLPI.',
};
/** Libellés des champs comparés, en mots courants. */
const LIB = { 'Modèle matériel': 'Modèle', "Nom / nom d'hôte": 'Nom', 'Utilisateur affecté': 'Utilisateur', 'Site / Localisation': 'Zone', 'Type d\'équipement': 'Type', 'N° de série': 'N° de série', 'Adresse MAC': 'Adresse réseau (MAC)', UUID: 'Identifiant système (UUID)', 'Identifiant GLPI': 'N° de fiche GLPI' };
const lib = (l) => LIB[l] || l;
const PARTAGE = { serie: 'Même n° de série', inventaire: 'Même n° d\'inventaire', glpi: 'Même fiche GLPI', mac: 'Même adresse réseau', uuid: 'Même identifiant système' };

/** « Champ obligatoire non renseigné : Marque », répété : regroupé en « À compléter : Marque, Service ». */
function resumeAnomalies(list = []) {
  const manque = [];
  const autres = [];
  for (const a of list) {
    const m = /^Champ obligatoire non renseigné\s*:\s*(.+)$/i.exec(a);
    if (m) manque.push(m[1].replace(/\.$/, '')); else autres.push(a);
  }
  return [manque.length ? `<span class="muted">À compléter :</span> ${esc(manque.join(', '))}` : '', ...autres.map((a) => `<span class="sub" style="margin:0">${esc(a)}</span>`)].filter(Boolean).join('');
}

/** Page « À examiner » d'une campagne. */
export async function render({ el, query }) {
  let campagne = Number(query.campagne) || null;
  if (!campagne) campagne = (await campagneOuverte()).open?.id || null;
  if (!campagne) {
    el.innerHTML = `${pageHead({ ic: 'alertCircle', page: 'À examiner', title: 'À examiner' })}
      <div class="nx-block"><div class="nx-empty">${icon('alertCircle')}<b>Aucune campagne ouverte</b><span>Les anomalies de la liste GLPI s'examinent pendant la préparation ou le déroulement d'une campagne.</span><a class="btn primary" href="#/campagnes/nouvelle" style="margin-top:8px">${icon('plus')}Préparer une campagne</a></div></div>`;
    return;
  }
  const c = await api.get(`/inventaire/campagnes/${campagne}`);
  el.innerHTML = `${pageHead({ ic: 'alertCircle', page: 'À examiner', title: 'À examiner' })}
    <div id="anoms"></div>`;
  await anomaliesPanel(el.querySelector('#anoms'), {
    source: { campagne },
    type: query.type || null,
    cle: query.cle || null,
    onState: (s) => replaceHash(`/anomalies${qs({ campagne, type: s.type, cle: s.cle || undefined })}`),
    ficheHref: (id) => `#/inventaire/fiche/${id}`,
  });
}

/**
 * Panneau d'anomalies. source : { campagne } ou { perimetre }.
 * Les catégories sont des onglets ; un groupe se déplie pour comparer les fiches côte à côte et décider.
 */
export async function anomaliesPanel(host, { source, type = null, cle = null, onState = () => {}, ficheHref = (id) => `#/machine/${id}` }) {
  const load = (t) => (source.campagne
    ? api.get(`/inventaire/campagnes/${source.campagne}/anomalies${qs({ type: t || undefined })}`)
    : api.post('/inventaire/analyse', { perimetre: source.perimetre, type: t || undefined }));
  const first = await load(null);
  let resume = first.resume;
  let current = type || TYPES.find(([, , k]) => resume[k] > 0)?.[0] || 'exact';
  let selected = cle;
  if (selected && !type) {
    const nature = selected.split(':')[0];
    current = ['serie', 'inventaire', 'glpi'].includes(nature) ? 'exact' : 'potentiel';
  }
  host.innerHTML = `<div class="nx-abar"><nav class="nx-tabs" id="a-tabs" aria-label="Catégories d'anomalies"></nav>
    <label class="nx-filter">${icon('search')}<input id="a-q" type="search" autocomplete="off" spellcheck="false" placeholder="Filtrer : nom, n° de série, code immo, zone…" aria-label="Filtrer la liste"></label></div>
    <p class="nx-more" id="a-explique"></p><div id="a-list"></div>`;
  const tabs = host.querySelector('#a-tabs');
  const list = host.querySelector('#a-list');
  const filtreIn = host.querySelector('#a-q');
  let donnees = [];
  /** Filtre local : chaque mot doit figurer dans la fiche ou le groupe (accents, casse et zéros de tête du code immo ignorés). */
  const plier = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const filtrer = (items) => {
    const mots = plier(filtreIn.value).split(/\s+/).filter(Boolean);
    if (!mots.length) return items;
    return items.filter((it) => {
      const h = plier(JSON.stringify(it));
      return mots.every((m) => h.includes(m) || (/^0+\d+$/.test(m) && h.includes(m.replace(/^0+/, ''))));
    });
  };
  const vide = (t, s = '') => `<div class="nx-block nx-list"><div class="nx-empty">${icon('checkCircle')}<b>${esc(t)}</b>${s ? `<span>${esc(s)}</span>` : ''}</div></div>`;

  function paintTabs() {
    tabs.innerHTML = TYPES.filter(([k, , key]) => resume[key] > 0 || k === current).map(([k, l, key, kc]) => `<button type="button" data-t="${k}" class="${kc} ${k === current ? 'on' : ''}" ${k === current ? 'aria-current="true"' : ''}>${resume[key] ? '<i class="dot"></i>' : ''}${esc(l)}<span class="n">${fmtNum(resume[key])}</span></button>`).join('');
    host.querySelector('#a-explique').textContent = EXPLIQUE[current];
  }

  async function show() {
    paintTabs();
    onState({ type: current, cle: selected });
    const r = await load(current);
    resume = r.resume;
    paintTabs();
    donnees = r.items;
    await paintListe();
  }

  async function paintListe() {
    const tous = donnees;
    const items = filtrer(tous);
    if (current === 'incomplet' || current === 'incoherent') { paintFiches(items); return; }
    if (!tous.length) { list.innerHTML = vide('Rien à examiner ici', 'Aucune anomalie de ce type dans la liste.'); return; }
    if (!items.length) { list.innerHTML = vide('Aucun résultat pour ce filtre', 'Essayez un autre mot, ou effacez le filtre.'); return; }
    const r = { items };
    if (selected && !r.items.some((g) => g.cle === selected)) selected = null;
    const aDecider = r.items.filter((g) => !g.decision).length;
    list.innerHTML = `<p class="nx-agrp-count">${aDecider ? `<b>${fmtNum(aDecider)}</b> à décider sur ${fmtNum(r.items.length)}` : `Tout est décidé (${fmtNum(r.items.length)})`}</p>
      <div class="nx-agrps">${r.items.map((g) => `<section class="nx-agrp ${g.cle === selected ? 'open' : ''} ${g.decision ? 'done' : ''}">
        <div class="ag-head" data-cle="${esc(g.cle)}" role="button" tabindex="0" aria-expanded="${g.cle === selected}">
          <div class="ag-id">${g.partages.map((p) => `<span>${esc(PARTAGE[p.type] || p.libelle)}</span><b class="mono">${esc(p.valeur)}</b>`).join('')}</div>
          <div class="nx-fichips">${g.fiches.map((f) => `<span class="nx-fichip">${icon('parc')}<b>${esc(nameOf(f))}</b>${f.site ? `<span>${esc(zoneLisible(f.site))}</span>` : ''}</span>`).join('')}</div>
          ${g.decision ? `<span class="nx-pill ${DECISION_K[g.decision.decision] || 'k-off'}">${esc(DECISION_LABEL[g.decision.decision] || g.decision.decision)}</span>` : '<span class="ag-go">Décider</span>'}
          <span class="ag-chev" aria-hidden="true">${icon(g.cle === selected ? 'up' : 'down')}</span>
        </div>
        ${g.cle === selected ? '<div data-detail></div>' : ''}</section>`).join('')}</div>`;
    if (selected) {
      await paintGroupe(list.querySelector('[data-detail]'), selected);
      list.querySelector('.nx-agrp.open')?.scrollIntoView({ block: 'nearest' });
    }
  }

  function paintFiches(items) {
    if (!items.length) { list.innerHTML = vide('Aucune fiche concernée'); return; }
    list.innerHTML = `<div class="nx-block nx-list"><div class="nx-scroll"><table class="nx-table"><thead><tr><th>Équipement</th><th>À compléter ou vérifier</th><th>Zone</th><th></th></tr></thead><tbody>
      ${items.slice(0, 500).map((e) => `<tr class="link" data-href="${esc(ficheHref(e.id))}" tabindex="0"><td><span class="name">${esc(nameOf(e))}</span><span class="sub">${esc([e.type_equipement, e.modele].filter(Boolean).join(' · '))}</span></td><td>${resumeAnomalies(e.anomalies)}</td><td class="muted" title="${esc(e.site || '')}">${esc([zoneLisible(e.site), e.emplacement].filter(Boolean).join(' › '))}</td><td class="chev" aria-hidden="true">${icon('right')}</td></tr>`).join('')}</tbody></table></div></div>
      <p class="nx-more">${items.length > 500 ? `${fmtNum(500)} fiches affichées sur ${fmtNum(items.length)}. ` : ''}Ces fiches se complètent dans GLPI (puis à l'import suivant), ou par la décision d'un écart constaté pendant le contrôle.</p>`;
  }

  async function paintGroupe(box, groupeCle) {
    const g = await api.get(`/doublons/groupe${qs({ cle: groupeCle })}`);
    const partages = new Set(g.partages.map((p) => ({ serie: 'num_serie', inventaire: 'num_inventaire', uuid: 'uuid', mac: 'adresse_mac', glpi: 'glpi_id' }[p.type])));
    const lignes = g.comparaison.filter((c) => c.etat !== 'vide');
    // D'abord ce qui est commun (le numéro partagé) et ce qui diffère ; le reste, identique, est replié.
    const utiles = lignes.filter((c) => partages.has(c.champ) || c.etat === 'different');
    const pareilles = lignes.filter((c) => !partages.has(c.champ) && c.etat !== 'different');
    const actuelle = g.decision && !g.decision.perimee ? g.decision : null;
    const ligne = (c) => `<tr><th scope="row">${esc(lib(c.libelle))}</th>${c.valeurs.map((v) => `<td class="${partages.has(c.champ) ? 'key' : c.etat === 'different' ? 'diff' : ''} ${['num_serie', 'num_inventaire', 'uuid', 'adresse_mac'].includes(c.champ) ? 'mono' : ''}">${v === null || v === '' ? '<span class="muted">—</span>' : esc(v)}</td>`).join('')}</tr>`;
    box.innerHTML = `<div class="ag-detail">
      <div class="nx-scroll"><table class="nx-table nx-compare"><thead><tr><th></th>${g.fiches.map((f) => `<th><a class="lnk" href="${esc(ficheHref(f.id))}">${esc(nameOf(f))}</a>${f.glpi_id ? `<span class="muted">Fiche GLPI n° ${esc(f.glpi_id)}</span>` : ''}</th>`).join('')}</tr></thead>
        <tbody>${utiles.map(ligne).join('')}</tbody>
        ${pareilles.length ? `<tbody class="ag-same" hidden>${pareilles.map(ligne).join('')}</tbody>` : ''}</table></div>
      ${pareilles.length ? `<button type="button" class="ag-more" data-same>${icon('down')}Voir aussi ce qui est identique (${fmtNum(pareilles.length)})</button>` : ''}
      <div class="ag-ask">
        <h3>${esc(QUESTION[g.nature] || 'Votre réponse')}</h3>
        <div class="ag-choices" role="group" aria-label="Réponse">${CHOIX.map(([key, label, , kc, ic]) => `<button type="button" class="ag-choice ${kc}" data-d="${key}" aria-pressed="${!!actuelle && actuelle.decision === key}">${icon(ic)}<span>${esc(label)}</span></button>`).join('')}</div>
        <label class="nx-inl ag-com">Note<input id="d-com" placeholder="facultatif" maxlength="300"></label>
        ${actuelle ? `<p class="ag-last">Réponse actuelle : <b>${esc(DECISION_LABEL[actuelle.decision] || actuelle.decision)}</b>${actuelle.auteur ? `, par ${esc(actuelle.auteur)}` : ''}, le ${esc(fmtDateTime(actuelle.created_at))}</p>` : ''}
      </div></div>`;
    box.querySelector('[data-same]')?.addEventListener('click', (ev) => {
      const tb = box.querySelector('.ag-same');
      tb.hidden = !tb.hidden;
      ev.currentTarget.innerHTML = `${icon(tb.hidden ? 'down' : 'up')}${tb.hidden ? `Voir aussi ce qui est identique (${fmtNum(pareilles.length)})` : 'Masquer ce qui est identique'}`;
    });
    box.querySelector('[role="group"]').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-d]');
      if (!b) return;
      withName(async () => {
        try {
          await api.post('/doublons/decision', { cle: groupeCle, decision: b.dataset.d, commentaire: box.querySelector('#d-com').value.trim() || undefined });
          toast(`Décision enregistrée : ${DECISION_LABEL[b.dataset.d]}.`);
          show();
        } catch (err) { showError(err); }
      });
    });
  }

  let tFiltre = null;
  filtreIn.addEventListener('input', () => { clearTimeout(tFiltre); tFiltre = setTimeout(() => paintListe(), 150); });
  tabs.addEventListener('click', (ev) => { const b = ev.target.closest('[data-t]'); if (!b) return; current = b.dataset.t; selected = null; show(); });
  const activate = (ev) => {
    if (ev.target.closest('a, button, input, [data-detail]')) return;
    const tr = ev.target.closest('[data-cle]');
    if (tr) { selected = selected === tr.dataset.cle ? null : tr.dataset.cle; show(); return; }
    const f = ev.target.closest('tr[data-href]');
    if (f) navigate(f.dataset.href.replace(/^#/, ''));
  };
  list.addEventListener('click', activate);
  list.addEventListener('keydown', (ev) => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('tr, [data-cle]')) { ev.preventDefault(); activate(ev); } });
  await show();
  return { get resume() { return resume; } };
}
