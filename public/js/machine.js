// Fiche équipement (page), formulaire adapté au type (panneau latéral), ajout guidé et formulaires liés : panne, intervention.
import { api, qs } from './api.js';
import { esc, icon, led, situ, verifTag, warrantyTag, fmtDate, fmtDateTime, fmtNum, toast, showError, confirmDialog, formModal, modal, fieldHtml, selectHtml, menu, clearFieldError, showFieldErrors, debounce, plural, familyIcon, materiel } from './ui.js';
import { setLeaveGuard, navigate } from './app.js';
import { device } from './illustrations.js';

/** Champs communs à tous les équipements, par section. Les champs techniques dépendent du type. */
export const GROUPS = [
  { key: 'identite', title: 'Identité', fields: ['type_equipement', 'marque', 'modele', 'num_serie', 'num_inventaire', 'num_immobilisation', 'annee_production'] },
  { key: 'technique', title: 'Informations techniques', fields: [] },
  { key: 'affectation', title: 'Localisation et affectation', fields: ['site', 'emplacement', 'service', 'utilisateur'] },
  { key: 'situation', title: 'Situation', fields: ['statut', 'etat'] },
  { key: 'achat', title: 'Achat et garantie', fields: ['num_commande', 'date_achat', 'garantie_mois'] },
  { key: 'notes', title: 'Observations', fields: ['observations'] },
];
const TECH = ['nom_hote', 'adresse_ip', 'adresse_mac', 'systeme_exploitation', 'uuid', 'nb_ports'];

const HINTS = {
  annee_production: 'Année à 4 chiffres',
  adresse_ip: 'Par exemple 192.168.1.25',
  adresse_mac: 'Par exemple 00:1A:2B:3C:4D:5E',
  uuid: '8-4-4-4-12 caractères',
  garantie_mois: 'De 0 à 120',
};
const SUGGEST = ['marque', 'modele', 'systeme_exploitation', 'utilisateur'];
const IDENT_FIELDS = ['num_serie', 'num_inventaire', 'uuid', 'adresse_mac'];
const ACTIONS = { creation: 'Création', modification: 'Modification', suppression: 'Suppression', statut: 'Vérification', situation: 'Situation', panne: 'Panne', doublon: 'Doublon', fusion: 'Doublon traité', import: 'Import', maintenance: 'Maintenance', restauration: 'Restauration', export: 'Export' };
export const actionLabel = (a) => ACTIONS[a] || a;

/** Configuration d'un type (famille, champs techniques, obligatoires). */
const typeConf = (meta, type) => meta.types.find((t) => t.type === type) || null;
const familleOfType = (meta, type) => typeConf(meta, type)?.famille || null;
const familleLabel = (meta, cle) => meta.familles.find((f) => f.cle === cle)?.libelle || '';
const requiredFor = (meta, type) => new Set(typeConf(meta, type)?.obligatoires || meta.parametres.champs_obligatoires);
/** Libellé d'un champ, adapté au type (adresse IP de gestion pour le matériel réseau). */
function labelFor(meta, f, type) {
  if (f.key === 'adresse_ip' && familleOfType(meta, type) === 'reseau') return 'Adresse IP de gestion';
  if (f.key === 'nom_hote' && ['reseau', 'infrastructure'].includes(familleOfType(meta, type))) return "Nom d'hôte";
  if (f.key === 'utilisateur' && familleOfType(meta, type) !== 'ordinateurs') return 'Utilisateur ou responsable';
  return f.label;
}
/** Champs techniques à montrer : ceux du type, plus ceux déjà renseignés (on ne masque jamais une donnée). */
function techFieldsFor(meta, type, e) {
  const conf = typeConf(meta, type);
  const wanted = conf ? conf.champs : TECH;
  return TECH.filter((k) => wanted.includes(k) || (e && e[k] !== null && e[k] !== undefined && e[k] !== ''));
}

function panneRow(p) {
  return `<li><div class="row between"><strong>${esc(p.description || 'Panne')}</strong>${p.date_fin ? `<span class="tag">Résolue en ${plural(p.duree_jours, 'jour', 'jours')}</span>` : `<span class="tag alert">Depuis ${plural(p.duree_jours, 'jour', 'jours')}</span>`}</div>
    <div class="meta">Du ${esc(fmtDate(p.date_debut))}${p.date_fin ? ` au ${esc(fmtDate(p.date_fin))}` : ''}${p.technicien ? `, ${esc(p.technicien)}` : ''}</div>
    ${p.resolution ? `<div class="small">${esc(p.resolution)}</div>` : ''}
    ${p.date_fin ? '' : `<div class="row mt"><button class="btn sm primary" data-close-panne="${p.id}">Clôturer</button><button class="btn sm quiet danger" data-del-panne="${p.id}">Supprimer</button></div>`}</li>`;
}

function maintRow(m) {
  return `<li><div class="row between"><strong>${esc(m.type_intervention || 'Intervention')}</strong><span class="meta">${esc(fmtDate(m.date_intervention))}</span></div>
    ${m.description ? `<div>${esc(m.description)}</div>` : ''}
    <div class="row between"><span class="meta">${[m.technicien, m.statut].filter(Boolean).map(esc).join(', ')}</span>
    <span><button class="btn sm quiet" data-edit-maint="${m.id}">Modifier</button><button class="btn sm quiet danger" data-del-maint="${m.id}">Supprimer</button></span></div></li>`;
}

