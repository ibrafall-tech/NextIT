'use strict';
/**
 * Organisation du parc : FAMILLES (regroupements affichés : Ordinateurs, Réseau…) et
 * TYPES réels d'équipement (Ordinateur portable, Switch…). Un type appartient à une
 * famille et précise ses champs techniques. Ces valeurs ne sont que les réglages
 * initiaux : familles et types se modifient ensuite dans Réglages (tables familles et
 * types_config), sans toucher au code.
 */
const { textKey } = require('./normalize');

/** Champs techniques proposés selon le type ; les autres champs sont communs à tous. */
const TECH_FIELDS = ['nom_hote', 'adresse_ip', 'adresse_mac', 'systeme_exploitation', 'uuid', 'nb_ports'];

const DEFAULT_FAMILLES = [
  { cle: 'ordinateurs', libelle: 'Ordinateurs', icone: 'laptop' },
  { cle: 'impression', libelle: 'Impression et numérisation', icone: 'printer' },
  { cle: 'reseau', libelle: 'Réseau et sécurité', icone: 'network' },
  { cle: 'infrastructure', libelle: 'Serveurs et infrastructure', icone: 'server' },
  { cle: 'autres', libelle: 'Autres équipements', icone: 'box' },
];

const POSTE = ['nom_hote', 'adresse_ip', 'adresse_mac', 'systeme_exploitation', 'uuid'];
const DEFAULT_TYPES = [
  { type: 'Ordinateur de bureau', famille: 'ordinateurs', champs: POSTE },
  { type: 'Ordinateur portable', famille: 'ordinateurs', champs: POSTE },
  { type: 'Tablette', famille: 'ordinateurs', champs: ['nom_hote', 'adresse_mac', 'systeme_exploitation'] },
  { type: 'Imprimante', famille: 'impression', champs: ['adresse_ip', 'adresse_mac'] },
  { type: 'Scanner', famille: 'impression', champs: ['adresse_ip', 'adresse_mac'] },
  { type: 'Switch', famille: 'reseau', champs: ['nom_hote', 'adresse_ip', 'adresse_mac', 'nb_ports'] },
  { type: 'Routeur', famille: 'reseau', champs: ['nom_hote', 'adresse_ip', 'adresse_mac', 'nb_ports'] },
  { type: 'Pare-feu', famille: 'reseau', champs: ['nom_hote', 'adresse_ip', 'adresse_mac'] },
  { type: "Point d'accès Wi-Fi", famille: 'reseau', champs: ['nom_hote', 'adresse_ip', 'adresse_mac'] },
  { type: 'Serveur', famille: 'infrastructure', champs: POSTE },
  { type: 'Onduleur', famille: 'infrastructure', champs: [] },
  { type: 'Écran', famille: 'infrastructure', champs: [] },
  { type: 'Périphérique', famille: 'infrastructure', champs: [] },
  { type: 'Autre', famille: 'autres', champs: ['nom_hote', 'adresse_ip', 'adresse_mac'] },
];

/** Famille proposée pour un type ajouté plus tard (ou venu d'un ancien classeur). */
function guessFamily(type) {
  const k = textKey(type) || '';
  if (/portable|laptop|notebook|bureau|desktop|\bpc\b|poste|tablette|tablet|station|ordinateur|macbook|imac|surface/.test(k)) return 'ordinateurs';
  if (/imprim|printer|scan|copieur|multifonction|traceur|plotter/.test(k)) return 'impression';
  if (/switch|commutateur|rout|firewall|pare feu|wifi|wi fi|borne|point d acces|access point|modem|reseau/.test(k)) return 'reseau';
  if (/serveur|server|onduleur|\bups\b|ecran|moniteur|monitor|baie|\bnas\b|\bsan\b|stockage|peripherique/.test(k)) return 'infrastructure';
  return 'autres';
}

function defaultFieldsFor(type, famille) {
  const known = DEFAULT_TYPES.find((t) => textKey(t.type) === textKey(type));
  if (known) return known.champs;
  return { ordinateurs: POSTE, impression: ['adresse_ip', 'adresse_mac'], reseau: ['nom_hote', 'adresse_ip', 'adresse_mac'], infrastructure: [], autres: ['nom_hote', 'adresse_ip', 'adresse_mac'] }[famille] || [];
}

module.exports = { TECH_FIELDS, DEFAULT_FAMILLES, DEFAULT_TYPES, guessFamily, defaultFieldsFor };
