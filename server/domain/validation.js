'use strict';
/**
 * Validation des équipements, en deux niveaux :
 *
 * 1. sanitizeEquipment() : contrôle de FORMAT, bloquant à l'enregistrement
 *    (reprend les validations de données du classeur : année 1990-2100,
 *    garantie 0-120 mois entier, date ≥ 01/01/1990, plus IP et MAC).
 *    Les valeurs des listes sont ramenées à leur orthographe officielle
 *    (« comptabilite » -> « Comptabilité »).
 *
 * 2. checkAnomalies() : contrôles de COMPLÉTUDE et de COHÉRENCE, non
 *    bloquants à l'enregistrement mais bloquants pour le passage au statut
 *    « Prêt pour export GLPI ».
 */
const { EQUIPMENT_FIELDS, MAINTENANCE_FIELDS, fieldByKey } = require('./fields');
const { cleanText, normalizeIp, normalizeMac, serialKey, textKey, isPlaceholderPerson } = require('./normalize');
const { uuidKey } = require('./duplicates');
const { parseDate, todayIso } = require('./dates');

class ValidationError extends Error {
  constructor(errors, message = 'Certaines valeurs sont invalides.') {
    super(message);
    this.status = 400;
    this.errors = errors;
  }
}

/** Index des listes : { categorie: Map(cléNormalisée -> valeurOfficielle) } */
function buildListIndex(listsByCategory) {
  const index = {};
  for (const [cat, values] of Object.entries(listsByCategory || {})) {
    index[cat] = new Map(values.map((v) => [textKey(v), v]));
  }
  return index;
}

function parseInteger(value) {
  if (value === null || value === undefined || value === '') return { value: null };
  if (typeof value === 'number') return Number.isInteger(value) ? { value } : { error: true };
  const s = String(value).trim().replace(/\s/g, '').replace(',', '.');
  if (s === '') return { value: null };
  if (!/^-?\d+(\.0+)?$/.test(s)) return { error: true };
  return { value: Number.parseInt(s, 10) };
}

function parseNumber(value) {
  if (value === null || value === undefined || value === '') return { value: null };
  if (typeof value === 'number') return Number.isFinite(value) ? { value } : { error: true };
  const s = String(value).trim().replace(/[\s  ]/g, '').replace(/(FCFA|CFA|XOF|F)$/i, '').replace(',', '.');
  if (s === '') return { value: null };
  if (!/^-?\d+(\.\d+)?$/.test(s)) return { error: true };
  return { value: Number(s) };
}

/**
 * Valide et normalise un champ selon sa définition.
 * Retourne { value } ou { error: message }.
 */
function sanitizeField(def, raw, listIndex) {
  switch (def.type) {
    case 'int': {
      const r = parseInteger(raw);
      if (r.error) return { error: `${def.label} : nombre entier attendu.` };
      if (r.value !== null && ((def.min !== undefined && r.value < def.min) || (def.max !== undefined && r.value > def.max))) {
        return { error: `${def.label} : valeur attendue entre ${def.min} et ${def.max}.` };
      }
      return { value: r.value };
    }
    case 'number': {
      const r = parseNumber(raw);
      if (r.error) return { error: `${def.label} : nombre attendu.` };
      if (r.value !== null && def.min !== undefined && r.value < def.min) return { error: `${def.label} : la valeur ne peut pas être négative.` };
      return { value: r.value };
    }
    case 'date': {
      const d = parseDate(raw);
      if (d === undefined) return { error: `${def.label} : date invalide (format attendu jj/mm/aaaa).` };
      if (d && def.minDate && d < def.minDate) return { error: `${def.label} : la date doit être postérieure au 01/01/1990.` };
      return { value: d };
    }
    case 'ip': {
      const s = cleanText(raw);
      if (!s) return { value: null };
      const ip = normalizeIp(s);
      if (!ip) return { error: `${def.label} : adresse IP invalide (ex. 192.168.1.25).` };
      return { value: ip };
    }
    case 'mac': {
      const s = cleanText(raw);
      if (!s) return { value: null };
      const mac = normalizeMac(s);
      if (!mac) return { error: `${def.label} : adresse MAC invalide (ex. 00:1A:2B:3C:4D:5E).` };
      return { value: mac };
    }
    case 'uuid': {
      const s = cleanText(raw);
      if (!s) return { value: null };
      const uuid = uuidKey(s);
      if (!uuid) return { error: `${def.label} : format attendu 8-4-4-4-12 caractères hexadécimaux (ex. 4C4C4544-0035-4B10-8044-B4C04F4A3732).` };
      return { value: uuid };
    }
    default: {
      let s = def.multiline && typeof raw === 'string'
        // Texte sur plusieurs lignes (commentaires) : chaque ligne est nettoyée, les retours à la ligne restent.
        ? (raw.split(/\r?\n/).map((l) => cleanText(l) || '').join('\n').replace(/\n{3,}/g, '\n\n').trim() || null)
        : cleanText(raw instanceof Date ? raw.toISOString().slice(0, 10) : raw);
      if (s && def.max && s.length > def.max) return { error: `${def.label} : ${def.max} caractères maximum.` };
      if (s && def.liste && listIndex && listIndex[def.liste]) {
        const official = listIndex[def.liste].get(textKey(s));
        if (official) s = official;
      }
      return { value: s };
    }
  }
}