export function historyHtml(items) {
  if (!items.length) return '<p class="muted">Aucun événement.</p>';
  return `<ul class="timeline">${items.map((h) => `<li><div><span class="tag">${esc(actionLabel(h.action))}</span> ${esc(h.resume || '')}</div>
    <div class="meta">${esc(fmtDateTime(h.created_at))}${h.auteur ? `, ${esc(h.auteur)}` : ''}</div>
    ${(h.details?.changements || h.details?.champs_repris || []).map((c) => `<div class="small"><b>${esc(c.libelle)}</b> : <del>${esc(c.avant ?? 'vide')}</del> devient <ins>${esc(c.apres ?? 'vide')}</ins></div>`).join('')}</li>`).join('')}</ul>`;
}

function informations(e, meta) {
  const byKey = Object.fromEntries(meta.champs.map((f) => [f.key, f]));
  const fact = (ic, label, v, mono) => `<div>${icon(ic)}<span>${esc(label)}</span><b class="${mono ? 'mono' : ''}">${v ? esc(v) : '<span class="none">Non renseigné</span>'}</b></div>`;
  const sit = meta.situations.find((s) => s.key === e.situation);
  const prop = (label, html, wide) => `<div class="${wide ? 'wide' : ''}"><dt>${esc(label)}</dt><dd>${html || '<span class="none">Non renseigné</span>'}</dd></div>`;
  const mono = (v) => (v ? `<span class="mono">${esc(v)}</span>` : '');
  const tech = techFieldsFor(meta, e.type_equipement, e);
  const famille = e.famille || familleOfType(meta, e.type_equipement);
  return `<div class="m-grid mb">
      <section class="panel m-main"><div class="m-pic">${device(e.type_equipement)}</div>
        <div class="m-facts">
          ${fact('layers', 'Catégorie', famille ? familleLabel(meta, famille) : '')}${fact('parc', 'Type', e.type_equipement)}${fact('tag', 'Marque', e.marque)}
          ${fact('cpu', 'Modèle', e.modele)}${fact('hash', 'N° de série', e.num_serie, true)}${fact('list', 'N° d\'inventaire', e.num_inventaire, true)}
        </div></section>
      <section class="panel m-card2"><h2>Situation</h2><div class="alert-box s-${e.situation}">${led(e.situation)}${esc(sit?.label || 'Non renseigné')}</div>
        ${e.panne_depuis ? `<div class="m-sub">Depuis le ${esc(fmtDate(e.panne_depuis))}</div>` : e.glpi_statut ? `<div class="m-sub">Statut GLPI : ${esc(e.glpi_statut)}</div>` : ''}</section>
      <section class="panel m-card2"><h2>${esc(labelFor(meta, byKey.utilisateur, e.type_equipement))}</h2><div class="m-line">${icon('user')}${e.utilisateur ? esc(e.utilisateur) : '<span class="none">Non affecté</span>'}</div><div class="m-sub">${esc(e.service || '')}</div></section>
      <section class="panel m-card2"><h2>Localisation</h2><div class="m-line">${icon('pin')}${e.site ? esc(e.site) : '<span class="none">Non renseignée</span>'}</div>${e.emplacement ? `<div class="m-sub">${esc(e.emplacement)}</div>` : ''}${e.glpi_lieu ? `<div class="m-sub">Lieu GLPI : ${esc(e.glpi_lieu)}</div>` : ''}</section>
      <section class="panel m-card2"><h2>Garantie</h2><div class="m-line">${icon('qualite')}${e.fin_garantie ? esc(fmtDate(e.fin_garantie)) : '<span class="none">Non calculable</span>'}</div><div class="m-sub">${warrantyTag(e.statut_garantie)}</div></section>
    </div>
    <div class="cols cols-2" style="align-items:start">
      ${tech.length ? `<section class="panel"><div class="panel-head"><h2>Informations techniques</h2></div><div class="panel-body"><dl class="props">
        ${tech.map((k) => prop(labelFor(meta, byKey[k], e.type_equipement), ['adresse_ip', 'adresse_mac', 'uuid', 'nom_hote'].includes(k) ? mono(e[k]) : esc(e[k] ?? ''))).join('')}
      </dl></div></section>` : ''}
      <section class="panel"><div class="panel-head"><h2>Achat et suivi</h2></div><div class="panel-body"><dl class="props">
        ${prop('N° de commande', mono(e.num_commande))}${prop('N° d\'immobilisation', mono(e.num_immobilisation))}${prop('Année de production', esc(e.annee_production ?? ''))}${prop('Date d\'achat', esc(fmtDate(e.date_achat)))}
        ${prop('Garantie', e.garantie_mois !== null ? `${esc(e.garantie_mois)} mois` : '')}${prop('Âge', e.age_annees !== null ? `${esc(fmtNum(e.age_annees))} ans` : '')}${prop('Dernière maintenance', esc(fmtDate(e.derniere_maintenance)))}
        ${prop('Identifiant GLPI', e.glpi_id ? `${esc(e.glpi_id)} <span class="muted small">${esc(e.glpi_type || '')}</span>` : '')}
      </dl></div></section>
    </div>
    ${e.observations ? `<section class="panel mt"><div class="panel-head"><h2>Observations</h2></div><div class="panel-body obs">${esc(e.observations).replace(/\n/g, '<br>')}</div></section>` : ''}`;
}

