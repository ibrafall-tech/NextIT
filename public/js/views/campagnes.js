// Espace « Campagnes » : liste, préparation d'une campagne (liste de référence, import GLPI, analyse),
// bilan d'une campagne (inventaire physique, état constaté comparé à GLPI, qualité des données, exports).
import { api, qs, auteur } from '../api.js';
import { esc, icon, fmtNum, fmtDate, toast, showError, confirmDialog, menu, zoneLisible } from '../ui.js';
import { navigate, withName, setLeaveGuard, paintProfile } from '../app.js';
import { progress, st, nameOf, ETATS, changerStatut, campPill, pageHead } from './inv.js';
import { anomaliesPanel } from './anomalies.js';
import { importer } from './echanges.js';

const pct = (n) => `${fmtNum(n, { maximumFractionDigits: 1 })} %`;
const perimetre = (p) => (p?.sites?.length ? p.sites.map(zoneLisible).join(', ') : 'Tous les sites');
/** « le 24/11 à 15:00 par A. Diop » */
const quand = (c) => (c ? `le ${new Date(c.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(' ', ' à ')}${c.technicien ? ` par ${c.technicien}` : ''}` : '');

export async function render(ctx) {
  if (ctx.params.page === 'nouvelle') return pageNouvelle(ctx);
  if (ctx.params.page === 'bilan') return pageBilan(ctx);
  return pageListe(ctx);
}

// ------------------------------------------------------------------ Liste des campagnes
async function pageListe({ el }) {
  const r = await api.get('/inventaire/campagnes');
  const ouverte = r.items.some((c) => c.statut === 'en_cours' || c.statut === 'en_pause');
  el.innerHTML = `${pageHead({ ic: 'calendar', page: 'Campagnes', title: 'Campagnes', side: `<div class="nx-head-act"><a class="btn ${ouverte ? '' : 'primary'}" href="#/campagnes/nouvelle">${icon('plus')}Nouvelle campagne</a></div>` })}
    ${r.items.length ? `<div class="nx-block nx-list" style="margin-top:0"><div class="nx-scroll"><table class="nx-table"><thead><tr><th>Campagne</th><th>Statut</th><th style="width:28%">Avancement</th><th class="r">Équipements</th><th>Dernier contrôle</th><th></th></tr></thead><tbody>
      ${r.items.map((c) => `<tr class="link" data-id="${c.id}" tabindex="0"><td><span class="name">${esc(c.nom)}</span><span class="sub">${esc([perimetre(c.perimetre), c.date_debut ? `depuis le ${fmtDate(c.date_debut)}` : '', c.terminee_le ? `terminée le ${fmtDate(c.terminee_le.slice(0, 10))}` : ''].filter(Boolean).join(' · '))}</span></td>
        <td>${campPill(c.statut)}</td><td><div class="nx-row" style="gap:10px"><div class="grow">${progress(c.compteurs)}</div><span class="num small muted" style="width:48px;text-align:right">${esc(pct(c.compteurs.progression))}</span></div>${c.compteurs.ecart || c.compteurs.introuvable ? `<div class="nx-campk">${c.compteurs.ecart ? `<span class="nx-st k-warn">${fmtNum(c.compteurs.ecart)} avec différences</span>` : ''}${c.compteurs.introuvable ? `<span class="nx-st k-bad">${fmtNum(c.compteurs.introuvable)} introuvable${c.compteurs.introuvable > 1 ? 's' : ''}</span>` : ''}</div>` : ''}</td>
        <td class="r num">${fmtNum(c.compteurs.total)}</td><td class="small">${c.dernier_controle ? esc(quand(c.dernier_controle)) : '<span class="muted">Aucun contrôle</span>'}</td><td class="chev" aria-hidden="true">${icon('right')}</td></tr>`).join('')}</tbody></table></div></div>`
    : `<div class="nx-block"><div class="nx-empty">${icon('calendar')}<b>Aucune campagne pour l'instant</b><span>Préparez la première : choix des sites, liste GLPI, analyse des doublons.</span><a class="btn primary" href="#/campagnes/nouvelle" style="margin-top:8px">${icon('plus')}Préparer une campagne</a></div></div>`}`;
  const go = (tr) => navigate(`/campagnes/${tr.dataset.id}`);
  el.querySelectorAll('[data-id]').forEach((tr) => {
    tr.addEventListener('click', () => go(tr));
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(tr); });
  });
}

