'use strict';
/**
 * Gestion des fiches équipement : recherche, consultation, création,
 * modification, suppression et changement de statut de vérification.
 */
const { EQUIPMENT_FIELDS, VERIFICATION_STATUSES, fieldByKey } = require('../domain/fields');
const { sanitizeEquipment, ValidationError } = require('../domain/validation');
const { textKey, removeAccents, termMatches, immoKey } = require('../domain/normalize');
const { buildKeys, KIND_LABEL } = require('../domain/duplicates');
const { badRequest, notFound, conflict } = require('../errors');
const { transaction } = require('../db/connection');

const STATUS_KEYS = new Set(VERIFICATION_STATUSES.map((s) => s.key));
const STATUS_LABEL = Object.fromEntries(VERIFICATION_STATUSES.map((s) => [s.key, s.label]));
const DATA_KEYS = EQUIPMENT_FIELDS.map((f) => f.key);
/** Champs que la vie courante d'une machine fait évoluer sans remettre sa fiche en cause. */
const OPERATIONAL_KEYS = new Set(['statut', 'etat']);

const SORTABLE = new Set([...DATA_KEYS, 'id', 'statut_verification', 'fin_garantie', 'statut_garantie', 'age_annees',
  'derniere_maintenance', 'nb_erreurs', 'updated_at', 'created_at', 'situation', 'panne_depuis', 'famille']);

/** Passage direct d'une machine à une situation (hors panne, qui se déclare). */
const SITUATION_CHANGES = {
  production: { statut: 'En service', label: 'En production' },
  stock: { statut: 'En stock', label: 'En stock' },
  reparation: { statut: 'En réparation', label: 'En réparation' },
  reforme: { statut: 'Réformé', label: 'Réformé' },
};

/** Ce qu'il faut pour afficher une ligne de liste : le reste est chargé à l'ouverture de la fiche. */
const SLIM_KEYS = ['id', 'num_inventaire', 'num_immobilisation', 'type_equipement', 'famille', 'marque', 'modele', 'num_serie', 'nom_hote', 'adresse_ip', 'systeme_exploitation',
  'utilisateur', 'service', 'site', 'etat', 'statut', 'statut_verification', 'fin_garantie', 'statut_garantie', 'age_annees', 'situation', 'groupe',
  'panne_depuis', 'panne_id', 'nb_erreurs', 'nb_avertissements', 'incomplet', 'doublons', 'glpi_id', 'derniere_maintenance', 'updated_at', 'created_at'];

function slim(e) {
  const out = {};
  for (const k of SLIM_KEYS) out[k] = e[k];
  return out;
}

function compareValues(a, b) {
  if (a === b) return 0;
  if (a === null || a === undefined || a === '') return 1;
  if (b === null || b === undefined || b === '') return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), 'fr', { numeric: true, sensitivity: 'base' });
}

const fold = (s) => removeAccents(String(s)).toLowerCase();

