'use strict';
/**
 * Traitement des doublons : consultation des groupes de fiches partageant un identifiant
 * exact, décisions de l'utilisateur et fusion contrôlée de deux fiches. Rien n'est jamais
 * fusionné ni supprimé sans une action explicite de l'utilisateur.
 */
const { EQUIPMENT_FIELDS, fieldByKey } = require('../domain/fields');
const { badRequest, notFound, conflict } = require('../errors');
const { transaction } = require('../db/connection');

/** Décisions possibles sur un groupe ; chacune est tracée dans l'historique des fiches. */
const DECISIONS = {
  verification_manuelle: 'À vérifier',
  confirme: 'Confirmée',
  distincts: 'Faux positif',
  resolu: 'Résolue',
  reporte: 'Reportée',
};
const NATURES = { exact: 'Doublon exact', potentiel: 'Doublon potentiel', conflit: "Conflit d'identifiants" };
const DATA_KEYS = EQUIPMENT_FIELDS.map((f) => f.key);
/** Champs présentés côte à côte pour comparer les fiches d'un groupe. */
const COMPARE_KEYS = ['num_inventaire', 'num_serie', 'uuid', 'adresse_mac', 'type_equipement', 'marque', 'modele', 'nom_hote', 'utilisateur', 'site', 'service', 'statut', 'etat', 'systeme_exploitation', 'observations'];