const groupLabel = (g) => g.partages.map((p) => `${p.libelle} ${p.valeur}`).join(', ');

function controles(e, meta) {
  const buttons = meta.statuts_verification.map((s) => {
    const blocked = e.blocages[s.key] || [];
    const current = e.statut_verification === s.key;
    return `<button class="btn sm ${current ? 'primary' : ''}" data-verif="${s.key}" ${current || blocked.length || e.archive ? 'disabled' : ''} title="${esc(blocked.join(' '))}">${esc(s.label)}</button>`;
  }).join('');
  const motifs = [...new Set([...(e.blocages.valide || []), ...(e.blocages.pret_export || [])])];
  const natures = { incomplet: 'À compléter', incoherent: 'Incohérence', reference: 'Hors liste' };
  return `<div class="cols cols-2">
    <section class="panel"><div class="panel-head"><h2>Vérification</h2></div><div class="panel-body"><div class="row">${buttons}</div>
      ${motifs.length && !e.archive ? `<div class="note warn mt"><ul>${motifs.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}</div></section>
    <section class="panel"><div class="panel-head"><h2>GLPI</h2></div><div class="panel-body"><p class="${e.glpi_id ? '' : 'muted'}">${e.glpi_id ? `${esc(e.glpi_type || 'Objet')} n° ${esc(e.glpi_id)}${e.glpi_sync_at ? `, importé le ${esc(fmtDateTime(e.glpi_sync_at))}` : ''}` : 'Non reliée à GLPI'}</p>
      ${e.glpi_statut ? `<p class="small muted">Statut d'origine : ${esc(e.glpi_statut)}</p>` : ''}${e.glpi_lieu ? `<p class="small muted">Lieu d'origine : ${esc(e.glpi_lieu)} (non retenu comme site)</p>` : ''}</div></section>
    <section class="panel"><div class="panel-head"><h2>Anomalies</h2></div><div class="panel-body">${e.anomalies.length ? `<ul class="timeline">${e.anomalies.map((a) => `<li><span class="tag ${a.nature === 'incomplet' ? '' : a.severite === 'erreur' ? 'alert' : 'warn'}">${esc(natures[a.nature] || 'Alerte')}</span> ${esc(a.message)}</li>`).join('')}</ul>` : '<p class="muted">Aucune anomalie.</p>'}</div></section>
    <section class="panel"><div class="panel-head"><h2>Doublons et conflits</h2></div><div class="panel-body">${e.groupes_doublons.length ? `<ul class="timeline">${e.groupes_doublons.map((g) => `<li><div class="row between"><span>${g.nature === 'exact' ? '<span class="tag alert">Doublon exact</span>' : '<span class="tag warn">Conflit</span>'} ${esc(groupLabel(g))}</span><a class="btn sm" href="#/qualite/groupe${qs({ cle: g.cle })}">Comparer</a></div>
      <div class="meta">Avec ${g.autres.map((o) => esc(o.num_inventaire || o.nom_hote || `Fiche ${o.id}`)).join(', ')}${g.contradictions.length ? `. ${esc(g.contradictions.map((c) => c.libelle).join(', '))} différent(s)` : ''}</div></li>`).join('')}</ul>` : '<p class="muted">Aucun identifiant partagé avec une autre fiche.</p>'}</div></section>
  </div>`;
}

let currentTab = { id: null, tab: 'infos' };

export async function render({ el, params, meta }) {
  if (currentTab.id !== params.id) currentTab = { id: params.id, tab: 'infos' };
  let e;
  let inv = null;

  /** Inventaire physique : statut dans la campagne ouverte et contrôles de toutes les campagnes (lecture seule ici). */
  function inventaireHtml() {
    if (!inv) return '<section class="panel"><div class="panel-body"><p class="muted">Chargement…</p></div></section>';
    const LBL = { conforme: 'Inventorié conforme', ecart: 'Inventorié avec écart', introuvable: 'Introuvable', non_accessible: 'Non accessible', reporte: 'Reporté' };
    const o = inv.campagne_ouverte;
    return `<section class="panel"><div class="panel-body">
      ${o ? `<div class="note mb"><strong>${esc(o.nom)}</strong>${o.statut_equipement ? `Statut d'inventaire : ${esc(LBL[o.statut_equipement])}.` : 'Pas encore contrôlé dans cette campagne.'} <a href="#/inventaire/travail?eq=${e.id}">Ouvrir dans l'inventaire physique</a></div>` : ''}
      ${inv.controles.length ? `<ul class="hist">${inv.controles.map((h) => `<li><span class="ist ist-${h.resultat}">${esc(LBL[h.resultat])}</span><span>${esc(fmtDateTime(h.created_at))} · ${esc(h.campagne_nom)}${h.technicien ? ` · ${esc(h.technicien)}` : ''}${h.actif ? '' : ' (remplacé)'}</span>${h.motif || h.observations ? `<small>${esc([h.motif, h.observations].filter(Boolean).join(' · '))}</small>` : ''}</li>`).join('')}</ul>` : '<p class="muted">Aucun contrôle physique enregistré.</p>'}
    </div></section>`;
  }

  function paint() {
    const nbAno = e.anomalies.length + e.groupes_doublons.length;
    const title = e.num_inventaire || e.nom_hote || materiel(e.marque, e.modele) || `Fiche ${e.id}`;
    const open = e.pannes.find((p) => !p.date_fin);
    const tabs = [['infos', 'Informations'], ['pannes', `Pannes (${e.pannes.length})`], ['maintenance', `Maintenance (${e.maintenances.length})`], ['controles', `Contrôles${nbAno ? ` (${nbAno})` : ''}`], ['inventaire', 'Inventaire physique'], ['historique', 'Historique']];
    const tab = currentTab.tab;
    const famille = e.famille || familleOfType(meta, e.type_equipement);
    const content = tab === 'pannes'
      ? `<section class="panel"><div class="panel-body">${e.pannes.length ? `<ul class="timeline">${e.pannes.map(panneRow).join('')}</ul>` : '<p class="muted">Aucune panne.</p>'}</div></section>`
      : tab === 'maintenance'
        ? `<section class="panel"><div class="panel-body">${e.archive ? '' : '<button class="btn sm primary" id="add-maint">Ajouter une intervention</button>'}${e.maintenances.length ? `<ul class="timeline mt">${e.maintenances.map(maintRow).join('')}</ul>` : '<p class="muted mt">Aucune intervention.</p>'}</div></section>`
        : tab === 'controles' ? controles(e, meta)
          : tab === 'inventaire' ? inventaireHtml()
          : tab === 'historique' ? `<section class="panel"><div class="panel-body">${historyHtml(e.historique)}</div></section>`
            : informations(e, meta);

    el.innerHTML = `<div class="crumbs"><a href="#/parc">Parc</a><span>›</span>${famille ? `<a href="#/parc${qs({ famille })}">${esc(familleLabel(meta, famille))}</a><span>›</span>` : ''}${e.type_equipement ? `<a href="#/parc${qs({ famille: famille || undefined, type_equipement: e.type_equipement })}">${esc(e.type_equipement)}</a><span>›</span>` : ''}<span>${esc(title)}</span></div>
      <div class="page-head"><div class="m-title"><h1>${esc(title)}</h1>${situ(meta, e.situation)}${verifTag(meta, e.statut_verification)}${e.archive ? '<span class="tag">Fiche écartée</span>' : ''}</div>
        <div class="actions">${e.archive ? '<button class="btn primary" id="restore">Restaurer</button>' : `<button class="btn primary" id="edit">${icon('edit')}Modifier</button>`}<button class="btn" id="more">Actions ${icon('down')}</button></div></div>
      <div class="tabs mb" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-tab="${k}" class="${tab === k ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
      <div id="content">${content}</div>`;

    el.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { currentTab.tab = b.dataset.tab; paint(); }));
    el.querySelector('#edit')?.addEventListener('click', () => openForm(meta, e));
    el.querySelector('#restore')?.addEventListener('click', async () => {
      try { await api.post(`/equipements/${e.id}/restaurer`); toast('Fiche restaurée.'); } catch (err) { showError(err); }
    });
    el.querySelector('#more').addEventListener('click', (ev) => {
      const items = [];
      if (!e.archive) {
        if (open) items.push({ label: 'Clôturer la panne', icon: 'check', action: () => closePanne(meta, open) });
        else if (e.situation !== 'reforme') items.push({ label: 'Déclarer une panne', icon: 'panne', action: () => declarePanne(meta, e) });
        meta.situations.filter((s) => ['production', 'stock', 'reparation', 'reforme'].includes(s.key) && s.key !== e.situation)
          .forEach((s) => items.push({ label: s.label, led: s.key, action: () => changeSituation([e.id], s) }));
        items.push({ label: 'Dupliquer (même modèle)', icon: 'plus', action: () => openForm(meta, null, { type: e.type_equipement, modele: e }) });
      }
      items.push({ label: 'Supprimer la fiche', icon: 'trash', action: () => removeMachine(e, title) });
      menu(ev.currentTarget, items);
    });
    el.querySelector('#content').addEventListener('click', contentClicks);
  }

  async function contentClicks(ev) {
    const t = ev.target.closest('[data-close-panne],[data-del-panne],[data-edit-maint],[data-del-maint],[data-verif],#add-maint');
    if (!t) return;
    if (t.dataset.closePanne) closePanne(meta, e.pannes.find((p) => p.id === Number(t.dataset.closePanne)));
    else if (t.dataset.delPanne) {
      const ok = await confirmDialog({ title: 'Supprimer cette panne', message: 'L\'équipement reprend sa situation d\'avant.', confirmLabel: 'Supprimer', danger: true });
      if (ok) { try { await api.del(`/pannes/${t.dataset.delPanne}`); toast('Panne supprimée.'); } catch (err) { showError(err); } }
    } else if (t.dataset.editMaint) maintenanceForm({ meta, equipementId: e.id, existing: e.maintenances.find((m) => m.id === Number(t.dataset.editMaint)) });
    else if (t.dataset.delMaint) {
      const ok = await confirmDialog({ title: 'Supprimer cette intervention', message: 'Elle sera définitivement supprimée.', confirmLabel: 'Supprimer', danger: true });
      if (ok) { try { await api.del(`/maintenances/${t.dataset.delMaint}`); toast('Intervention supprimée.'); } catch (err) { showError(err); } }
    } else if (t.dataset.verif) {
      try {
        const r = await api.post('/equipements/statut', { ids: [e.id], statut: t.dataset.verif });
        if (r.refuses.length) toast('Changement refusé.', 'err', r.refuses[0].motifs);
      } catch (err) { showError(err); }
    } else if (t.id === 'add-maint') maintenanceForm({ meta, equipementId: e.id });
  }

  const load = async () => {
    e = await api.get(`/equipements/${params.id}`);
    paint();
    api.get(`/inventaire/equipements/${params.id}`).then((r) => { inv = r; if (currentTab.tab === 'inventaire') paint(); }).catch(() => {});
  };
  await load();
  const onChange = () => load().catch(() => {});
  document.addEventListener('data-changed', onChange);
  return () => document.removeEventListener('data-changed', onChange);
}

