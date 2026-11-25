// Fiche de référence d'un équipement, en lecture seule : valeurs de la liste de référence (GLPI),
// contrôles d'inventaire successifs, doublons signalés et historique complet de la fiche.
// Les pannes et interventions anciennes restent en base et sont listées ici, sans écran de saisie.
import { api } from '../api.js';
import { esc, icon, fmtDate, fmtDateTime, familyIcon, typeIcon, materiel, zoneLisible } from '../ui.js';
import { st, nameOf, ETAT_LABEL } from './inv.js';

const GROUPES = [
  ['Identité', 'tag', ['type_equipement', 'marque', 'modele', 'num_serie', 'num_inventaire', 'num_immobilisation', 'num_commande', 'annee_production', 'glpi_id']],
  ['Réseau et système', 'network', ['nom_hote', 'adresse_ip', 'adresse_mac', 'systeme_exploitation', 'uuid', 'nb_ports']],
  ['Lieu et affectation', 'pin', ['site', 'emplacement', 'service', 'utilisateur']],
  ['Situation dans GLPI', 'monitorCheck', ['statut', 'etat']],
  ['Observations', 'journal', ['observations']],
];
const MONO = new Set(['num_serie', 'num_inventaire', 'num_immobilisation', 'uuid', 'adresse_mac', 'adresse_ip', 'glpi_id']);
const ACTIONS = { creation: 'Création', modification: 'Modification', suppression: 'Suppression', statut: 'Vérification', situation: 'Situation', panne: 'Panne', doublon: 'Doublon', fusion: 'Doublon traité', import: 'Import', maintenance: 'Maintenance', restauration: 'Restauration', export: 'Export', inventaire: 'Inventaire' };
const NATURE = { exact: ['Doublon exact', 'k-bad'], potentiel: ['Doublon potentiel', 'k-warn'], conflit: ["Conflit d'identifiants", 'k-warn'] };

