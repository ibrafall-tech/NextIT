'use strict';
/**
 * Vue analysée du parc : chaque fiche enrichie de ses champs calculés, de sa famille, de
 * sa situation, de ses anomalies et de ses groupes de doublons. Le résultat est mis en
 * cache et invalidé à chaque écriture (state.version).
 */
const { withComputed } = require('../domain/computed');
const { checkAnomalies } = require('../domain/validation');
const { detectGroups } = require('../domain/duplicates');
const { situationOf, groupeOf } = require('../domain/situation');
const { removeAccents } = require('../domain/normalize');
const { EQUIPMENT_FIELDS } = require('../domain/fields');
const { todayIso } = require('../domain/dates');

const SEARCH_KEYS = [...EQUIPMENT_FIELDS.map((f) => f.key).filter((k) => !['annee_production', 'garantie_mois', 'date_achat', 'nb_ports'].includes(k)), 'glpi_id'];

function createAnalysisService({ repos, reference, state }) {
  let cache = null;
  let duplicates = null;

  function enrich(eq, ctx, lastMaint, openPannes, today) {
    const full = withComputed(eq, { seuilJours: ctx.seuilJours, derniereMaintenance: lastMaint.get(eq.id) || null, today });
    const panne = openPannes.get(eq.id);
    full.famille = ctx.familleOf(eq.type_equipement);
    full.situation = situationOf(eq, { panneEnCours: Boolean(panne) });
    full.groupe = groupeOf(full.situation);
    full.panne_depuis = panne ? panne.date_debut : null;
    full.panne_id = panne ? panne.id : null;
    full.anomalies = checkAnomalies(full, { listIndex: ctx.listIndex, requiredFields: ctx.requiredFor(eq.type_equipement), today });
    full.nb_erreurs = full.anomalies.filter((a) => a.severite === 'erreur').length;
    full.nb_avertissements = full.anomalies.length - full.nb_erreurs;
    full.incomplet = full.anomalies.some((a) => a.code === 'champ_obligatoire');
    full.incoherent = full.anomalies.some((a) => a.nature === 'incoherent');
    return full;
  }

  function compute() {
    const today = todayIso();
    const ctx = reference.context();
    const lastMaint = repos.equipments.lastMaintenanceMap();
    const openPannes = repos.pannes.openMap();
    const rows = repos.equipments.all();
    const items = rows.map((eq) => enrich(eq, ctx, lastMaint, openPannes, today));
    const byId = new Map(items.map((e) => [e.id, e]));
    if (!duplicates || duplicates.identity !== state.identity) {
      duplicates = { identity: state.identity, groups: detectGroups(rows, repos.groupDecisions.map()) };
    }
    const { groups } = duplicates;
    const groupsById = new Map();
    for (const g of groups) {
      if (g.resolu) continue;
      for (const id of g.ids) {
        if (!groupsById.has(id)) groupsById.set(id, []);
        groupsById.get(id).push(g);
      }
    }
    // Texte de recherche préparé une fois : la recherche reste instantanée à chaque frappe.
    const haystacks = new Map();
    for (const e of items) {
      const gs = groupsById.get(e.id) || [];
      e.doublons = {
        exacts: gs.filter((g) => g.nature === 'exact').length,
        potentiels: gs.filter((g) => g.nature === 'potentiel').length,
        conflits: gs.filter((g) => g.nature === 'conflit').length,
      };
      haystacks.set(e.id, removeAccents(SEARCH_KEYS.map((k) => e[k] ?? '').join(' | ')).toLowerCase());
    }
    return { version: state.version, today, ctx, items, byId, groups, groupsById, haystacks };
  }

  return {
    get() {
      if (!cache || cache.version !== state.version || cache.today !== todayIso()) cache = compute();
      return cache;
    },
    /** Enrichit une fiche isolée (ex. une fiche écartée, hors cache). */
    enrichOne(eq) {
      return enrich(eq, reference.context(), repos.equipments.lastMaintenanceMap(), repos.pannes.openMap(), todayIso());
    },
  };
}

module.exports = { createAnalysisService };