/**
 * Valide un objet équipement (création ou modification partielle).
 * @param {object} input valeurs brutes
 * @param {object} opts { listIndex, partial }
 * @returns {{ data: object, errors: Array<{field, message}> }}
 */
function sanitizeEquipment(input, { listIndex, partial = false } = {}) {
  const data = {};
  const errors = [];
  for (const def of EQUIPMENT_FIELDS) {
    if (partial && !(def.key in input)) continue;
    const r = sanitizeField(def, input[def.key], listIndex);
    if (r.error) errors.push({ field: def.key, message: r.error });
    else data[def.key] = r.value;
  }
  return { data, errors };
}

function sanitizeMaintenance(input, { listIndex } = {}) {
  const data = {};
  const errors = [];
  for (const def of MAINTENANCE_FIELDS) {
    if (def.key === 'num_inventaire') continue;
    const r = sanitizeField(def, input[def.key], listIndex);
    if (r.error) errors.push({ field: def.key, message: r.error });
    else data[def.key] = r.value;
  }
  return { data, errors };
}

/**
 * Nature d'une anomalie, pour ne pas mélanger les problèmes :
 *  - incomplet : information absente (à compléter) ;
 *  - incoherent : valeur présente mais impossible ou contradictoire ;
 *  - reference : valeur absente des listes de référence.
 */
const NATURE = {
  champ_obligatoire: 'incomplet', garantie_absente: 'incomplet', achat_absent: 'incomplet',
  hors_liste: 'reference',
};

/**
 * Contrôles de complétude et de cohérence d'une fiche.
 * @returns {Array<{code, field, severite: 'erreur'|'avertissement', nature, message}>}
 */
function checkAnomalies(eq, { listIndex = {}, requiredFields = [], today = todayIso() } = {}) {
  const out = [];
  const add = (code, field, severite, message) => out.push({ code, field, severite, nature: NATURE[code] || 'incoherent', message });

  for (const key of requiredFields) {
    const v = eq[key];
    if (v === null || v === undefined || v === '') {
      add('champ_obligatoire', key, 'erreur', `Champ obligatoire non renseigné : ${fieldByKey[key]?.label || key}.`);
    }
  }

  for (const def of EQUIPMENT_FIELDS) {
    if (!def.liste || !eq[def.key] || !listIndex[def.liste]) continue;
    if (!listIndex[def.liste].has(textKey(eq[def.key]))) {
      add('hors_liste', def.key, 'avertissement', `${def.label} « ${eq[def.key]} » absent des listes de référence.`);
    }
  }

  if (eq.num_serie && !serialKey(eq.num_serie)) {
    add('serie_generique', 'num_serie', 'avertissement', `N° de série « ${eq.num_serie} » non exploitable (valeur générique ou trop courte).`);
  }

  const currentYear = Number(today.slice(0, 4));
  if (eq.annee_production && eq.annee_production > currentYear) {
    add('annee_future', 'annee_production', 'erreur', `Année de production ${eq.annee_production} postérieure à l'année en cours.`);
  }
  if (eq.date_achat && eq.date_achat > today) {
    add('achat_futur', 'date_achat', 'erreur', "Date d'achat postérieure à la date du jour.");
  }
  if (eq.date_achat && eq.annee_production && eq.annee_production > Number(eq.date_achat.slice(0, 4))) {
    add('production_apres_achat', 'annee_production', 'avertissement', "Année de production postérieure à l'année d'achat.");
  }
  if (eq.date_achat && (eq.garantie_mois === null || eq.garantie_mois === undefined)) {
    add('garantie_absente', 'garantie_mois', 'avertissement', "Date d'achat renseignée sans durée de garantie : suivi de garantie impossible.");
  }
  if (!eq.date_achat && eq.garantie_mois !== null && eq.garantie_mois !== undefined) {
    add('achat_absent', 'date_achat', 'avertissement', "Durée de garantie renseignée sans date d'achat : suivi de garantie impossible.");
  }

  const realUser = eq.utilisateur && !isPlaceholderPerson(eq.utilisateur);
  if (eq.statut === 'Réformé' && realUser) {
    add('reforme_affecte', 'utilisateur', 'avertissement', 'Équipement réformé encore affecté à un utilisateur.');
  }
  if (eq.statut === 'En stock' && realUser) {
    add('stock_affecte', 'utilisateur', 'avertissement', 'Équipement en stock affecté à un utilisateur.');
  }
  if (eq.etat === 'Neuf' && eq.date_achat && eq.date_achat.slice(0, 4) < String(currentYear - 3)) {
    add('neuf_ancien', 'etat', 'avertissement', "État « Neuf » pour un équipement acheté il y a plus de 3 ans.");
  }

  const exampleField = ['observations', 'num_inventaire', 'num_serie', 'description'].find((k) => /\bexemple\b/i.test(String(eq[k] || '')));
  if (exampleField) {
    add('ligne_exemple', exampleField, 'avertissement', "La fiche contient la mention « EXEMPLE » : il s'agit probablement de la ligne d'exemple du modèle Excel.");
  }

  return out;
}

module.exports = {
  ValidationError,
  buildListIndex,
  sanitizeField,
  sanitizeEquipment,
  sanitizeMaintenance,
  checkAnomalies,
  parseInteger,
  parseNumber,
};