export async function changeSituation(ids, situation, done) {
  try {
    const r = await api.post('/equipements/situation', { ids, situation: situation.key });
    if (r.refuses.length) toast(`${r.modifies} mise(s) à jour, ${r.refuses.length} refusée(s).`, 'warn', r.refuses.slice(0, 4).map((x) => `${x.num_inventaire || `Fiche ${x.id}`} : ${x.motifs.join(' ')}`));
    else toast(ids.length > 1 ? `${ids.length} équipements : ${situation.label.toLowerCase()}.` : `Équipement : ${situation.label.toLowerCase()}.`);
    done?.();
  } catch (err) { showError(err); }
}

async function removeMachine(e, title) {
  const ok = await confirmDialog({
    title: `Supprimer ${title}`,
    message: '<p>La fiche, ses pannes et ses interventions seront définitivement supprimées.</p><p class="small muted mt">Pour un équipement sorti du parc, préférez « Réformé ».</p>',
    confirmLabel: 'Supprimer définitivement', danger: true,
  });
  if (!ok) return;
  try {
    await api.del(`/equipements/${e.id}`);
    toast('Fiche supprimée.');
    navigate('/parc');
  } catch (err) { showError(err); }
}

export function declarePanne(meta, e, done) {
  formModal({
    title: `Panne sur ${e.num_inventaire || e.nom_hote || `la fiche ${e.id}`}`,
    fields: fieldHtml({ name: 'description', label: 'Que se passe-t-il ?', required: true, wide: true, control: '<textarea name="description" maxlength="500" placeholder="Ne démarre plus, écran noir…"></textarea>' })
      + fieldHtml({ name: 'date_debut', label: 'Depuis le', control: `<input type="date" name="date_debut" value="${new Date().toLocaleDateString('sv-SE')}">` })
      + fieldHtml({ name: 'technicien', label: 'Technicien', control: '<input type="text" name="technicien" maxlength="120">' })
      + '<label class="check wide"><input type="checkbox" name="en_reparation"> Part en réparation</label>',
    submitLabel: 'Déclarer la panne',
    onSubmit: async (data) => {
      await api.post(`/equipements/${e.id}/pannes`, data);
      toast('Panne déclarée.');
      done?.();
    },
  });
}

