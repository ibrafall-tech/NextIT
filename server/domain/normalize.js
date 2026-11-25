'use strict';
/**
 * Normalisation des valeurs : nettoyage à l'enregistrement et clés de comparaison
 * des listes. La détection des doublons n'utilise que des correspondances exactes
 * (domain/duplicates.js) : aucun calcul de similarité.
 */

/** Valeurs de remplissage qui ne constituent pas un vrai identifiant. */
const PLACEHOLDERS = new Set([
  '', '0', '00', '000', 'NA', 'N/A', 'ND', 'NC', 'NEANT', 'AUCUN', 'AUCUNE', 'INCONNU', 'INCONNUE',
  'SANS', 'NONE', 'NULL', 'UNKNOWN', 'XXX', 'XXXX', 'TBD', 'AREMPLIR', 'ADEFINIR', 'DEFAULTSTRING',
  'TOBEFILLEDBYOEM', 'SYSTEMSERIALNUMBER', '123456789', '0123456789',
]);

function removeAccents(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/** Nettoyage générique d'un texte saisi : espaces superflus, caractères invisibles. */
function cleanText(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).replace(/[\u00a0\u2007\u202f]/g, ' ').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
}

/** Clé de comparaison d'un identifiant (N° série, inventaire, immobilisation). */
function identifierKey(value) {
  const s = cleanText(value);
  if (!s) return null;
  const key = removeAccents(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return PLACEHOLDERS.has(key) ? null : key;
}

/**
 * Clé de comparaison d'un N° de série : on retire en plus les préfixes
 * « SN », « S/N », « Serial » souvent ajoutés lors des saisies.
 */
function serialKey(value) {
  const s = cleanText(value);
  if (!s) return null;
  let key = removeAccents(s).toUpperCase();
  key = key.replace(/^(S\/N|SN|SERIAL( NUMBER)?|NO? DE SERIE|N° ?DE ?SERIE)\s*[:#\-_ ]?\s*/, '');
  key = key.replace(/[^A-Z0-9]/g, '');
  if (key.length < 3 || PLACEHOLDERS.has(key)) return null;
  return key;
}

/** Normalise une adresse MAC au format AA:BB:CC:DD:EE:FF (ou null si invalide). */
function normalizeMac(value) {
  const s = cleanText(value);
  if (!s) return null;
  const hex = s.toUpperCase().replace(/[^0-9A-F]/g, '');
  if (hex.length !== 12 || /[^0-9A-F]/.test(s.toUpperCase().replace(/[\s:\-.]/g, ''))) return null;
  if (hex === '000000000000' || hex === 'FFFFFFFFFFFF') return null;
  return hex.match(/.{2}/g).join(':');
}

/** Normalise une adresse IPv4 (supprime les zéros de tête). Retourne null si invalide. */
function normalizeIPv4(value) {
  const s = cleanText(value);
  if (!s) return null;
  const parts = s.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => Number.isNaN(n) || n > 255)) return null;
  return nums.join('.');
}

function isIPv6(value) {
  const s = cleanText(value);
  if (!s || !s.includes(':')) return false;
  return /^(([0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(([0-9a-f]{1,4}:){0,7}[0-9a-f]{0,4})?::(([0-9a-f]{1,4}:){0,7}[0-9a-f]{0,4})?)$/i.test(s);
}

/** Normalise une adresse IP (v4 ou v6) ; null si invalide. */
function normalizeIp(value) {
  const v4 = normalizeIPv4(value);
  if (v4) return v4;
  if (isIPv6(value)) return cleanText(value).toLowerCase();
  return null;
}

/** Clé de comparaison d'un texte libre (listes de référence, valeurs saisies). */
function textKey(value) {
  const s = cleanText(value);
  if (!s) return null;
  return removeAccents(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() || null;
}

/**
 * Valeurs de remplissage utilisées à la place d'une personne (« Rebut », « ANONYME »,
 * « Stock »…) : ce n'est pas un utilisateur réel.
 */
const PLACEHOLDER_PEOPLE = new Set(['rebut', 'neant', 'aucun', 'aucune', 'anonyme', 'anonymous', 'stock', 'magasin', 'perdu', 'cession', 'cede',
  'retrait sans papier', 'inconnu', 'inconnue', 'non affecte', 'non affectee', 'libre', 'n a', 'na', 'personne', 'vide', 'reforme']);

function isPlaceholderPerson(value) {
  const k = textKey(value);
  return !k || PLACEHOLDER_PEOPLE.has(k);
}

/**
 * Clé de comparaison d'un code immo (N° d'immobilisation) : espaces et casse ignorés, et pour un
 * code entièrement numérique les zéros de tête aussi (« 0001234 » = « 1234 », comme dans GLPI).
 * Null pour une valeur vide ou faite uniquement de zéros.
 */
function immoKey(value) {
  if (value === null || value === undefined) return null;
  let s = String(value).replace(/[\s ​-‍﻿]/g, '').toUpperCase();
  if (!s) return null;
  // Lettre O tapée à la place du zéro en tête (« OOO5678 ») : c'est le même code.
  if (/^[O0]+\d+$/.test(s)) s = s.replace(/O/g, '0');
  if (/^\d+$/.test(s)) return s.replace(/^0+/, '') || null;
  return s;
}

/**
 * Un terme de recherche (déjà replié en minuscules sans accents) figure-t-il dans le texte ?
 * Un nombre écrit avec des zéros de tête trouve aussi la valeur sans ces zéros, et inversement
 * (la valeur stockée « 0001234 » contient « 1234 »).
 */
function termMatches(haystack, term) {
  if (haystack.includes(term)) return true;
  if (/^0+\d+$/.test(term)) return haystack.includes(term.replace(/^0+/, ''));
  return false;
}

module.exports = {
  immoKey,
  termMatches,
  isPlaceholderPerson,
  cleanText,
  identifierKey,
  serialKey,
  normalizeMac,
  normalizeIPv4,
  normalizeIp,
  isIPv6,
  textKey,
  removeAccents,
};