export async function render({ el, params, meta }) {
  const [e, inv] = await Promise.all([api.get(`/equipements/${params.id}`), api.get(`/inventaire/equipements/${params.id}`)]);
  const label = (k) => meta.champs.find((f) => f.key === k)?.label || ({ glpi_id: 'Identifiant GLPI', site: 'Zone' }[k] || k);
  const val = (k) => (e[k] === null || e[k] === undefined || e[k] === '' ? '<span class="muted">—</span>' : `<span class="${MONO.has(k) ? 'mono' : ''}">${esc(e[k])}</span>`);
  // Seules les informations renseignées sont affichées ; les champs vides sont comptés en bas de page.
  const rempli = (k) => k in e && e[k] !== null && e[k] !== undefined && e[k] !== '';
  const groupes = GROUPES.map(([t, ic, keys]) => [t, ic, keys.filter(rempli)]).filter(([, , keys]) => keys.length);
  const vides = GROUPES.flatMap(([, , keys]) => keys.filter((k) => k in e && !rempli(k) && k !== 'nb_ports')).map(label);
  const ouverte = inv.campagne_ouverte;
  const enCours = ouverte && ouverte.statut === 'en_cours' && ouverte.statut_equipement !== null;
  const etatDe = (c) => {
    const k = c.constate?.etat_operationnel;
    return k ? ` · état constaté : ${esc(ETAT_LABEL[k] || k)}${c.attendu?.situation && c.attendu.situation !== k ? ` (GLPI : ${esc(ETAT_LABEL[c.attendu.situation] || c.attendu.situation)})` : ''}` : '';
  };
  const anciens = [...(e.pannes || []).map((p) => ({ d: p.date_debut, t: `Panne${p.description ? ` : ${p.description}` : ''}${p.date_fin ? `, résolue le ${fmtDate(p.date_fin)}` : ', non clôturée'}` })),
    ...(e.maintenances || []).map((m) => ({ d: m.date_intervention, t: `${m.type_intervention || 'Intervention'}${m.description ? ` : ${m.description}` : ''}` }))].sort((a, b) => String(b.d).localeCompare(String(a.d)));
  const head = (ic, t, n = '') => `<div class="nx-block-head"><h2 class="nx-h2">${icon(ic)}${esc(t)}${n !== '' ? ` <span class="n">${n}</span>` : ''}</h2></div>`;

  el.innerHTML = `<button type="button" class="nx-back" id="back" style="border:0;background:none;cursor:pointer;font:inherit">${icon('left')}Retour</button>
    <div class="nx-head"><div class="grow"><div class="nx-kicker"><span>${e.glpi_id ? `GLPI ${esc(e.glpi_id)}` : 'Hors GLPI'}</span>${inv.controles.find((c) => c.actif) ? st(inv.controles.find((c) => c.actif).resultat) : ''}</div>
        <div class="nx-fhead" style="margin-top:6px"><span class="fic" aria-hidden="true">${typeIcon(meta, e.type_equipement, e.famille)}</span><div class="grow"><h1 class="nx-title" style="margin:0">${esc(nameOf(e))}</h1>
        <p class="muted" style="margin-top:4px">${esc([e.type_equipement, materiel(e.marque, e.modele), [zoneLisible(e.site), e.emplacement].filter(Boolean).join(' › ')].filter(Boolean).join(' · '))}</p></div></div></div>
      ${enCours ? `<div class="nx-head-act"><a class="btn primary" href="#/inventaire/fiche/${e.id}">${icon('scan')}Contrôler cet équipement</a></div>` : ''}</div>
    ${e.groupes_doublons?.length ? `<div class="nx-stack" style="margin-bottom:16px">${e.groupes_doublons.map((g) => { const [l, k] = NATURE[g.nature] || ['Identifiant partagé', 'k-warn']; return `<div class="nx-note ${k}">${icon('copy')}<div><b class="t">${esc(l)}</b> · ${esc(g.partages.map((p) => `${p.libelle} ${p.valeur}`).join(', '))} avec ${g.autres.map((o) => `<a class="lnk" href="#/machine/${o.id}">${esc(nameOf(o))}</a>`).join(', ')}
      ${ouverte ? ` · <a class="lnk" href="#/anomalies?campagne=${ouverte.id}&cle=${encodeURIComponent(g.cle)}">Examiner</a>` : ''}</div></div>`; }).join('')}</div>` : ''}
    <div class="nx-cols">
      <div class="nx-stack">${groupes.map(([t, ic, keys]) => `<section class="nx-block">${head(ic, t)}<table class="nx-table"><tbody>${keys.map((k) => `<tr><td class="muted" style="width:200px;padding-left:18px">${esc(label(k))}</td><td style="padding-right:18px">${val(k)}</td></tr>`).join('')}</tbody></table></section>`).join('')}
        ${vides.length ? `<p class="muted small">Non renseigné dans GLPI : ${esc(vides.join(', '))}.</p>` : ''}</div>
      <div class="nx-stack">
        <section class="nx-block">${head('scan', "Contrôles d'inventaire", inv.controles.length)}
          ${inv.controles.length ? `<table class="nx-table"><tbody>${inv.controles.map((c) => `<tr><td style="width:140px;padding-left:18px" class="top">${st(c.resultat)}</td><td style="padding-right:18px"><span class="name">${esc(c.campagne_nom || '')}</span><span class="sub">${esc(fmtDateTime(c.created_at))}${c.technicien ? ` · ${esc(c.technicien)}` : ''}${etatDe(c)}${c.actif ? '' : ' · remplacé ou annulé'}</span>${c.motif || c.observations ? `<span class="sub">${esc([c.motif, c.observations].filter(Boolean).join(' · '))}</span>` : ''}</td></tr>`).join('')}</tbody></table>` : `<div class="nx-empty">${icon('scan')}<b>Jamais contrôlé</b></div>`}</section>
        <section class="nx-block">${head('history', 'Historique de la fiche', e.historique.length)}
          ${e.historique.length ? `<table class="nx-table"><tbody>${e.historique.map((h) => `<tr><td class="muted small top" style="width:130px;padding-left:18px">${esc(fmtDateTime(h.created_at))}</td><td style="padding-right:18px">${(() => { const l = ACTIONS[h.action] || h.action; const r = h.resume || ''; return r.toLowerCase().startsWith(l.toLowerCase()) ? `<b>${esc(r)}</b>` : `<b>${esc(l)}</b> ${esc(r)}`; })()}${h.auteur ? `<span class="sub">${esc(h.auteur)}</span>` : ''}
            ${(h.details?.changements || h.details?.champs_repris || []).map((c) => `<span class="sub">${esc(c.libelle)} : ${esc(c.avant ?? 'vide')} → ${esc(c.apres ?? 'vide')}</span>`).join('')}</td></tr>`).join('')}</tbody></table>` : `<div class="nx-empty"><b>Aucun événement</b></div>`}</section>
        ${anciens.length ? `<details class="nx-block nx-hist"><summary>${icon('down')}Pannes et interventions enregistrées <span class="muted">(${anciens.length})</span></summary><table class="nx-table" style="border-top:1px solid var(--color-hair)"><tbody>${anciens.map((a) => `<tr><td class="muted small" style="width:130px;padding-left:18px">${esc(fmtDate(a.d))}</td><td style="padding-right:18px">${esc(a.t)}</td></tr>`).join('')}</tbody></table></details>` : ''}
      </div></div>`;
  el.querySelector('#back').addEventListener('click', () => (history.length > 1 ? history.back() : (location.hash = '/inventaire')));
}