export function closePanne(meta, p, done) {
  formModal({
    title: 'Clôturer la panne',
    fields: fieldHtml({ name: 'issue', label: 'Que devient l\'équipement ?', wide: true, control: selectHtml('issue', Object.entries(meta.issues_panne), 'remise_en_service', null) })
      + fieldHtml({ name: 'date_fin', label: 'Résolue le', control: `<input type="date" name="date_fin" value="${new Date().toLocaleDateString('sv-SE')}">` })
      + fieldHtml({ name: 'technicien', label: 'Technicien', control: `<input type="text" name="technicien" maxlength="120" value="${esc(p.technicien || '')}">` })
      + fieldHtml({ name: 'resolution', label: 'Ce qui a été fait', wide: true, control: '<textarea name="resolution" maxlength="500"></textarea>' }),
    submitLabel: 'Clôturer la panne',
    onSubmit: async (data) => {
      await api.post(`/pannes/${p.id}/cloturer`, data);
      toast('Panne clôturée.');
      done?.();
    },
  });
}

export function maintenanceForm({ meta, equipementId, existing = null, onSaved }) {
  const m = existing || {};
  formModal({
    title: existing ? 'Modifier l\'intervention' : 'Nouvelle intervention',
    fields: fieldHtml({ name: 'date_intervention', label: 'Date', required: true, control: `<input type="date" name="date_intervention" value="${esc(m.date_intervention || new Date().toLocaleDateString('sv-SE'))}">` })
      + fieldHtml({ name: 'type_intervention', label: 'Type', control: selectHtml('type_intervention', meta.listes.type_intervention || [], m.type_intervention || '') })
      + fieldHtml({ name: 'description', label: 'Description', wide: true, control: `<textarea name="description" maxlength="2000">${esc(m.description || '')}</textarea>` })
      + fieldHtml({ name: 'technicien', label: 'Technicien', control: `<input type="text" name="technicien" maxlength="120" value="${esc(m.technicien || '')}">` })
      + fieldHtml({ name: 'statut', label: 'Statut', control: selectHtml('statut', meta.listes.statut_intervention || [], m.statut || '') }),
    submitLabel: existing ? 'Enregistrer' : 'Ajouter l\'intervention',
    onSubmit: async (data) => {
      if (existing) await api.put(`/maintenances/${existing.id}`, data);
      else await api.post(`/equipements/${equipementId}/maintenances`, data);
      toast(existing ? 'Intervention enregistrée.' : 'Intervention ajoutée.');
      onSaved?.();
    },
  });
}

