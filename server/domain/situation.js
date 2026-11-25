'use strict';
/**
 * Situation réelle d'une machine. C'est la réponse à « tourne-t-elle ? » :
 * le classeur la répartit entre deux colonnes (Statut et État) qui peuvent se
 * contredire. Une panne en cours ou un état Défectueux l'emporte sur le statut,
 * sauf pour une machine réformée, sortie du parc.
 */
const { SITUATIONS } = require('./fields');

const GROUPE = Object.fromEntries(SITUATIONS.map((s) => [s.key, s.groupe]));

function situationOf(eq, { panneEnCours = false } = {}) {
  if (eq.statut === 'Réformé') return 'reforme';
  if (eq.statut === 'En réparation') return 'reparation';
  if (panneEnCours || eq.etat === 'Défectueux') return 'panne';
  if (eq.statut === 'En service') return 'production';
  if (eq.statut === 'En stock') return 'stock';
  return 'inconnu';
}

const groupeOf = (situation) => GROUPE[situation] || 'inconnu';

/** Part des machines du parc actif (hors stock et réformées) qui tournent, en pourcentage. */
function availability(counts) {
  const actif = (counts.production || 0) + (counts.panne || 0) + (counts.reparation || 0);
  return actif === 0 ? null : Math.round(((counts.production || 0) / actif) * 1000) / 10;
}

module.exports = { situationOf, groupeOf, availability };
