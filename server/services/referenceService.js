'use strict';
/**
 * Listes de référence, familles et types d'équipement, paramètres : lecture du contexte
 * métier et modifications (avec contrôles).
 */
const { LIST_CATEGORIES, EQUIPMENT_FIELDS, MAINTENANCE_FIELDS, GLPI_ITEMTYPES, DEFAULT_SETTINGS } = require('../domain/fields');
const { TECH_FIELDS, guessFamily, defaultFieldsFor } = require('../domain/categories');
const { buildListIndex } = require('../domain/validation');
const { cleanText, textKey } = require('../domain/normalize');
const { badRequest, notFound, conflict } = require('../errors');
const { transaction } = require('../db/connection');

const FIELD_KEYS = new Set(EQUIPMENT_FIELDS.map((f) => f.key));
const ICONES = ['laptop', 'printer', 'network', 'server', 'box', 'parc', 'cpu', 'tag'];

function createReferenceService({ db, repos, state }) {
  const categories = Object.fromEntries(LIST_CATEGORIES.map((c) => [c.key, c]));
  let cached = null;

  /**
   * Contexte utilisé par la validation et les calculs, mis en cache jusqu'à la prochaine
   * écriture. `fresh` relit la base (au milieu d'une transaction qui vient de la modifier).
   */
  function context({ fresh = false } = {}) {
    if (!fresh && cached && cached.version === state.version) return cached.ctx;
    // Chaque liste existe, même vide (une base neuve n'a encore aucun site avant le premier import).
    const lists = { ...Object.fromEntries(LIST_CATEGORIES.map((c) => [c.key, []])), ...repos.lists.byCategory() };
    const settings = { ...DEFAULT_SETTINGS, ...repos.settings.all() };
    const familles = repos.familles.all();
    const types = repos.types.all();
    const typeIndex = new Map(types.map((t) => [t.type, t]));
    const familleIndex = new Map(familles.map((f) => [f.cle, f]));
    const ctx = {
      lists,
      listIndex: buildListIndex(lists),
      settings,
      requiredFields: settings.champs_obligatoires,
      seuilJours: Number(settings.seuil_garantie_jours),
      familles,
      types,
      typeIndex,
      familleIndex,
      /** Famille d'un type (« autres » pour un type inconnu ou vide). */
      familleOf: (type) => (type && typeIndex.get(type)?.famille) || (type ? guessFamily(type) : null),
      /** Champs obligatoires d'un type : ceux du type s'il en a, sinon le réglage général. */
      requiredFor: (type) => (type && typeIndex.get(type)?.obligatoires) || settings.champs_obligatoires,
    };
    cached = { version: state.version, ctx };
    return ctx;
  }

  function getLists() {
    const rows = repos.lists.all();
    return LIST_CATEGORIES.map((c) => ({
      key: c.key,
      label: c.label,
      fixe: c.fixe,
      valeurs: rows.filter((r) => r.categorie === c.key).map((r) => ({ id: r.id, valeur: r.valeur, position: r.position })),
    }));
  }

  /** Colonnes de la table equipements / maintenances concernées par une catégorie de liste. */
  function usagesOf(categorie) {
    const eq = EQUIPMENT_FIELDS.filter((f) => f.liste === categorie).map((f) => ({ table: 'equipements', col: f.key }));
    const mt = MAINTENANCE_FIELDS.filter((f) => f.liste === categorie).map((f) => ({ table: 'maintenances', col: f.key === 'statut' ? 'statut' : f.key }));
    return [...eq, ...mt];
  }

  function countUsage(categorie, valeur) {
    return usagesOf(categorie).reduce((n, u) => n + db.prepare(`SELECT COUNT(*) AS n FROM ${u.table} WHERE ${u.col} = ?`).get(valeur).n, 0);
  }

  function ensureTypeConfig(type, famille = null) {
    if (repos.types.get(type)) return;
    const f = famille && repos.familles.get(famille) ? famille : guessFamily(type);
    repos.types.upsert({ type, famille: f, champs: defaultFieldsFor(type, f) });
  }

  function addListValue(categorie, valeurRaw, { famille = null } = {}) {
    const cat = categories[categorie];
    if (!cat) throw badRequest('Catégorie de liste inconnue.');
    if (cat.fixe) throw badRequest(`La liste « ${cat.label} » est fixe : elle ne peut pas être modifiée.`);
    const valeur = cleanText(valeurRaw);
    if (!valeur) throw badRequest('La valeur ne peut pas être vide.');
    if (valeur.length > 80) throw badRequest('80 caractères maximum.');
    if (repos.lists.find(categorie, valeur)) throw conflict(`« ${valeur} » existe déjà dans cette liste.`);
    const row = transaction(db, () => {
      const r = repos.lists.insert(categorie, valeur);
      if (categorie === 'type_equipement') ensureTypeConfig(valeur, famille);
      return r;
    });
    state.bump();
    return row;
  }

  /**
   * Renomme une valeur. Si la nouvelle valeur existe déjà et que `fusion` est demandée, les
   * fiches passent sur la valeur existante et l'ancienne disparaît (deux orthographes d'une
   * même chose : « TABLETTE » et « Tablette »).
   */
  function renameListValue(id, valeurRaw, { fusion = false } = {}) {
    const row = repos.lists.get(id);
    if (!row) throw notFound('Valeur de liste');
    const cat = categories[row.categorie];
    if (cat.fixe) throw badRequest(`La liste « ${cat.label} » est fixe : elle ne peut pas être modifiée.`);
    const valeur = cleanText(valeurRaw);
    if (!valeur) throw badRequest('La valeur ne peut pas être vide.');
    const existing = valeur !== row.valeur ? repos.lists.find(row.categorie, valeur) : null;
    if (existing && !fusion) throw conflict(`« ${valeur} » existe déjà dans cette liste. Choisissez de fusionner les deux valeurs.`);
    let updated = 0;
    transaction(db, () => {
      for (const u of usagesOf(row.categorie)) {
        updated += Number(db.prepare(`UPDATE ${u.table} SET ${u.col} = ? WHERE ${u.col} = ?`).run(valeur, row.valeur).changes);
      }
      if (existing) {
        repos.lists.delete(row.id);
        if (row.categorie === 'type_equipement') repos.types.delete(row.valeur);
      } else {
        repos.lists.rename(id, valeur);
        if (row.categorie === 'type_equipement') repos.types.rename(row.valeur, valeur);
      }
      if (row.categorie === 'type_equipement') {
        const s = context({ fresh: true }).settings;
        const mapping = { ...s.glpi_correspondance };
        if (mapping[row.valeur]) { if (!mapping[valeur]) mapping[valeur] = mapping[row.valeur]; delete mapping[row.valeur]; }
        repos.settings.set('glpi_correspondance', mapping);
        // Les correspondances d'import GLPI qui menaient à l'ancien type mènent au nouveau.
        const glpiTypes = Object.fromEntries(Object.entries(s.glpi_types || {}).map(([k, v]) => [k, v === row.valeur ? valeur : v]));
        repos.settings.set('glpi_types', glpiTypes);
      }
    });
    state.bump();
    return { ...(existing ? existing : repos.lists.get(id)), fiches_mises_a_jour: updated, fusion: Boolean(existing) };
  }

  function deleteListValue(id) {
    const row = repos.lists.get(id);
    if (!row) throw notFound('Valeur de liste');
    const cat = categories[row.categorie];
    if (cat.fixe) throw badRequest(`La liste « ${cat.label} » est fixe : elle ne peut pas être modifiée.`);
    const n = countUsage(row.categorie, row.valeur);
    if (n > 0) throw conflict(`« ${row.valeur} » est utilisée par ${n} fiche(s) : modifiez-les, renommez ou fusionnez la valeur avant de la supprimer.`);
    transaction(db, () => {
      repos.lists.delete(id);
      if (row.categorie === 'type_equipement') repos.types.delete(row.valeur);
    });
    state.bump();
  }

  function reorderList(categorie, ids) {
    if (!categories[categorie]) throw badRequest('Catégorie de liste inconnue.');
    transaction(db, () => ids.forEach((id, i) => repos.lists.move(id, i)));
    state.bump();
  }

  // --- Familles et types ---------------------------------------------------

  /** Familles avec leurs types, dans l'ordre de la liste des types. */
  function getCategories() {
    const ctx = context();
    const listRows = repos.lists.all().filter((r) => r.categorie === 'type_equipement');
    const usage = new Map(db.prepare('SELECT type_equipement AS t, COUNT(*) AS n FROM equipements WHERE archive = 0 GROUP BY 1').all().map((r) => [r.t, r.n]));
    const types = listRows.map((r) => {
      const c = ctx.typeIndex.get(r.valeur) || { famille: guessFamily(r.valeur), champs: defaultFieldsFor(r.valeur, guessFamily(r.valeur)), obligatoires: null, actif: true };
      return { id: r.id, type: r.valeur, famille: c.famille, champs: c.champs, obligatoires: c.obligatoires, actif: c.actif, fiches: usage.get(r.valeur) || 0 };
    });
    return {
      familles: ctx.familles.map((f) => ({ ...f, types: types.filter((t) => t.famille === f.cle) })),
      champs_techniques: TECH_FIELDS,
      icones: ICONES,
    };
  }

  function slug(libelle) {
    const base = (textKey(libelle) || 'famille').replace(/\s+/g, '_').slice(0, 30);
    let cle = base;
    for (let i = 2; repos.familles.get(cle); i++) cle = `${base}_${i}`;
    return cle;
  }

  function addFamily({ libelle, icone } = {}) {
    const l = cleanText(libelle);
    if (!l) throw badRequest('Donnez un nom à la famille.');
    if (l.length > 60) throw badRequest('60 caractères maximum.');
    if (repos.familles.all().some((f) => textKey(f.libelle) === textKey(l))) throw conflict(`La famille « ${l} » existe déjà.`);
    const f = repos.familles.insert(slug(l), l, ICONES.includes(icone) ? icone : 'box');
    state.bump();
    return f;
  }

  function updateFamily(cle, input = {}) {
    const f = repos.familles.get(cle);
    if (!f) throw notFound('Famille');
    const libelle = input.libelle !== undefined ? cleanText(input.libelle) : f.libelle;
    if (!libelle) throw badRequest('Le nom de la famille ne peut pas être vide.');
    if (repos.familles.all().some((x) => x.cle !== cle && textKey(x.libelle) === textKey(libelle))) throw conflict(`La famille « ${libelle} » existe déjà.`);
    const icone = input.icone !== undefined && ICONES.includes(input.icone) ? input.icone : f.icone;
    const actif = input.actif !== undefined ? Boolean(input.actif) : f.actif;
    const out = repos.familles.update(cle, { libelle, icone, actif });
    state.bump();
    return out;
  }

  function reorderFamilies(cles) {
    if (!Array.isArray(cles)) throw badRequest('Ordre invalide.');
    transaction(db, () => cles.forEach((cle, i) => repos.familles.move(cle, i)));
    state.bump();
  }

  function checkFieldList(list, label) {
    if (list === null || list === undefined) return null;
    if (!Array.isArray(list) || list.some((k) => !FIELD_KEYS.has(k))) throw badRequest(`Liste de champs invalide (${label}).`);
    return [...new Set(list)];
  }

  /** Ajoute un type à une famille (et à la liste des types). */
  function addType({ type, famille, champs, obligatoires } = {}) {
    const fam = repos.familles.get(famille);
    if (!fam) throw badRequest('Choisissez la famille du type.');
    const row = addListValue('type_equipement', type, { famille });
    const t = repos.types.upsert({
      type: row.valeur,
      famille,
      champs: (checkFieldList(champs, 'champs') || defaultFieldsFor(row.valeur, famille)).filter((k) => TECH_FIELDS.includes(k)),
      obligatoires: checkFieldList(obligatoires, 'obligatoires'),
    });
    state.bump();
    return t;
  }

  /** Modifie un type : famille, champs techniques, champs obligatoires propres, activation, nom. */
  function updateType(type, input = {}) {
    const listRow = repos.lists.find('type_equipement', type);
    if (!listRow) throw notFound("Type d'équipement");
    const current = repos.types.get(type) || { type, famille: guessFamily(type), champs: defaultFieldsFor(type, guessFamily(type)), obligatoires: null, actif: true };
    if (input.famille !== undefined && !repos.familles.get(input.famille)) throw badRequest('Famille inconnue.');
    const next = {
      type,
      famille: input.famille ?? current.famille,
      champs: input.champs !== undefined ? checkFieldList(input.champs, 'champs').filter((k) => TECH_FIELDS.includes(k)) : current.champs,
      obligatoires: input.obligatoires !== undefined ? checkFieldList(input.obligatoires, 'obligatoires') : current.obligatoires,
      actif: input.actif !== undefined ? Boolean(input.actif) : current.actif,
    };
    transaction(db, () => repos.types.upsert(next));
    state.bump();
    let result = repos.types.get(type);
    const nom = input.nom !== undefined ? cleanText(input.nom) : null;
    if (nom && nom !== type) {
      const r = renameListValue(listRow.id, nom, { fusion: Boolean(input.fusion) });
      result = { ...repos.types.get(r.valeur), fiches_mises_a_jour: r.fiches_mises_a_jour, fusion: r.fusion };
    }
    return result;
  }

  // --- Paramètres --------------------------------------------------------

  function updateSettings(input) {
    const ctx = context();
    const changes = {};
    if ('seuil_garantie_jours' in input) {
      const n = Number(input.seuil_garantie_jours);
      if (!Number.isInteger(n) || n < 0 || n > 3650) throw badRequest("Le seuil d'alerte doit être un nombre entier de jours entre 0 et 3650.");
      changes.seuil_garantie_jours = n;
    }
    if ('champs_obligatoires' in input) {
      if (!Array.isArray(input.champs_obligatoires) || input.champs_obligatoires.some((k) => !FIELD_KEYS.has(k))) {
        throw badRequest('Liste de champs obligatoires invalide.');
      }
      changes.champs_obligatoires = [...new Set(input.champs_obligatoires)];
    }
    if ('glpi_correspondance' in input) {
      const types = new Set(GLPI_ITEMTYPES.map((t) => t.key));
      const m = input.glpi_correspondance || {};
      for (const [k, v] of Object.entries(m)) {
        if (!types.has(v)) throw badRequest(`Type d'objet GLPI inconnu pour « ${k} ».`);
      }
      changes.glpi_correspondance = m;
    }
    if ('format_inventaire' in input) {
      const f = cleanText(input.format_inventaire);
      if (!f || !/\{0+\}/.test(f) || f.length > 40) throw badRequest('Le format doit contenir un compteur, par exemple INF-{0000}.');
      changes.format_inventaire = f;
    }
    if ('glpi_types' in input) {
      const m = input.glpi_types || {};
      if (typeof m !== 'object' || Array.isArray(m)) throw badRequest('Correspondance des types GLPI invalide.');
      const known = new Set(ctx.lists.type_equipement || []);
      for (const v of Object.values(m)) if (v !== null && v !== '' && !known.has(v)) throw badRequest(`Type « ${v} » absent de la liste des types.`);
      changes.glpi_types = Object.fromEntries(Object.entries(m).filter(([, v]) => v));
    }
    if ('glpi_statuts' in input) {
      const m = input.glpi_statuts || {};
      const statuts = new Set(ctx.lists.statut || []);
      for (const v of Object.values(m)) if (v && !statuts.has(v.statut)) throw badRequest('Statut NexIT inconnu dans la correspondance des statuts GLPI.');
      changes.glpi_statuts = m;
    }
    if ('glpi_colonne_inventaire' in input) {
      if (!['num_commande', 'num_inventaire'].includes(input.glpi_colonne_inventaire)) throw badRequest("Champ inconnu pour la colonne « Numéro d'inventaire » de GLPI.");
      changes.glpi_colonne_inventaire = input.glpi_colonne_inventaire;
    }
    if ('glpi_lieux_hors_site' in input) {
      if (!Array.isArray(input.glpi_lieux_hors_site)) throw badRequest('Liste des lieux hors site invalide.');
      changes.glpi_lieux_hors_site = [...new Set(input.glpi_lieux_hors_site.map((v) => textKey(v)).filter(Boolean))];
    }
    transaction(db, () => Object.entries(changes).forEach(([k, v]) => repos.settings.set(k, v)));
    state.bump();
    return { ...ctx.settings, ...changes };
  }

  return {
    context, getLists, addListValue, renameListValue, deleteListValue, reorderList, updateSettings, countUsage,
    getCategories, addFamily, updateFamily, reorderFamilies, addType, updateType, ensureTypeConfig,
  };
}

module.exports = { createReferenceService };