/** Choix d'un équipement par recherche. */
export function pickMachine(onPick, { filter = {} } = {}) {
  const dlg = modal({
    title: 'Choisir l\'équipement',
    body: '<input type="search" id="pick-q" aria-label="Rechercher" placeholder="N° d\'inventaire, N° de série, utilisateur" autocomplete="off"><div id="pick-res" class="mt"></div>',
  });
  const res = dlg.el.querySelector('#pick-res');
  const search = async (q) => {
    const r = await api.get(`/equipements${qs({ q, pageSize: 8, ...filter })}`);
    res.innerHTML = r.items.length
      ? `<div class="list-mini">${r.items.map((e) => `<a href="#" data-pick="${e.id}" style="grid-template-columns:14px minmax(0,1fr) auto">${led(e.situation)}<span>${esc(e.num_inventaire || e.nom_hote || `Fiche ${e.id}`)}</span><small class="muted">${esc(materiel(e.marque, e.modele))}</small></a>`).join('')}</div>`
      : '<p class="muted">Aucun équipement trouvé.</p>';
    res.onclick = (ev) => {
      const a = ev.target.closest('[data-pick]');
      if (!a) return;
      ev.preventDefault();
      dlg.close();
      onPick(r.items.find((e) => e.id === Number(a.dataset.pick)));
    };
  };
  dlg.el.querySelector('#pick-q').addEventListener('input', debounce((ev) => search(ev.target.value)));
  search('');
}

/**
 * Ajout guidé : famille, puis type, puis formulaire adapté. Si le type est déjà connu
 * (bouton d'une catégorie du parc), le formulaire s'ouvre directement.
 */
export function addEquipment(meta, { famille = null, type = null } = {}) {
  if (type) { openForm(meta, null, { type }); return; }
  const familles = meta.familles.filter((f) => f.actif);
  const typesOf = (cle) => meta.types.filter((t) => t.famille === cle && t.actif).map((t) => t.type);
  const dlg = modal({ title: 'Ajouter un équipement', body: '<div id="add-flow"></div>' });
  dlg.el.querySelector('.modal')?.classList.add('wide');
  const box = dlg.el.querySelector('#add-flow');
  function stepFamilies() {
    box.innerHTML = `<p class="muted mb">Quel type d'équipement ?</p><div class="pick-grid">${familles.map((f) => `<button class="pick-card" data-f="${esc(f.cle)}" type="button">${icon(f.icone || 'box')}<b>${esc(f.libelle)}</b><small>${esc(typesOf(f.cle).slice(0, 4).join(', '))}</small></button>`).join('')}</div>`;
  }
  function stepTypes(cle) {
    const f = familles.find((x) => x.cle === cle);
    const types = typesOf(cle);
    box.innerHTML = `<div class="row mb"><button class="btn sm quiet" data-back type="button">${icon('left')}Retour</button><b>${esc(f.libelle)}</b></div>
      ${types.length ? `<div class="pick-grid types">${types.map((t) => `<button class="pick-card" data-t="${esc(t)}" type="button"><span class="pick-pic">${device(t)}</span><b>${esc(t)}</b></button>`).join('')}</div>` : '<p class="muted">Aucun type actif dans cette famille. Ajoutez-en un dans Réglages.</p>'}`;
  }
  box.addEventListener('click', (ev) => {
    const f = ev.target.closest('[data-f]');
    if (f) { stepTypes(f.dataset.f); return; }
    if (ev.target.closest('[data-back]')) { stepFamilies(); return; }
    const t = ev.target.closest('[data-t]');
    if (t) { dlg.close(); openForm(meta, null, { type: t.dataset.t }); }
  });
  if (famille && familles.some((f) => f.cle === famille)) stepTypes(famille);
  else stepFamilies();
}

// Formulaire de fiche, dans un panneau latéral
const form = { el: null };

export function closeForm() {
  form.el?.remove();
  form.el = null;
}

function typeSelect(meta, value) {
  const active = (cle) => meta.types.filter((t) => t.famille === cle && (t.actif || t.type === value));
  const groups = meta.familles.map((f) => [f, active(f.cle)]).filter(([, ts]) => ts.length);
  const known = meta.types.some((t) => t.type === value);
  return `<select id="f-type_equipement" name="type_equipement"><option value="">Choisir</option>${groups.map(([f, ts]) => `<optgroup label="${esc(f.libelle)}">${ts.map((t) => `<option ${t.type === value ? 'selected' : ''}>${esc(t.type)}</option>`).join('')}</optgroup>`).join('')}${value && !known ? `<option selected value="${esc(value)}">${esc(value)} (hors liste)</option>` : ''}</select>`;
}

