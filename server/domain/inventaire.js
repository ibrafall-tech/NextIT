'use strict';
/**
 * Inventaire physique : règles métier pures (sans base de données).
 *
 * Deux notions indépendantes, à ne jamais confondre :
 * - la situation de l'équipement (production, panne, réparation, stock, réformé), calculée par situation.js ;
 * - son statut d'inventaire physique dans une campagne, qui ne dépend QUE des contrôles enregistrés.
 * Ouvrir ou consulter une fiche ne change rien : seul un contrôle explicite fait évoluer le statut.
 */
const { fieldByKey } = require('./fields');
const { immoKey } = require('./normalize');

const STATUTS = [
  { key: 'a_inventorier', label: 'À inventorier' },
  { key: 'conforme', label: 'Inventorié conforme' },
  { key: 'ecart', label: 'Inventorié avec écart' },
  { key: 'introuvable', label: 'Introuvable' },
  { key: 'non_accessible', label: 'Non accessible' },
  { key: 'reporte', label: 'Reporté' },
];
const STATUT_LABEL = Object.fromEntries(STATUTS.map((s) => [s.key, s.label]));
/** Résultats possibles d'un contrôle (le statut « À inventorier » est l'absence de contrôle). */
const RESULTATS = ['conforme', 'ecart', 'introuvable', 'non_accessible', 'reporte'];
/** Retrouvés physiquement. */
const RETROUVES = new Set(['conforme', 'ecart']);
/** Traités : retrouvés, ou cherchés sans succès (l'introuvable fait l'objet d'un suivi à part). */
const TRAITES = new Set(['conforme', 'ecart', 'introuvable']);
/** Restent à faire : jamais contrôlés, reportés ou non accessibles. */
const RESTANTS = new Set(['a_inventorier', 'reporte', 'non_accessible']);

const CAMPAGNE_STATUTS = { preparation: 'En préparation', en_cours: 'En cours', en_pause: 'En pause', terminee: 'Terminée' };

/** Champs vérifiés sur le terrain, comparés aux informations enregistrées. */
const CONTROL_FIELDS = ['num_serie', 'num_inventaire', 'num_immobilisation', 'type_equipement', 'marque', 'modele', 'nom_hote', 'site', 'emplacement', 'service', 'utilisateur', 'statut', 'etat'];

const normText = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
/** Le code immo se compare sans les zéros de tête (« 0001234 » = « 1234 »). */
const norm = (v, champ) => (champ === 'num_immobilisation' ? immoKey(v) || '' : normText(v));

/**
 * Écarts entre la fiche et les valeurs constatées. Seuls les champs présents dans `constate` sont
 * comparés ; espaces et casse ne sont pas des écarts. Une valeur effacée sur le terrain (étiquette
 * absente, par exemple) est un écart.
 */
function compare(fiche, constate = {}) {
  const ecarts = [];
  for (const champ of CONTROL_FIELDS) {
    if (!(champ in constate)) continue;
    const attendu = fiche[champ] ?? null;
    const vu = constate[champ] === '' ? null : constate[champ] ?? null;
    if (norm(attendu, champ) !== norm(vu, champ)) ecarts.push({ champ, libelle: fieldByKey[champ]?.label || champ, attendu, constate: vu, decision: null });
  }
  return ecarts;
}

/** Normalise le périmètre d'une campagne : listes vides = tout. Les réformés sont exclus par défaut. */
function normalizePerimetre(p = {}) {
  const list = (v) => (Array.isArray(v) ? [...new Set(v.map((x) => String(x).trim()).filter(Boolean))] : []);
  return { sites: list(p.sites), familles: list(p.familles), types: list(p.types), reformes: Boolean(p.reformes) };
}

/** L'équipement entre-t-il dans le périmètre ? (fiche analysée : famille et situation calculées) */
function inScope(e, p) {
  if (e.archive) return false;
  if (!p.reformes && e.situation === 'reforme') return false;
  if (p.sites.length && !p.sites.includes(e.site)) return false;
  if (p.familles.length && !p.familles.includes(e.famille)) return false;
  if (p.types.length && !p.types.includes(e.type_equipement)) return false;
  return true;
}

const blank = () => ({ total: 0, a_inventorier: 0, conforme: 0, ecart: 0, introuvable: 0, non_accessible: 0, reporte: 0 });

/** Ajoute les totaux dérivés à un compteur brut. */
function finish(c) {
  const inventories = c.conforme + c.ecart;
  const traites = inventories + c.introuvable;
  return {
    ...c,
    inventories,
    traites,
    restants: c.a_inventorier + c.reporte + c.non_accessible,
    progression: c.total ? Math.round((traites / c.total) * 1000) / 10 : 0,
  };
}

/** Compteurs d'une liste de membres { statut }. */
function count(members) {
  const c = blank();
  for (const m of members) { c.total++; c[m.statut]++; }
  return finish(c);
}

/** Avancement par valeur d'une clé (site, famille, type, service). */
function breakdown(members, keyOf, labelOf = (k) => k) {
  const map = new Map();
  for (const m of members) {
    const k = keyOf(m) ?? null;
    if (!map.has(k)) map.set(k, blank());
    const c = map.get(k);
    c.total++; c[m.statut]++;
  }
  return [...map.entries()]
    .map(([cle, c]) => ({ cle, libelle: cle === null ? 'Non renseigné' : labelOf(cle), ...finish(c) }))
    .sort((a, b) => b.total - a.total || String(a.libelle).localeCompare(String(b.libelle), 'fr'));
}

module.exports = {
  STATUTS, STATUT_LABEL, RESULTATS, RETROUVES, TRAITES, RESTANTS, CAMPAGNE_STATUTS, CONTROL_FIELDS,
  compare, normalizePerimetre, inScope, count, breakdown,
};
