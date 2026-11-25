'use strict';
/**
 * Détection des doublons : correspondances EXACTES uniquement.
 *
 * Identifiants examinés : N° de série, N° d'inventaire, UUID (s'il est au bon format),
 * identifiant GLPI, adresse MAC. Deux valeurs correspondent si elles sont identiques une
 * fois retirés les espaces de début et de fin, sans tenir compte des majuscules. Rien
 * d'autre n'est rapproché : pas de valeur « proche », pas de nom d'hôte, pas de modèle,
 * aucun score. Un identifiant vide ou générique (« N/A », « 0000 »…) n'est jamais une clé.
 *
 * Les fiches qui partagent un identifiant forment un GROUPE, présenté une seule fois :
 *  - doublon potentiel : les fiches ne partagent QUE l'adresse MAC ou l'UUID (identifiants
 *    fiables mais qui peuvent passer d'une machine à l'autre : carte réseau, station
 *    d'accueil, image système). Signal à confirmer par une personne, jamais un doublon certain ;
 *  - doublon exact : un identifiant fort (N° de série, N° d'inventaire, GLPI) est partagé et
 *    aucun autre identifiant ne se contredit entre les fiches ;
 *  - conflit d'identifiants : un autre identifiant diffère (même N° d'inventaire mais
 *    N° de série différents, par exemple). Ce sont alors probablement des équipements
 *    distincts dont une référence est fausse : rien n'est fusionné automatiquement.
 *
 * Le module ne fait que constater : aucune fusion, aucune suppression.
 */
const { normalizeMac } = require('./normalize');

const KINDS = [
  { key: 'glpi', label: 'Identifiant GLPI' },
  { key: 'serie', label: 'N° de série' },
  { key: 'inventaire', label: "N° d'inventaire" },
  { key: 'uuid', label: 'UUID' },
  { key: 'mac', label: 'Adresse MAC' },
];
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.key, k.label]));
/** Identifiants forts : leur partage suffit pour parler de doublon exact (ou de conflit). */
const STRONG = new Set(['glpi', 'serie', 'inventaire']);
/** Décisions qui clôturent un groupe (faux positif, anomalie résolue). */
const RESOLVING = new Set(['distincts', 'resolu']);

/** Valeurs de remplissage, comparées sans ponctuation : jamais des identifiants. */
const GENERIC = new Set([
  'NA', 'ND', 'NC', 'NR', 'NEANT', 'AUCUN', 'AUCUNE', 'INCONNU', 'INCONNUE', 'SANS', 'NONE', 'NULL', 'UNKNOWN', 'NONRENSEIGNE',
  'SANSNUMERO', 'PASDENUMERO', 'TBD', 'AREMPLIR', 'ADEFINIR', 'DEFAULT', 'DEFAULTSTRING', 'TOBEFILLEDBYOEM', 'TOBEFILLED',
  'SYSTEMSERIALNUMBER', 'SERIALNUMBER', 'CHASSISSERIALNUMBER', 'OEM', 'NOTAPPLICABLE', 'NOTSPECIFIED', 'NONDISPONIBLE',
  '123456', '1234567', '12345678', '123456789', '1234567890', '0123456789',
]);

const strip = (v) => String(v).replace(/[​-‍﻿]/g, '').trim();

/** Clé exacte d'un identifiant texte (série, inventaire) : espaces de bord et casse ignorés, rien d'autre. */
function exactKey(value) {
  if (value === null || value === undefined) return null;
  const s = strip(value);
  if (!s) return null;
  const compact = s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact.length < 3 || GENERIC.has(compact) || /^(.)\1+$/.test(compact)) return null;
  return s.toUpperCase();
}

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const DUMMY_UUIDS = new Set(['00000000-0000-0000-0000-000000000000', 'ffffffff-ffff-ffff-ffff-ffffffffffff', '03000200-0400-0500-0006-000700080009']);

/** UUID au format 8-4-4-4-12 (tirets et accolades facultatifs), sinon null. */
function uuidKey(value) {
  if (value === null || value === undefined) return null;
  const s = strip(value).replace(/^\{|\}$/g, '').toLowerCase();
  if (!UUID_RE.test(s)) return null;
  const hex = s.replace(/-/g, '');
  const dashed = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return DUMMY_UUIDS.has(dashed) || /^(.)\1+$/.test(hex) ? null : dashed;
}

/** Clés d'une fiche (ou d'une ligne d'import) : null quand l'identifiant est vide ou générique. */
function buildKeys(eq) {
  return {
    id: eq.id,
    glpi: eq.glpi_id ? `${eq.glpi_type || 'Computer'}:${eq.glpi_id}` : null,
    serie: exactKey(eq.num_serie),
    inventaire: exactKey(eq.num_inventaire),
    uuid: uuidKey(eq.uuid),
    mac: normalizeMac(eq.adresse_mac),
  };
}