function inputHtml(f, value, meta) {
  const v = value ?? '';
  const id = `f-${f.key}`;
  if (f.key === 'type_equipement') return typeSelect(meta, v);
  if (f.liste) {
    const opts = meta.listes[f.liste] || [];
    const out = v && !opts.includes(v);
    return `<select id="${id}" name="${f.key}"><option value="">Choisir</option>${opts.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}${out ? `<option selected value="${esc(v)}">${esc(v)} (hors liste)</option>` : ''}</select>`;
  }
  if (f.key === 'observations') return `<textarea id="${id}" name="${f.key}" maxlength="${f.max}" rows="3">${esc(v)}</textarea>`;
  if (f.type === 'date') return `<input type="date" id="${id}" name="${f.key}" value="${esc(v)}" min="1990-01-01">`;
  if (f.type === 'int') return `<input type="number" id="${id}" name="${f.key}" value="${esc(v)}" min="${f.min}" max="${f.max}" step="1" inputmode="numeric">`;
  const list = SUGGEST.includes(f.key) ? ` list="dl-${f.key}"` : '';
  const input = `<input type="text" id="${id}" name="${f.key}" value="${esc(v)}" ${f.max ? `maxlength="${f.max}"` : ''}${list} autocomplete="off" ${['num_serie', 'adresse_ip', 'adresse_mac', 'num_inventaire', 'uuid', 'num_immobilisation'].includes(f.key) ? 'class="mono" spellcheck="false"' : ''}>`;
  if (f.key === 'num_inventaire') return `<div class="input-with">${input}<button class="btn sm" type="button" id="gen-inv" data-tip="Proposer le prochain numéro libre">Générer</button></div>`;
  return input;
}

const collect = (root) => Object.fromEntries([...root.querySelectorAll('[name]')].map((i) => [i.name, i.value.trim() === '' ? null : i.value]));

/**
 * Formulaire d'une fiche (création ou modification). Les champs techniques suivent le type
 * choisi ; changer de type ne perd aucune valeur saisie.
 * @param {object} opts { type, modele (fiche dont reprendre marque/modèle), garder (valeurs à reprendre : ajout en série) }
 */