function createEquipmentService({ db, repos, reference, analysis, state, pannes }) {
  /**
   * Règles de passage d'un statut de vérification à un autre.
   * @returns {string[]} motifs de refus (vide si autorisé)
   */
  function blockingReasons(eq, target) {
    const reasons = [];
    if (target === 'valide' || target === 'pret_export') {
      if (eq.nb_erreurs > 0) reasons.push(`${eq.nb_erreurs} anomalie(s) bloquante(s) à corriger (champs obligatoires, valeurs incohérentes).`);
      if (eq.doublons?.exacts > 0) reasons.push('Doublon exact non traité : traitez-le dans Qualité, onglet Doublons.');
      if (eq.doublons?.conflits > 0) reasons.push("Conflit d'identifiants non résolu : corrigez l'identifiant ou marquez les équipements comme distincts.");
    }
    return reasons;
  }

  function list(query = {}, { all = false } = {}) {
    const { items, haystacks } = analysis.get();
    let rows = items;
    const q = query.q ? fold(query.q).trim() : '';
    if (q) {
      const terms = q.split(/\s+/);
      rows = rows.filter((e) => {
        const hay = haystacks.get(e.id);
        return terms.every((t) => termMatches(hay, t));
      });
    }
    // Filtres exacts sur les champs de liste et sur les champs calculés
    for (const key of ['type_equipement', 'famille', 'service', 'site', 'statut', 'etat', 'statut_verification', 'statut_garantie', 'source']) {
      if (query[key] === undefined || query[key] === '') continue;
      const wanted = String(query[key]);
      rows = rows.filter((e) => (wanted === '__vide__' ? !e[key] : e[key] === wanted));
    }
    if (query.glpi === 'liees') rows = rows.filter((e) => e.glpi_id);
    else if (query.glpi === 'non_liees') rows = rows.filter((e) => !e.glpi_id);
    if (query.import_id) rows = rows.filter((e) => String(e.import_id) === String(query.import_id));
    if (query.anomalies === 'erreurs') rows = rows.filter((e) => e.nb_erreurs > 0);
    else if (query.anomalies === 'avec') rows = rows.filter((e) => e.anomalies.length > 0);
    else if (query.anomalies === 'sans') rows = rows.filter((e) => e.anomalies.length === 0);
    else if (query.anomalies === 'incomplet') rows = rows.filter((e) => e.incomplet);
    else if (query.anomalies === 'incoherent') rows = rows.filter((e) => e.incoherent);
    if (query.sans_inventaire) rows = rows.filter((e) => !e.num_inventaire);
    if (query.anomalie_code) {
      rows = rows.filter((e) => e.anomalies.some((a) => a.code === query.anomalie_code && (!query.anomalie_champ || a.field === query.anomalie_champ)));
    }
    if (query.doublons === 'avec') rows = rows.filter((e) => e.doublons.exacts + e.doublons.conflits > 0);
    else if (query.doublons === 'exacts') rows = rows.filter((e) => e.doublons.exacts > 0);
    else if (query.doublons === 'conflits') rows = rows.filter((e) => e.doublons.conflits > 0);
    // Filtres champ par champ (recherche multicritère avancée) : f_<champ>=texte
    for (const [k, v] of Object.entries(query)) {
      if (!k.startsWith('f_') || !v) continue;
      const key = k.slice(2);
      if (!fieldByKey[key]) continue;
      const needle = fold(v);
      rows = rows.filter((e) => e[key] !== null && e[key] !== undefined && fold(e[key]).includes(needle));
    }

    // Compteurs des onglets En production / À l'arrêt / Hors production pour les filtres en cours
    const compteurs = { tous: rows.length, en_production: 0, en_panne: 0, hors_production: 0, inconnu: 0 };
    for (const e of rows) compteurs[e.groupe]++;
    if (query.groupe) rows = rows.filter((e) => e.groupe === query.groupe);
    if (query.situation) rows = rows.filter((e) => e.situation === query.situation);

    const sort = SORTABLE.has(query.sort) ? query.sort : 'id';
    const dir = query.dir === 'desc' ? -1 : 1;
    rows = [...rows].sort((a, b) => dir * compareValues(a[sort], b[sort]) || a.id - b.id);

    if (all) return { total: rows.length, items: rows };
    const pageSize = Math.min(Math.max(Number(query.pageSize) || 50, 1), 1000);
    const total = rows.length;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(Number(query.page) || 1, 1), pages);
    return { total, page, pages, pageSize, compteurs, items: rows.slice((page - 1) * pageSize, page * pageSize) };
  }

  function get(id) {
    const a = analysis.get();
    let eq = a.byId.get(Number(id));
    if (!eq) {
      const raw = repos.equipments.get(Number(id));
      if (!raw) throw notFound('Équipement');
      eq = { ...analysis.enrichOne(raw), doublons: { exacts: 0, conflits: 0 } };
    }
    const groupes = (a.groupsById.get(eq.id) || []).map((g) => ({
      cle: g.cle, nature: g.nature, partages: g.partages, contradictions: g.contradictions,
      autres: g.ids.filter((id) => id !== eq.id).map((id) => (a.byId.get(id) ? summary(a.byId.get(id)) : { id })),
    }));
    return {
      ...eq,
      groupes_doublons: groupes,
      blocages: { valide: blockingReasons(eq, 'valide'), pret_export: blockingReasons(eq, 'pret_export') },
      maintenances: repos.maintenances.byEquipment(eq.id),
      pannes: pannes.byEquipment(eq.id),
      historique: repos.history.list({ equipement_id: eq.id, limit: 200 }).items,
      doublon_de_fiche: eq.doublon_de ? summary(repos.equipments.get(eq.doublon_de) || { id: eq.doublon_de }) : null,
    };
  }

  function summary(e) {
    return {
      id: e.id, num_inventaire: e.num_inventaire, type_equipement: e.type_equipement, marque: e.marque, modele: e.modele,
      num_serie: e.num_serie, nom_hote: e.nom_hote, utilisateur: e.utilisateur, statut_verification: e.statut_verification, situation: e.situation,
    };
  }

  /**
   * Fiches qui portent déjà exactement l'un des identifiants saisis (N° de série,
   * N° d'inventaire, UUID, adresse MAC). Sert à prévenir avant d'enregistrer.
   */
  function checkIdentifiers(input = {}) {
    const k = buildKeys({ id: -1, ...input, glpi_id: null });
    const exclude = Number(input.exclure) || null;
    const immo = immoKey(input.num_immobilisation);
    const out = [];
    for (const e of analysis.get().items) {
      if (e.id === exclude) continue;
      const ke = buildKeys(e);
      const partages = ['serie', 'inventaire', 'uuid', 'mac'].filter((kind) => k[kind] && k[kind] === ke[kind]).map((p) => ({ type: p, libelle: KIND_LABEL[p] }));
      // Code immo : même code, zéros de tête ignorés (« 0001234 » = « 1234 »).
      if (immo && immoKey(e.num_immobilisation) === immo) partages.push({ type: 'immo', libelle: 'Code immo' });
      if (partages.length) out.push({ ...summary(e), glpi_id: e.glpi_id, site: e.site, partages });
      if (out.length >= 10) break;
    }
    return out;
  }

  /** Prochain N° d'inventaire libre selon le format réglé (INF-{0000} donne INF-0001, INF-0002…). */
  function nextInventoryNumber() {
    const format = reference.context().settings.format_inventaire || 'INF-{0000}';
    const m = format.match(/^(.*?)\{(0+)\}(.*)$/);
    if (!m) throw badRequest("Format de N° d'inventaire invalide : réglez-le dans Réglages.");
    const [, prefix, zeros, suffix] = m;
    const escapeRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^${escapeRe(prefix)}(\\d+)${escapeRe(suffix)}$`, 'i');
    let max = 0;
    for (const e of repos.equipments.all({ includeArchived: true })) {
      const hit = e.num_inventaire && String(e.num_inventaire).trim().match(re);
      if (hit) max = Math.max(max, Number(hit[1]));
    }
    return { valeur: `${prefix}${String(max + 1).padStart(zeros.length, '0')}${suffix}`, format };
  }

  /**
   * Nombre d'équipements par famille et par type, avec leur situation, pour les filtres
   * de site, de service ou de recherche en cours.
   */
  function categoriesSummary(query = {}) {
    const ctx = reference.context();
    const { items: rows } = list({ ...query, famille: undefined, type_equipement: undefined, groupe: undefined, situation: undefined }, { all: true });
    const blank = () => ({ total: 0, production: 0, panne: 0, reparation: 0, stock: 0, reforme: 0, inconnu: 0 });
    const fam = new Map(ctx.familles.map((f) => [f.cle, { cle: f.cle, libelle: f.libelle, icone: f.icone, actif: f.actif, ...blank(), types: new Map() }]));
    const order = new Map((ctx.lists.type_equipement || []).map((t, i) => [t, i]));
    const autres = () => {
      if (!fam.has('autres')) fam.set('autres', { cle: 'autres', libelle: 'Autres équipements', icone: 'box', actif: true, ...blank(), types: new Map() });
      return fam.get('autres');
    };
    const sansType = { ...blank() };
    for (const e of rows) {
      if (!e.type_equipement) { sansType.total++; sansType[e.situation]++; continue; }
      const f = fam.get(e.famille) || autres();
      f.total++; f[e.situation]++;
      if (!f.types.has(e.type_equipement)) f.types.set(e.type_equipement, { type: e.type_equipement, ...blank() });
      const t = f.types.get(e.type_equipement);
      t.total++; t[e.situation]++;
    }
    // Les types actifs sans fiche restent visibles : on peut y ajouter un équipement.
    for (const t of ctx.types) {
      if (!t.actif) continue;
      const f = fam.get(t.famille);
      if (f && !f.types.has(t.type)) f.types.set(t.type, { type: t.type, ...blank() });
    }
    return {
      total: rows.length,
      familles: [...fam.values()].filter((f) => f.actif || f.total > 0).map((f) => ({
        ...f, types: [...f.types.values()].sort((a, b) => (order.get(a.type) ?? 999) - (order.get(b.type) ?? 999)),
      })),
      sans_type: sansType,
    };
  }

  function validateInput(input, partial) {
    const ctx = reference.context();
    const { data, errors } = sanitizeEquipment(input, { listIndex: ctx.listIndex, partial });
    if (errors.length) throw new ValidationError(errors);
    return data;
  }

  /** Création d'une fiche. `source` : manuel (défaut) ou inventaire (équipement découvert sur le terrain). */
  function create(input, auteur, { source = 'manuel', resume = 'Création manuelle de la fiche' } = {}) {
    const data = validateInput(input || {}, false);
    const status = input?.statut_verification && STATUS_KEYS.has(input.statut_verification) ? input.statut_verification : 'a_verifier';
    if (status !== 'a_verifier' && status !== 'en_cours') throw badRequest('Une nouvelle fiche doit être créée au statut « À vérifier » ou « En cours de vérification ».');
    const eq = transaction(db, () => {
      const created = repos.equipments.insert({ ...data, statut_verification: status, source });
      repos.history.add({ equipement_id: created.id, action: 'creation', resume, auteur });
      return created;
    });
    state.bump();
    return get(eq.id);
  }

  function diff(before, after) {
    const changes = [];
    for (const key of Object.keys(after)) {
      if (!DATA_KEYS.includes(key)) continue;
      const a = before[key] ?? null;
      const b = after[key] ?? null;
      if (a !== b) changes.push({ champ: key, libelle: fieldByKey[key].label, avant: a, apres: b });
    }
    return changes;
  }

  function update(id, input, auteur) {
    const before = repos.equipments.get(Number(id));
    if (!before) throw notFound('Équipement');
    if (before.archive) throw conflict('Cette fiche a été écartée comme doublon : restaurez-la avant de la modifier.');
    if (input.updated_at && input.updated_at !== before.updated_at) {
      throw conflict('La fiche a été modifiée entre-temps par une autre action. Rechargez-la avant d\'enregistrer.');
    }
    const data = validateInput(input, true);
    const changes = diff(before, data);
    if (changes.length === 0) return get(before.id);
    transaction(db, () => {
      const values = { ...data };
      // Une fiche validée qui est modifiée doit être revérifiée.
      const identityChanged = changes.some((c) => !OPERATIONAL_KEYS.has(c.champ));
      if (identityChanged && (before.statut_verification === 'valide' || before.statut_verification === 'pret_export')) {
        values.statut_verification = 'en_cours';
      }
      repos.equipments.update(before.id, values);
      repos.history.add({
        equipement_id: before.id, action: 'modification',
        resume: `${changes.length} champ(s) modifié(s) : ${changes.map((c) => c.libelle).join(', ')}`,
        details: { changements: changes }, auteur,
      });
      if (values.statut_verification && values.statut_verification !== before.statut_verification) {
        repos.history.add({
          equipement_id: before.id, action: 'statut',
          resume: `Statut : ${STATUS_LABEL[before.statut_verification]} → ${STATUS_LABEL[values.statut_verification]} (fiche modifiée après validation)`,
          details: { avant: before.statut_verification, apres: values.statut_verification }, auteur,
        });
      }
    });
    state.bump();
    return get(before.id);
  }

  function remove(id, auteur) {
    const eq = repos.equipments.get(Number(id));
    if (!eq) throw notFound('Équipement');
    const nbMaint = repos.maintenances.byEquipment(eq.id).length;
    transaction(db, () => {
      repos.decisions.deleteFor(eq.id);
      repos.equipments.delete(eq.id);
      repos.history.add({
        equipement_id: eq.id, action: 'suppression',
        resume: `Suppression de la fiche ${eq.num_inventaire || `#${eq.id}`}${nbMaint ? ` et de ${nbMaint} intervention(s)` : ''}`,
        details: { fiche: eq }, auteur,
      });
    });
    state.bump();
    return { supprime: true, maintenances_supprimees: nbMaint };
  }

  /** Changement de statut de vérification (une ou plusieurs fiches). */
  function setStatus(ids, statut, { auteur, commentaire } = {}) {
    if (!STATUS_KEYS.has(statut)) throw badRequest('Statut de vérification inconnu.');
    if (!Array.isArray(ids) || ids.length === 0) throw badRequest('Aucune fiche sélectionnée.');
    const a = analysis.get();
    const done = [];
    const refused = [];
    transaction(db, () => {
      for (const rawId of ids) {
        const id = Number(rawId);
        const eq = a.byId.get(id);
        if (!eq) { refused.push({ id, motifs: ['Fiche introuvable ou écartée.'] }); continue; }
        if (eq.statut_verification === statut) { done.push(id); continue; }
        const motifs = blockingReasons(eq, statut);
        if (motifs.length) { refused.push({ id, num_inventaire: eq.num_inventaire, motifs }); continue; }
        repos.equipments.update(id, { statut_verification: statut });
        repos.history.add({
          equipement_id: id, action: 'statut',
          resume: `Statut : ${STATUS_LABEL[eq.statut_verification]} → ${STATUS_LABEL[statut]}${commentaire ? ` — ${commentaire}` : ''}`,
          details: { avant: eq.statut_verification, apres: statut, commentaire: commentaire || null }, auteur,
        });
        done.push(id);
      }
    });
    state.bumpOps();
    return { modifies: done.length, refuses: refused };
  }

  /** Met une ou plusieurs machines en production, en stock, en réparation ou au rebut. */
  function setSituation(ids, situation, { auteur, commentaire } = {}) {
    const change = SITUATION_CHANGES[situation];
    if (!change) throw badRequest('Situation inconnue. Une panne se déclare depuis la fiche de la machine ou l\'écran Pannes.');
    if (!Array.isArray(ids) || ids.length === 0) throw badRequest('Aucune machine sélectionnée.');
    const a = analysis.get();
    const done = [];
    const refused = [];
    transaction(db, () => {
      for (const rawId of ids) {
        const id = Number(rawId);
        const eq = a.byId.get(id);
        if (!eq) { refused.push({ id, motifs: ['Fiche introuvable ou écartée.'] }); continue; }
        if (eq.situation === situation) { done.push(id); continue; }
        if (eq.panne_id && situation !== 'reparation') {
          refused.push({ id, num_inventaire: eq.num_inventaire, motifs: ['Une panne est en cours : clôturez-la pour changer la situation.'] });
          continue;
        }
        const values = { statut: change.statut };
        if (eq.etat === 'Défectueux' && (situation === 'production' || situation === 'stock')) values.etat = 'Bon';
        repos.equipments.update(id, values);
        repos.history.add({
          equipement_id: id, action: 'situation',
          resume: `Situation : ${change.label}${commentaire ? `. ${commentaire}` : ''}`,
          details: { avant: { statut: eq.statut, etat: eq.etat }, apres: values }, auteur,
        });
        done.push(id);
      }
    });
    state.bumpOps();
    return { modifies: done.length, refuses: refused };
  }

  /** Restaure une fiche écartée comme doublon. */
  function restore(id, auteur) {
    const eq = repos.equipments.get(Number(id));
    if (!eq) throw notFound('Équipement');
    if (!eq.archive) throw badRequest("Cette fiche n'est pas écartée.");
    transaction(db, () => {
      repos.equipments.update(eq.id, { archive: 0, doublon_de: null, statut_verification: 'a_verifier' });
      repos.decisions.deleteFor(eq.id);
      repos.history.add({ equipement_id: eq.id, action: 'restauration', resume: 'Fiche restaurée (n\'est plus écartée comme doublon)', auteur });
    });
    state.bump();
    return get(eq.id);
  }

  function archived() {
    return repos.equipments.all({ includeArchived: true }).filter((e) => e.archive).map((e) => ({ ...summary(e), doublon_de: e.doublon_de, updated_at: e.updated_at }));
  }

  /** Valeurs distinctes présentes en base pour un champ (aide à la saisie). */
  function distinctValues(field) {
    if (!fieldByKey[field] || fieldByKey[field].type !== 'text') throw badRequest('Champ inconnu.');
    const seen = new Map();
    for (const e of analysis.get().items) {
      if (e[field]) seen.set(textKey(e[field]), e[field]);
    }
    return [...seen.values()].sort((x, y) => x.localeCompare(y, 'fr'));
  }

  return { list, get, create, update, remove, setStatus, setSituation, restore, archived, distinctValues, blockingReasons, summary, slim, checkIdentifiers, nextInventoryNumber, categoriesSummary };
}

module.exports = { createEquipmentService };