// ------------------------------------------------------------------ Préparation (4 étapes)
const ETAPES = ['Campagne', 'Liste de référence', 'Analyse', 'Démarrage'];
const steps = (n) => `<ol class="nx-steps" aria-label="Étapes">${ETAPES.map((t, i) => `<li class="${i + 1 < n ? 'done' : i + 1 === n ? 'on' : ''}" ${i + 1 === n ? 'aria-current="step"' : ''}><b>${i + 1 < n ? '✓' : i + 1}</b>${esc(t)}</li>`).join('')}</ol>`;

async function pageNouvelle({ el }) {
  const today = new Date().toISOString().slice(0, 10);
  const w = { etape: 1, nom: '', technicien: auteur(), date_debut: today, sites: [], reformes: false, source: 'actuelle' };
  let dirty = false;
  setLeaveGuard((silent) => !dirty || silent || window.confirm('Quitter la préparation ? La campagne n\'est pas encore créée.'));
  const base = await api.post('/inventaire/analyse', { perimetre: {} });
  const imports = await api.get('/imports').catch(() => []);
  const dernierImport = (imports.items || imports || []).find((x) => x.statut === 'termine') || null;

  async function show() {
    el.innerHTML = `<a class="nx-back" href="#/campagnes">${icon('left')}Campagnes</a>
      <div class="nx-eyebrow">${icon('plus')}Nouvelle campagne${w.nom ? ` : ${esc(w.nom)}` : ''}</div><h1 class="nx-title">${esc(['Préparer une campagne', 'Liste de référence', 'Analyse de la liste', 'Démarrer la campagne'][w.etape - 1])}</h1>${steps(w.etape)}<div id="step"></div>`;
    const host = el.querySelector('#step');
    if (w.etape === 1) etape1(host);
    else if (w.etape === 2) etape2(host);
    else if (w.etape === 3) await etape3(host);
    else await etape4(host);
    window.scrollTo(0, 0);
  }

  function etape1(host) {
    const sites = base.sites;
    host.innerHTML = `<form id="f1" class="nx-block" novalidate>
      <div class="nx-ff"><label for="nom">Nom</label><div><input id="nom" maxlength="120" value="${esc(w.nom)}" placeholder="Inventaire annuel 2026, bâtiment administratif…" required><div class="hint">Le nom qui apparaîtra dans le bilan et les exports.</div></div></div>
      <div class="nx-ff"><label for="tech">Technicien</label><div><input id="tech" maxlength="80" value="${esc(w.technicien)}" style="max-width:320px" autocomplete="name"><div class="hint">Enregistré avec chaque contrôle.</div></div></div>
      <div class="nx-ff"><label for="debut">Début</label><div><input id="debut" type="date" value="${esc(w.date_debut)}" style="max-width:200px"></div></div>
      <div class="nx-ff"><span class="lab">Périmètre</span><div>
        <div class="nx-row wrap" style="margin-bottom:10px;gap:8px"><button type="button" class="btn sm" id="all">Tout cocher</button><button type="button" class="btn sm text" id="none">Tout décocher</button><span class="hint grow" id="perim-hint" style="margin:0"></span></div>
        <div class="nx-checks" id="sites">${sites.map((s) => `<label><input type="checkbox" value="${esc(s.cle ?? '')}" ${w.sites.includes(s.cle) ? 'checked' : ''} ${s.cle === null ? 'disabled' : ''}><span title="${esc(s.libelle)}">${esc(s.cle === null ? s.libelle : zoneLisible(s.libelle))}</span><em>${fmtNum(s.total)}</em></label>`).join('')}</div>
        <label class="nx-opt bare" style="margin-top:10px"><input type="checkbox" id="reformes" ${w.reformes ? 'checked' : ''}><span>Inclure les équipements réformés</span></label></div></div>
    </form><div class="nx-foot"><a class="btn text" href="#/campagnes">Annuler</a><span class="grow"></span><button class="btn primary" id="next">Continuer${icon('right')}</button></div>`;
    const hint = host.querySelector('#perim-hint');
    const total = () => {
      const chosen = [...host.querySelectorAll('#sites input:checked')].map((i) => i.value);
      const n = chosen.length ? sites.filter((s) => chosen.includes(s.cle)).reduce((a, s) => a + s.total, 0) : sites.reduce((a, s) => a + s.total, 0);
      hint.textContent = `${chosen.length ? `${chosen.length} site${chosen.length > 1 ? 's' : ''}` : 'Aucun site coché : tous les sites'} · ${fmtNum(n)} équipements${host.querySelector('#reformes').checked ? '' : ', réformés exclus'}`;
    };
    host.addEventListener('input', () => { dirty = true; total(); });
    host.querySelector('#all').addEventListener('click', () => { host.querySelectorAll('#sites input:not(:disabled)').forEach((i) => { i.checked = true; }); total(); });
    host.querySelector('#none').addEventListener('click', () => { host.querySelectorAll('#sites input').forEach((i) => { i.checked = false; }); total(); });
    total();
    host.querySelector('#nom').focus();
    host.querySelector('#next').addEventListener('click', () => {
      const nom = host.querySelector('#nom').value.trim();
      if (!nom) { host.querySelector('#nom').focus(); toast('Donnez un nom à la campagne.', 'warn'); return; }
      w.nom = nom;
      w.technicien = host.querySelector('#tech').value.trim();
      w.date_debut = host.querySelector('#debut').value || today;
      w.sites = [...host.querySelectorAll('#sites input:checked')].map((i) => i.value);
      w.reformes = host.querySelector('#reformes').checked;
      if (w.technicien) { try { localStorage.setItem('auteur', w.technicien); } catch { /* facultatif */ } paintProfile(); }
      w.etape = 2; show();
    });
  }

  function etape2(host) {
    host.innerHTML = `<div class="nx-block nx-block-body">
        <label class="nx-opt"><input type="radio" name="src" value="actuelle" ${w.source === 'actuelle' ? 'checked' : ''}><div><b>Liste actuelle de NexIT</b><div class="muted small">${fmtNum(base.total)} fiches${dernierImport ? `, dernier import GLPI le ${esc(fmtDate((dernierImport.created_at || '').slice(0, 10)))}` : ''}</div></div></label>
        <label class="nx-opt"><input type="radio" name="src" value="fichier" ${w.source === 'fichier' ? 'checked' : ''}><div><b>Nouveau fichier exporté de GLPI</b><div class="muted small">CSV, SLK ou XLSX : les colonnes sont reconnues et vous vérifiez tout avant l'enregistrement.</div></div></label>
        <div id="import" hidden style="margin-top:16px"></div></div>
      <div class="nx-foot"><button class="btn text" id="back">${icon('left')}Retour</button><span class="grow"></span><button class="btn primary" id="next">Continuer${icon('right')}</button></div>`;
    const box = host.querySelector('#import');
    const paint = async () => {
      w.source = host.querySelector('input[name="src"]:checked').value;
      box.hidden = w.source !== 'fichier';
      host.querySelector('#next').hidden = w.source === 'fichier';
      if (w.source === 'fichier' && !box.childElementCount) {
        await importer(box, { meta: window.__nexitMeta, navigate, embedded: true, onImported: () => { setLeaveGuard((silent) => !dirty || silent || window.confirm('Quitter la préparation ?')); w.etape = 3; show(); } });
      }
    };
    host.querySelectorAll('input[name="src"]').forEach((i) => i.addEventListener('change', paint));
    host.querySelector('#back').addEventListener('click', () => { w.etape = 1; show(); });
    host.querySelector('#next').addEventListener('click', () => { w.etape = 3; show(); });
    paint();
  }

  const perim = () => ({ sites: w.sites, reformes: w.reformes });

  async function etape3(host) {
    host.innerHTML = `<p class="muted">${esc(w.sites.length ? w.sites.join(', ') : 'Tous les sites')} · <b id="n" style="color:var(--color-text-primary)"></b></p><div id="anoms" style="margin-top:10px"></div>
      <div class="nx-foot"><button class="btn text" id="back">${icon('left')}Retour</button><span class="grow muted small">Vous pouvez démarrer maintenant : les anomalies non décidées restent à examiner et sont signalées pendant le contrôle.</span><button class="btn primary" id="next">Continuer${icon('right')}</button></div>`;
    const a = await api.post('/inventaire/analyse', { perimetre: perim() });
    host.querySelector('#n').textContent = `${fmtNum(a.total)} équipements dans le périmètre`;
    await anomaliesPanel(host.querySelector('#anoms'), { source: { perimetre: perim() } });
    host.querySelector('#back').addEventListener('click', () => { w.etape = 2; show(); });
    host.querySelector('#next').addEventListener('click', () => { w.etape = 4; show(); });
  }

  async function etape4(host) {
    const a = await api.post('/inventaire/analyse', { perimetre: perim() });
    const r = a.resume;
    const ouverte = (await api.get('/inventaire/campagnes')).items.find((c) => c.statut === 'en_cours' || c.statut === 'en_pause');
    const lig = (l, v) => `<div class="nx-ff"><span class="lab" style="padding-top:0">${esc(l)}</span><div>${v}</div></div>`;
    host.innerHTML = `<div class="nx-block">
        ${lig('Nom', `<b>${esc(w.nom)}</b>`)}${lig('Technicien', esc(w.technicien || 'à indiquer'))}${lig('Début', esc(fmtDate(w.date_debut)))}
        ${lig('Périmètre', `${esc(w.sites.length ? w.sites.join(', ') : 'Tous les sites')}${w.reformes ? ', réformés inclus' : ', réformés exclus'} · <b>${fmtNum(a.total)} équipements</b>`)}
        ${lig('Liste de référence', w.source === 'fichier' ? 'Nouveau fichier GLPI importé' : 'Liste actuelle de NexIT')}
        ${lig('À examiner', `${fmtNum(r.exacts)} doublons exacts · ${fmtNum(r.potentiels)} potentiels · ${fmtNum(r.conflits)} conflits · ${fmtNum(r.incompletes)} fiches incomplètes · ${fmtNum(r.incoherences)} incohérences`)}</div>
      ${ouverte ? `<div class="nx-note k-warn" style="margin-top:16px">${icon('alertCircle')}<div><b class="t">La campagne « ${esc(ouverte.nom)} » est encore ouverte.</b> <span class="muted">Une seule campagne peut être en cours : celle-ci sera créée en préparation, à démarrer quand l'autre sera terminée.</span></div></div>` : ''}
      <div class="nx-foot"><button class="btn text" id="back">${icon('left')}Retour</button><span class="grow"></span>
        ${ouverte ? '<button class="btn primary" id="create">Créer la campagne</button>' : `<button class="btn" id="create">Créer sans démarrer</button><button class="btn primary" id="start">${icon('play')}Démarrer la campagne</button>`}</div>`;
    const go = (demarrer) => withName(async () => {
      try {
        const c = await api.post('/inventaire/campagnes', { nom: w.nom, date_debut: w.date_debut, perimetre: perim(), demarrer });
        dirty = false;
        setLeaveGuard(null);
        toast(demarrer ? 'Campagne démarrée.' : 'Campagne créée.');
        navigate(demarrer ? '/inventaire' : `/campagnes/${c.id}`);
      } catch (err) { showError(err); }
    });
    host.querySelector('#back').addEventListener('click', () => { w.etape = 3; show(); });
    host.querySelector('#create').addEventListener('click', () => go(false));
    host.querySelector('#start')?.addEventListener('click', () => go(true));
  }

  await show();
  return () => setLeaveGuard(null);
}

// ------------------------------------------------------------------ Bilan d'une campagne
const BAR = { 'k-ok': 'ok', 'k-warn': 'warn', 'k-bad': 'bad', 'k-stock': 'stock', 'k-off': 'off' };

async function pageBilan({ el, params }) {
  const d = await api.get(`/inventaire/campagnes/${params.id}`);
  const k = d.compteurs;
  const q = d.qualite;
  const et = d.etats;
  const ligne = (label, n, cls, total = k.total) => (!n ? '' : `<tr><td>${cls ? `<span class="nx-st ${cls}">${esc(label)}</span>` : esc(label)}</td><td style="width:36%">${total ? `<div class="nx-progress"><i style="width:${(n / total) * 100}%;background:var(--state-${BAR[cls] || 'off'})"></i></div>` : ''}</td><td class="r num"><b>${fmtNum(n)}</b></td></tr>`);
  const simple = (label, n, cls = '') => (!n ? '' : `<tr><td>${cls ? `<span class="nx-st ${cls}">${esc(label)}</span>` : esc(label)}</td><td class="r num"><b>${fmtNum(n)}</b></td></tr>`);
  const ouverte = d.statut === 'en_cours' || d.statut === 'en_pause';
  const priorites = [
    ...(await api.get(`/inventaire/campagnes/${d.id}/equipements${qs({ statut: 'introuvable', pageSize: 20 })}`)).items.map((e) => ({ e, constat: st('introuvable'), decision: e.controle?.motif || e.controle?.observations || 'À rechercher' })),
    ...(await api.get(`/inventaire/campagnes/${d.id}/equipements${qs({ statut: 'ecart', ecarts: 'a_traiter', pageSize: 20 })}`)).items.map((e) => ({ e, constat: `${st('ecart')} <span class="muted small">${fmtNum(e.controle?.ecarts_a_traiter || e.controle?.nb_ecarts || 0)} champ(s)</span>`, decision: 'Écart à décider' })),
  ].slice(0, 12);
  const block = (ic, title, body, foot = '') => `<section class="nx-block"><div class="nx-block-head"><h2 class="nx-h2">${icon(ic)}${esc(title)}</h2></div>${body}${foot ? `<div class="nx-block-foot">${foot}</div>` : ''}</section>`;
  el.innerHTML = `<a class="nx-back no-print" href="#/campagnes">${icon('left')}Campagnes</a>
    <div class="nx-head"><div class="grow"><div class="nx-eyebrow">${icon('bars')}Bilan${d.terminee_le ? ` au ${esc(fmtDate(d.terminee_le.slice(0, 10)))}` : ' provisoire'}</div><h1 class="nx-title">${esc(d.nom)}</h1>
      <p class="muted" style="margin-top:6px">${fmtNum(k.total)} équipements · ${esc(perimetre(d.perimetre))}${d.date_debut ? ` · depuis le ${esc(fmtDate(d.date_debut))}` : ''}${d.auteur ? ` · ${esc(d.auteur)}` : ''}</p></div>
      <div class="nx-head-act no-print"><button class="btn primary" data-dl="export.csv?liste=corrections" data-tip="Écarts validés et états constatés différents de GLPI, à reporter dans GLPI">${icon('download')}Corrections pour GLPI</button><button class="btn" id="dl">${icon('download')}Exporter</button><button class="icon-btn boxed" id="more" aria-label="Actions sur la campagne" data-tip="Actions sur la campagne">${icon('more')}</button></div></div>
    <section class="nx-block"><div class="nx-figs"><div><b>${esc(pct(k.progression))}</b><span>${campPill(d.statut)}</span></div>
      ${[[k.conforme, 'conformes', 'k-ok'], [k.ecart, 'avec différences', 'k-warn'], [k.introuvable, 'introuvables', 'k-bad'], [k.non_accessible + k.reporte, 'à revoir', 'k-off'], [d.decouverts, 'trouvés hors GLPI', 'k-stock'], [k.restants, 'pas encore contrôlés', '']]
    .filter(([n], i) => n > 0 || i === 0).map(([n, l, c]) => `<div><b>${fmtNum(n)}</b><span class="${c ? `nx-st ${c}` : ''}">${esc(l)}</span></div>`).join('')}</div>
      <div style="padding:0 18px 18px">${progress(k, 'lg')}</div></section>
    <div class="nx-cols3 nx-sect">
      ${block('scan', 'Inventaire physique', `<table class="nx-table"><tbody>${ligne('Conformes', k.conforme, 'k-ok')}${ligne('Avec différences', k.ecart, 'k-warn')}${ligne('Introuvables', k.introuvable, 'k-bad')}${ligne('Non accessibles', k.non_accessible, 'k-off')}${ligne('Reportés', k.reporte, 'k-off')}${ligne('Jamais contrôlés', k.a_inventorier, '')}</tbody></table>`,
    d.decouverts ? `+ ${fmtNum(d.decouverts)} trouvé${d.decouverts > 1 ? 's' : ''} hors GLPI` : '')}
      ${block('monitorCheck', 'État constaté et GLPI', `<table class="nx-table"><thead><tr><th></th><th class="r">Constaté</th><th class="r">GLPI</th></tr></thead><tbody>
        ${ETATS.filter(([key]) => et.par_etat[key].constate || et.par_etat[key].glpi).map(([key, l, c]) => `<tr><td><span class="nx-st ${c}">${esc(l)}</span></td><td class="r num"><b>${fmtNum(et.par_etat[key].constate)}</b></td><td class="r num muted">${fmtNum(et.par_etat[key].glpi)}</td></tr>`).join('')}</tbody></table>`,
    et.differents ? `${fmtNum(et.differents)} différent${et.differents > 1 ? 's' : ''} de GLPI, dans « Corrections pour GLPI »` : 'Aucune différence avec GLPI')}
      ${[q.exacts, q.potentiels, q.conflits, q.confirmes, q.faux_positifs, q.reportes, q.incompletes, q.incoherences, q.resolus, q.sans_decision].every((n) => !n)
    ? block('qualite', 'Qualité des données', `<div class="nx-empty nx-ok">${icon('checkCircle')}<b>Aucune anomalie</b><span>Pas de doublon, pas de fiche incomplète ni d'information incohérente dans cette campagne.</span></div>`)
    : block('qualite', 'Qualité des données', `<table class="nx-table"><tbody>
        ${simple('En double', q.exacts)}${simple('Peut-être en double', q.potentiels)}${simple('Numéros en conflit', q.conflits)}${simple('Même appareil', q.confirmes)}${simple('Appareils différents', q.faux_positifs)}${simple('Plus tard', q.reportes)}
        ${simple('Fiches à compléter', q.incompletes)}${simple('Informations à vérifier', q.incoherences)}${simple('Corrigés', q.resolus, 'k-ok')}${simple('Sans décision', q.sans_decision, 'k-warn')}</tbody></table>`,
    `<a class="lnk" href="#/anomalies?campagne=${d.id}">Examiner les anomalies</a>`)}
    </div>
    ${priorites.length ? `<section class="nx-block nx-sect"><div class="nx-block-head"><h2 class="nx-h2">${icon('flag')}À traiter en priorité</h2></div><div class="nx-scroll"><table class="nx-table"><thead><tr><th>Équipement</th><th>Constat</th><th>Suite</th><th></th></tr></thead><tbody>
      ${priorites.map((p) => `<tr class="link" data-eq="${p.e.id}" tabindex="0"><td><span class="name">${esc(nameOf(p.e))}</span><span class="sub">${esc([p.e.modele, zoneLisible(p.e.site)].filter(Boolean).join(' · '))}</span></td><td>${p.constat}</td><td class="muted">${esc(p.decision)}</td><td class="chev" aria-hidden="true">${icon('right')}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
  const dl = async (path) => { try { const r = await api.download(`/inventaire/campagnes/${d.id}/${path}`); toast(`Fichier enregistré : ${r.name}`); } catch (err) { showError(err); } };
  el.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', () => dl(b.dataset.dl)));
  el.querySelector('#dl').addEventListener('click', (ev) => menu(ev.currentTarget, [
    { label: 'Classeur Excel complet', icon: 'download', action: () => dl('export.xlsx') },
    { label: 'Bilan au format CSV', icon: 'download', action: () => dl('export.csv?liste=bilan') },
    { label: 'Imprimer le bilan', icon: 'print', action: () => window.print() },
  ]));
  const openEq = (tr) => navigate(d.statut === 'en_cours' ? `/inventaire/fiche/${tr.dataset.eq}` : `/machine/${tr.dataset.eq}`);
  el.querySelectorAll('[data-eq]').forEach((tr) => {
    tr.addEventListener('click', () => openEq(tr));
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') openEq(tr); });
  });
  el.querySelector('#more').addEventListener('click', (ev) => {
    const items = [];
    if (d.statut === 'preparation') items.push({ label: 'Démarrer la campagne', icon: 'play', action: () => changerStatut(d, 'demarrer', () => navigate('/inventaire')) });
    if (d.statut === 'en_cours') items.push({ label: 'Mettre en pause', icon: 'clock', action: () => changerStatut(d, 'pause') });
    if (d.statut === 'en_pause') items.push({ label: 'Reprendre', icon: 'play', action: () => changerStatut(d, 'reprendre') });
    if (ouverte) items.push({ label: 'Terminer la campagne…', icon: 'check', action: async () => {
      const ok = await confirmDialog({ title: 'Terminer la campagne ?', message: `Le bilan sera figé${k.restants ? ` avec ${fmtNum(k.restants)} équipement${k.restants > 1 ? 's' : ''} non contrôlé${k.restants > 1 ? 's' : ''}` : ''}. Les contrôles et l'historique sont conservés.`, confirmLabel: 'Terminer la campagne' });
      if (ok) changerStatut(d, 'terminer');
    } });
    items.push({ label: 'Imprimer le bilan', icon: 'print', action: () => window.print() });
    menu(ev.currentTarget, items);
  });
}