export function openForm(meta, e, { type = null, modele = null, garder = null } = {}) {
  closeForm();
  const creating = !e;
  const byKey = Object.fromEntries(meta.champs.map((f) => [f.key, f]));
  const values = { ...(e || {}) };
  if (creating) {
    if (type) values.type_equipement = type;
    if (modele) Object.assign(values, { marque: modele.marque, modele: modele.modele, type_equipement: modele.type_equipement, site: modele.site, service: modele.service });
    if (garder) Object.assign(values, garder);
    if (!values.statut) values.statut = 'En service';
  }
  const root = document.createElement('div');
  const titleType = values.type_equipement ? ` : ${values.type_equipement.toLowerCase()}` : '';
  root.innerHTML = `<div class="scrim"></div><aside class="drawer" role="dialog" aria-modal="true" aria-label="${creating ? 'Nouvel équipement' : 'Modifier la fiche'}" tabindex="-1">
    <div class="drawer-head"><div class="grow"><h2>${creating ? `Nouvel équipement${esc(titleType)}` : `Modifier ${esc(e.num_inventaire || e.nom_hote || `la fiche ${e.id}`)}`}</h2>
      ${values.type_equipement && familleOfType(meta, values.type_equipement) ? `<p class="muted small">${familyIcon(meta, familleOfType(meta, values.type_equipement))} ${esc(familleLabel(meta, familleOfType(meta, values.type_equipement)))}</p>` : ''}</div>
      <button class="icon-btn" id="f-close" aria-label="Fermer">${icon('x')}</button></div>
    <form class="drawer-body" id="form" novalidate>
      <div id="form-note"></div>
      ${!creating && ['valide', 'pret_export'].includes(e.statut_verification) ? '<div class="note warn mb">Fiche validée : la modifier la renverra en vérification.</div>' : ''}
      <div id="sections"></div>
      ${SUGGEST.map((k) => `<datalist id="dl-${k}"></datalist>`).join('')}
    </form>
    <div class="drawer-foot"><button class="btn" id="f-cancel" type="button">Annuler</button>
      ${creating ? '<button class="btn" id="f-save-next" type="button">Enregistrer et ajouter un autre</button>' : ''}
      <button class="btn primary" id="f-save" type="button">${creating ? 'Enregistrer' : 'Enregistrer'}</button></div></aside>`;
  document.getElementById('overlay-root').appendChild(root);
  form.el = root;
  const panel = root.querySelector('.drawer');
  panel.focus();
  const f = root.querySelector('#form');
  const sections = root.querySelector('#sections');

  function paintSections(current) {
    const t = current.type_equipement || null;
    const required = requiredFor(meta, t);
    const tech = techFieldsFor(meta, t, current);
    sections.innerHTML = GROUPS.map((g) => {
      const keys = g.key === 'technique' ? tech : g.fields;
      if (!keys.length) return '';
      return `<section class="form-section"><h3>${esc(g.title)}</h3><div class="form-grid">${keys.map((k) => fieldHtml({
        name: k, label: labelFor(meta, byKey[k], t), required: required.has(k), hint: HINTS[k], wide: k === 'observations', control: inputHtml(byKey[k], current[k], meta),
      })).join('')}</div>${g.key === 'identite' ? '<div id="ident-note"></div>' : ''}</section>`;
    }).join('');
  }
  paintSections(values);
  const initial = JSON.stringify(collect(f));
  let saved = false;
  let doublons = [];
  const dirty = () => !saved && JSON.stringify(collect(f)) !== initial;
  const ask = () => window.confirm('Des modifications ne sont pas enregistrées. Quitter quand même ?');
  setLeaveGuard((silent) => !dirty() || (!silent && ask()));
  for (const k of SUGGEST) {
    api.get(`/equipements/valeurs/${k}`).then((vals) => {
      const dl = root.querySelector(`#dl-${k}`);
      if (dl) dl.innerHTML = vals.slice(0, 200).map((v) => `<option value="${esc(v)}">`).join('');
    }).catch(() => {});
  }

  // Identifiants déjà portés par une autre fiche : signalés dès la saisie.
  async function checkIdentifiers() {
    const data = collect(f);
    const params = Object.fromEntries(IDENT_FIELDS.filter((k) => data[k]).map((k) => [k, data[k]]));
    const note = root.querySelector('#ident-note');
    if (!Object.keys(params).length) { doublons = []; if (note) note.innerHTML = ''; return doublons; }
    try {
      doublons = await api.get(`/equipements/identifiants${qs({ ...params, exclure: e?.id })}`);
    } catch { doublons = []; }
    if (note) {
      note.innerHTML = doublons.length ? `<div class="note warn mt"><strong>Identifiant déjà utilisé</strong>${doublons.map((d) => `<div>${esc(d.partages.map((p) => p.libelle).join(', '))} : <a href="#/machine/${d.id}" target="_blank">${esc(d.num_inventaire || d.nom_hote || `Fiche ${d.id}`)}</a> <span class="muted">${esc([d.num_inventaire ? d.nom_hote : null, materiel(d.marque, d.modele), d.glpi_id ? `GLPI ${d.glpi_id}` : null].filter(Boolean).join(' · '))}</span></div>`).join('')}</div>` : '';
    }
    return doublons;
  }
  f.addEventListener('input', (ev) => clearFieldError(ev.target));
  f.addEventListener('change', (ev) => {
    if (ev.target.name === 'type_equipement') { paintSections(collect(f)); checkIdentifiers(); }
    else if (IDENT_FIELDS.includes(ev.target.name)) checkIdentifiers();
  });
  f.addEventListener('click', async (ev) => {
    if (ev.target.closest('#gen-inv')) {
      try {
        const r = await api.get('/equipements/prochain-inventaire');
        const input = root.querySelector('#f-num_inventaire');
        input.value = r.valeur;
        clearFieldError(input);
        checkIdentifiers();
      } catch (err) { showError(err); }
    }
  });
  const cancel = () => {
    if (dirty() && !ask()) return;
    saved = true;
    setLeaveGuard(null);
    closeForm();
  };
  root.querySelector('.scrim').addEventListener('click', cancel);
  root.querySelector('#f-close').addEventListener('click', cancel);
  root.querySelector('#f-cancel').addEventListener('click', cancel);
  panel.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') cancel(); });
  const save = async (next) => {
    const data = collect(f);
    const buttons = root.querySelectorAll('.drawer-foot .btn');
    root.querySelector('#form-note').innerHTML = '';
    if (creating) {
      const found = await checkIdentifiers();
      if (found.length) {
        const ok = await confirmDialog({
          title: 'Identifiant déjà utilisé',
          message: `<p>${esc(found[0].partages.map((p) => p.libelle).join(', '))} déjà présent sur ${esc(found[0].num_inventaire || found[0].nom_hote || `la fiche ${found[0].id}`)}.</p><p class="small muted mt">Si c'est le même équipement, complétez plutôt sa fiche existante.</p>`,
          confirmLabel: 'Enregistrer quand même',
        });
        if (!ok) return;
      }
    }
    buttons.forEach((b) => { b.disabled = true; });
    try {
      const r = creating ? await api.post('/equipements', data) : await api.put(`/equipements/${e.id}`, { ...data, updated_at: e.updated_at });
      saved = true;
      setLeaveGuard(null);
      closeForm();
      toast(creating ? 'Équipement enregistré.' : 'Modifications enregistrées.');
      if (r.groupes_doublons?.length) toast(r.groupes_doublons.some((g) => g.nature === 'exact') ? 'Doublon exact détecté : voir l\'onglet Contrôles.' : 'Identifiant partagé avec un autre équipement.', 'warn');
      if (creating && next) {
        // Ajout en série : même type, même lieu, même situation ; les identifiants sont à saisir.
        openForm(meta, null, { garder: { type_equipement: data.type_equipement, marque: data.marque, modele: data.modele, site: data.site, service: data.service, statut: data.statut, etat: data.etat, date_achat: data.date_achat, garantie_mois: data.garantie_mois } });
      } else if (creating) navigate(`/machine/${r.id}`);
    } catch (err) {
      buttons.forEach((b) => { b.disabled = false; });
      if (showFieldErrors(f, err)) root.querySelector('#form-note').innerHTML = '<div class="note alert mb"><strong>Fiche non enregistrée</strong>Corrigez les champs signalés.</div>';
      else showError(err);
    }
  };
  root.querySelector('#f-save').addEventListener('click', () => save(false));
  root.querySelector('#f-save-next')?.addEventListener('click', () => save(true));
  f.addEventListener('submit', (ev) => { ev.preventDefault(); save(false); });
}