function createDuplicateService({ db, repos, analysis, equipments, state }) {
  function decorate(g, byId) {
    return {
      ...g,
      nature_libelle: NATURES[g.nature],
      fiches: g.ids.map((id) => byId.get(id)).filter(Boolean).map((e) => ({ ...equipments.summary(e), glpi_id: e.glpi_id, site: e.site })),
    };
  }

  function list({ nature, statut = 'a_traiter', q } = {}) {
    const { groups, byId } = analysis.get();
    let rows = groups;
    if (nature) rows = rows.filter((g) => g.nature === nature);
    if (statut === 'a_traiter') rows = rows.filter((g) => !g.resolu && g.decision?.decision !== 'verification_manuelle');
    else if (statut === 'verification') rows = rows.filter((g) => g.decision?.decision === 'verification_manuelle' && !g.decision.perimee);
    else if (statut === 'resolus') rows = rows.filter((g) => g.resolu);
    let items = rows.map((g) => decorate(g, byId));
    if (q) {
      const needle = q.toLowerCase();
      items = items.filter((g) => JSON.stringify([g.partages, g.fiches]).toLowerCase().includes(needle));
    }
    const open = groups.filter((g) => !g.resolu);
    return {
      resume: {
        exacts: open.filter((g) => g.nature === 'exact').length,
        potentiels: open.filter((g) => g.nature === 'potentiel').length,
        conflits: open.filter((g) => g.nature === 'conflit').length,
        fiches_exacts: new Set(open.filter((g) => g.nature === 'exact').flatMap((g) => g.ids)).size,
        fiches_conflits: new Set(open.filter((g) => g.nature === 'conflit').flatMap((g) => g.ids)).size,
        verification: groups.filter((g) => g.decision?.decision === 'verification_manuelle' && !g.decision.perimee).length,
        resolus: groups.filter((g) => g.resolu).length,
      },
      items,
    };
  }

  function findGroup(cle) {
    const { groups, byId } = analysis.get();
    const g = groups.find((x) => x.cle === cle);
    if (!g) throw notFound('Groupe de doublons');
    return { g, byId };
  }

  /** Comparaison champ par champ des fiches d'un groupe. */
  function group(cle) {
    const { g, byId } = findGroup(cle);
    const fiches = g.ids.map((id) => byId.get(id)).filter(Boolean);
    const lignes = [...COMPARE_KEYS.map((k) => ({ champ: k, libelle: fieldByKey[k].label })), { champ: 'glpi_id', libelle: 'Identifiant GLPI' }].map((c) => {
      const valeurs = fiches.map((e) => e[c.champ] ?? null);
      const remplies = valeurs.filter((v) => v !== null && v !== '').map((v) => String(v).trim().toUpperCase());
      const etat = remplies.length === 0 ? 'vide' : new Set(remplies).size > 1 ? 'different' : remplies.length < valeurs.length ? 'complementaire' : 'identique';
      return { ...c, valeurs, etat };
    });
    return {
      ...decorate(g, byId),
      fiches: fiches.map((e) => ({ ...e })),
      comparaison: lignes,
      maintenances: Object.fromEntries(fiches.map((e) => [e.id, repos.maintenances.byEquipment(e.id).length])),
    };
  }

  function decide(cle, decision, { commentaire, auteur } = {}) {
    if (!DECISIONS[decision]) throw badRequest('Décision inconnue.');
    const { g, byId } = findGroup(cle);
    const saved = transaction(db, () => {
      const d = repos.groupDecisions.upsert({ cle, membres: g.ids.join(','), decision, commentaire: commentaire || null, auteur });
      for (const id of g.ids) {
        const autres = g.ids.filter((x) => x !== id).map((x) => byId.get(x)?.num_inventaire || `#${x}`).join(', ');
        repos.history.add({
          equipement_id: id, action: 'doublon',
          resume: `${g.partages.map((p) => `${p.libelle} ${p.valeur}`).join(', ')} partagé avec ${autres} : ${DECISIONS[decision]}${commentaire ? ` — ${commentaire}` : ''}`,
          details: { groupe: cle, membres: g.ids, decision, commentaire: commentaire || null }, auteur,
        });
      }
      return d;
    });
    state.bump();
    return saved;
  }

  function cancelDecision(cle, auteur) {
    const d = repos.groupDecisions.get(cle);
    if (!d) throw notFound('Décision');
    transaction(db, () => {
      repos.groupDecisions.delete(cle);
      for (const id of d.membres.split(',').map(Number)) {
        repos.history.add({ equipement_id: id, action: 'doublon', resume: `Décision annulée sur le groupe ${cle}`, auteur });
      }
    });
    state.bump();
  }

  /**
   * Conserve la fiche `keepId` et traite la fiche `otherId` :
   *  - choix : { champ: 'conserver' | 'autre' } valeur retenue pour chaque champ
   *    (par défaut : valeur de la fiche conservée, complétée par l'autre si vide)
   *  - traitement : 'archiver' (fiche écartée, consultable et restaurable) ou 'supprimer'
   * Les interventions et pannes de la fiche traitée sont rattachées à la fiche conservée.
   */
  function merge({ keepId, otherId, choix = {}, traitement = 'archiver', commentaire, auteur }) {
    keepId = Number(keepId); otherId = Number(otherId);
    if (keepId === otherId) throw badRequest('Choisissez deux fiches différentes.');
    if (!['archiver', 'supprimer'].includes(traitement)) throw badRequest('Traitement inconnu.');
    const keep = repos.equipments.get(keepId);
    const other = repos.equipments.get(otherId);
    if (!keep || !other) throw notFound('Fiche');
    if (keep.archive || other.archive) throw conflict('Une des fiches a déjà été écartée.');

    const values = {};
    const retenus = [];
    for (const key of DATA_KEYS) {
      const c = choix[key];
      if (c !== undefined && c !== 'conserver' && c !== 'autre') throw badRequest(`Choix invalide pour ${fieldByKey[key].label}.`);
      const useOther = c === 'autre' || (c === undefined && (keep[key] === null || keep[key] === '') && other[key] !== null);
      if (useOther && (other[key] ?? null) !== (keep[key] ?? null)) {
        values[key] = other[key];
        retenus.push({ champ: key, libelle: fieldByKey[key].label, avant: keep[key], apres: other[key] });
      }
    }
    const label = (e) => e.num_inventaire || `#${e.id}`;
    // Le lien avec GLPI suit la fiche gardée, pour que l'import suivant la retrouve.
    const glpiLink = !keep.glpi_id && other.glpi_id ? { glpi_id: other.glpi_id, glpi_type: other.glpi_type, glpi_sync_at: other.glpi_sync_at } : {};

    transaction(db, () => {
      if (retenus.length && (keep.statut_verification === 'valide' || keep.statut_verification === 'pret_export')) values.statut_verification = 'en_cours';
      repos.equipments.update(keepId, { ...values, ...glpiLink });
      const nbMaint = repos.maintenances.reassign(otherId, keepId);
      repos.pannes.reassign(otherId, keepId);
      repos.history.add({
        equipement_id: keepId, action: 'fusion',
        resume: `Fiche conservée lors du traitement du doublon ${label(other)} (${retenus.length} champ(s) repris, ${nbMaint} intervention(s) rattachée(s))${commentaire ? ` — ${commentaire}` : ''}`,
        details: { fiche_traitee: otherId, champs_repris: retenus, traitement, maintenances_rattachees: nbMaint }, auteur,
      });
      if (traitement === 'archiver') {
        repos.equipments.update(otherId, { archive: 1, doublon_de: keepId, ...(glpiLink.glpi_id ? { glpi_id: null, glpi_type: null } : {}) });
        repos.history.add({
          equipement_id: otherId, action: 'fusion',
          resume: `Fiche écartée : doublon de ${label(keep)}${commentaire ? ` — ${commentaire}` : ''}`,
          details: { conservee: keepId }, auteur,
        });
      } else {
        repos.decisions.deleteFor(otherId);
        repos.equipments.delete(otherId);
        repos.history.add({
          equipement_id: otherId, action: 'suppression',
          resume: `Fiche supprimée : doublon de ${label(keep)}`, details: { fiche: other, conservee: keepId }, auteur,
        });
      }
    });
    state.bump();
    return { conservee: keepId, traitee: otherId, traitement, champs_repris: retenus.length };
  }

  return { list, group, decide, cancelDecision, merge, DECISIONS, NATURES };
}

module.exports = { DECISIONS, NATURES, createDuplicateService };