/**
 * Identifiants renseignés des deux côtés et différents. Un identifiant GLPI différent n'est
 * pas une contradiction : deux enregistrements GLPI pour la même machine, c'est justement
 * un doublon exact (dans GLPI).
 */
const CONTRADICTORY = KINDS.filter((k) => k.key !== 'glpi');
function contradictions(ka, kb) {
  return CONTRADICTORY.filter(({ key }) => ka[key] && kb[key] && ka[key] !== kb[key]).map((k) => k.key);
}

/**
 * Groupes de fiches partageant un identifiant exact.
 * @param {Array} equipments fiches non archivées
 * @param {Map<string, object>} decisions décisions par groupe (clé du groupe)
 */
function detectGroups(equipments, decisions = new Map()) {
  const keys = equipments.map(buildKeys);
  const buckets = new Map();
  keys.forEach((k, pos) => {
    for (const { key } of KINDS) {
      if (!k[key]) continue;
      const b = `${key}|${k[key]}`;
      if (!buckets.has(b)) buckets.set(b, []);
      buckets.get(b).push(pos);
    }
  });

  // Un même ensemble de fiches peut partager plusieurs identifiants : un seul groupe.
  const bySet = new Map();
  for (const [bucket, positions] of buckets) {
    if (positions.length < 2) continue;
    const ids = positions.map((p) => keys[p].id).sort((a, b) => a - b);
    const setKey = ids.join(',');
    const [kind, ...rest] = bucket.split('|');
    const valeur = rest.join('|');
    if (!bySet.has(setKey)) bySet.set(setKey, { ids, positions, partages: [] });
    bySet.get(setKey).partages.push({ type: kind, libelle: KIND_LABEL[kind], valeur });
  }

  const order = Object.fromEntries(KINDS.map((k, i) => [k.key, i]));
  const groups = [];
  for (const g of bySet.values()) {
    g.partages.sort((a, b) => order[a.type] - order[b.type]);
    const contra = [];
    for (const { key, label } of CONTRADICTORY) {
      const values = new Set(g.positions.map((p) => keys[p][key]).filter(Boolean));
      if (values.size > 1) contra.push({ type: key, libelle: label, valeurs: [...values] });
    }
    const fort = g.partages.some((p) => STRONG.has(p.type));
    const principal = g.partages[0];
    const cle = `${principal.type}:${principal.valeur}`;
    const membres = g.ids.join(',');
    const decision = decisions.get(cle) || null;
    // Une décision ne vaut que pour l'ensemble de fiches sur lequel elle a été prise.
    const active = decision && decision.membres === membres ? decision : null;
    groups.push({
      cle,
      nature: !fort ? 'potentiel' : contra.length ? 'conflit' : 'exact',
      ids: g.ids,
      partages: g.partages,
      contradictions: contra,
      decision: decision ? { ...decision, perimee: !active } : null,
      resolu: Boolean(active && RESOLVING.has(active.decision)),
    });
  }
  const rank = { exact: 0, potentiel: 1, conflit: 2 };
  groups.sort((a, b) => (a.nature === b.nature ? b.ids.length - a.ids.length || a.cle.localeCompare(b.cle) : rank[a.nature] - rank[b.nature]));
  return groups;
}

/**
 * Index interrogeable pendant un import : retrouve les fiches (ou lignes) qui partagent
 * un identifiant exact avec une fiche candidate, et les identifiants qui se contredisent.
 */
function createMatcher(initial = []) {
  const buckets = new Map();
  const all = [];
  const matcher = {
    add(k) {
      all.push(k);
      for (const { key } of KINDS) {
        if (!k[key]) continue;
        const b = `${key}|${k[key]}`;
        if (!buckets.has(b)) buckets.set(b, []);
        buckets.get(b).push(k);
      }
    },
    /** @returns {Array<{id, partages: string[], contradictions: string[]}>} */
    find(candidateKeys, { ignore = [] } = {}) {
      const found = new Map();
      for (const { key } of KINDS) {
        if (!candidateKeys[key] || ignore.includes(key)) continue;
        for (const k of buckets.get(`${key}|${candidateKeys[key]}`) || []) {
          if (!found.has(k.id)) found.set(k.id, { id: k.id, partages: [], contradictions: contradictions(candidateKeys, k) });
          found.get(k.id).partages.push(key);
        }
      }
      return [...found.values()];
    },
  };
  initial.forEach(matcher.add);
  return matcher;
}

module.exports = { KINDS, KIND_LABEL, STRONG, RESOLVING, exactKey, uuidKey, buildKeys, contradictions, detectGroups, createMatcher };
