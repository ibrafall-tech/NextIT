'use strict';
/**
 * Référentiel des champs, déduit de la feuille « Inventaire » du classeur
 * Inventaire_Parc_Informatique.xlsx. C'est la source unique utilisée par la
 * validation, l'import, l'export et l'interface (via /api/meta).
 *
 * type : text | int | date | ip | mac
 * liste : catégorie de la table `listes` à laquelle la valeur doit appartenir
 * excel : intitulé exact de la colonne dans le classeur d'origine
 */

const EQUIPMENT_FIELDS = [
  { key: 'num_inventaire', label: 'N° inventaire', excel: 'N° inventaire', col: 'A', type: 'text', max: 50 },
  { key: 'num_immobilisation', label: "Code immo (N° d'immobilisation)", excel: "N° d'immobilisation", col: 'B', type: 'text', max: 50 },
  { key: 'type_equipement', label: "Type d'équipement", excel: "Type d'équipement", col: 'C', type: 'text', liste: 'type_equipement', max: 80 },
  { key: 'marque', label: 'Marque', excel: 'Marque', col: 'D', type: 'text', max: 80 },
  { key: 'modele', label: 'Modèle matériel', excel: 'Modèle matériel', col: 'E', type: 'text', max: 120 },
  { key: 'num_serie', label: 'N° de série', excel: 'N° de série', col: 'F', type: 'text', max: 80 },
  { key: 'annee_production', label: 'Année de production', excel: 'Année de production', col: 'G', type: 'int', min: 1990, max: 2100 },
  // Nom de la machine (GLPI « Nom ») : souvent le nom d'hôte, parfois un libellé. Aucun format imposé.
  { key: 'nom_hote', label: "Nom / nom d'hôte", excel: "Nom d'hôte", col: 'H', type: 'text', max: 120 },
  { key: 'adresse_ip', label: 'Adresse IP', excel: 'Adresse IP', col: 'I', type: 'ip' },
  { key: 'systeme_exploitation', label: "Système d'exploitation / firmware", excel: "Système d'exploitation / firmware", col: 'J', type: 'text', max: 120 },
  { key: 'utilisateur', label: 'Utilisateur affecté', excel: 'Utilisateur affecté', col: 'K', type: 'text', max: 120 },
  { key: 'service', label: 'Service', excel: 'Service', col: 'L', type: 'text', liste: 'service', max: 80 },
  { key: 'site', label: 'Site / Localisation', excel: 'Site / Localisation', col: 'M', type: 'text', liste: 'site', max: 80 },
  { key: 'date_achat', label: "Date d'achat", excel: "Date d'achat", col: 'N', type: 'date', minDate: '1990-01-01' },
  { key: 'garantie_mois', label: 'Garantie (mois)', excel: 'Garantie (mois)', col: 'O', type: 'int', min: 0, max: 120 },
  { key: 'etat', label: 'État', excel: 'État', col: 'S', type: 'text', liste: 'etat' },
  { key: 'statut', label: 'Statut', excel: 'Statut', col: 'T', type: 'text', liste: 'statut' },
  { key: 'observations', label: 'Observations', excel: 'Observations', col: 'V', type: 'text', max: 4000, multiline: true },
  // Complément : absent du classeur, facultatif, exploité pour les doublons et GLPI.
  { key: 'adresse_mac', label: 'Adresse MAC', excel: 'Adresse MAC', col: null, type: 'mac', extension: true },
  { key: 'uuid', label: 'UUID', excel: 'UUID', col: null, type: 'uuid', extension: true },
  { key: 'nb_ports', label: 'Nombre de ports', excel: 'Nombre de ports', col: null, type: 'int', min: 1, max: 1024, extension: true },
  // N° du bon de commande d'achat : partagé par tout un lot, ce n'est jamais un identifiant de doublon.
  { key: 'num_commande', label: 'N° de commande', excel: 'N° de commande', col: null, type: 'text', max: 120, extension: true },
  // Emplacement précis dans le site (bureau, salle, étage) : renseigné notamment pendant l'inventaire physique.
  { key: 'emplacement', label: 'Emplacement précis', excel: 'Emplacement', col: null, type: 'text', max: 120, extension: true },
];

/** Colonnes calculées du classeur : lues pour information, jamais importées. */
const COMPUTED_COLUMNS = [
  { key: 'fin_garantie', label: 'Fin de garantie', excel: 'Fin de garantie (auto)', col: 'P' },
  { key: 'statut_garantie', label: 'Statut garantie', excel: 'Statut garantie (auto)', col: 'Q' },
  { key: 'age_annees', label: 'Âge en années', excel: 'Âge en années (auto)', col: 'R' },
  { key: 'derniere_maintenance', label: 'Dernière maintenance', excel: 'Dernière maintenance (auto)', col: 'U' },
];

/** Feuille « Maintenance ». */
const MAINTENANCE_FIELDS = [
  { key: 'num_inventaire', label: 'N° inventaire', excel: 'N° inventaire', type: 'text' },
  { key: 'date_intervention', label: "Date d'intervention", excel: "Date d'intervention", type: 'date', minDate: '1990-01-01' },
  { key: 'type_intervention', label: "Type d'intervention", excel: "Type d'intervention", type: 'text', liste: 'type_intervention' },
  { key: 'description', label: 'Description', excel: 'Description', type: 'text', max: 2000 },
  { key: 'technicien', label: 'Technicien', excel: 'Technicien', type: 'text', max: 120 },
  { key: 'statut', label: 'Statut', excel: 'Statut', type: 'text', liste: 'statut_intervention' },
];

/** Fiabilité de la fiche (distincte du « Statut » d'exploitation du classeur). */
const VERIFICATION_STATUSES = [
  { key: 'a_verifier', label: 'À vérifier' },
  { key: 'en_cours', label: 'En cours de vérification' },
  { key: 'a_corriger', label: 'À corriger' },
  { key: 'valide', label: 'Validé' },
  { key: 'pret_export', label: 'Prêt pour GLPI' },
];

/**
 * Situation réelle d'une machine, déduite de son statut, de son état et de ses
 * pannes en cours (voir domain/situation.js). `groupe` sert aux grandes familles
 * affichées partout : en production, en panne, hors production.
 */
const SITUATIONS = [
  { key: 'production', label: 'En production', groupe: 'en_production' },
  { key: 'panne', label: 'En panne', groupe: 'en_panne' },
  { key: 'reparation', label: 'En réparation', groupe: 'en_panne' },
  { key: 'stock', label: 'En stock', groupe: 'hors_production' },
  { key: 'reforme', label: 'Réformé', groupe: 'hors_production' },
  { key: 'inconnu', label: 'Non renseigné', groupe: 'inconnu' },
];

const GROUPES_SITUATION = [
  { key: 'en_production', label: 'En production' },
  { key: 'en_panne', label: 'En panne' },
  { key: 'hors_production', label: 'Hors production' },
  { key: 'inconnu', label: 'Non renseigné' },
];

/** Listes déroulantes de la feuille « Listes » (valeurs initiales). */
const LIST_CATEGORIES = [
  {
    key: 'type_equipement', label: "Types d'équipement", fixe: false,
    valeurs: ['Ordinateur de bureau', 'Ordinateur portable', 'Tablette', 'Imprimante', 'Scanner', 'Serveur', 'Pare-feu', 'Switch', 'Routeur', "Point d'accès Wi-Fi", 'Onduleur', 'Écran', 'Périphérique', 'Autre'],
  },
  {
    key: 'service', label: 'Services', fixe: false,
    valeurs: ['Direction', 'Comptabilité', 'Ressources humaines', 'Commercial', 'Informatique', 'Production', 'Logistique', 'Autre'],
  },
  // Pas de sites d'exemple : les zones viennent des lieux de l'export GLPI.
  { key: 'site', label: 'Sites / Localisations', fixe: false, valeurs: [] },
  { key: 'statut', label: 'Statuts (fixe)', fixe: true, valeurs: ['En service', 'En stock', 'En réparation', 'Réformé'] },
  { key: 'etat', label: 'États (fixe)', fixe: true, valeurs: ['Neuf', 'Bon', 'Usagé', 'Défectueux'] },
  { key: 'type_intervention', label: "Types d'intervention", fixe: false, valeurs: ['Préventive', 'Corrective', 'Mise à jour', 'Remplacement de pièce', 'Installation'] },
  { key: 'statut_intervention', label: "Statuts d'intervention", fixe: true, valeurs: ['Planifiée', 'En cours', 'Terminée'] },
];

/**
 * Correspondance par défaut Type d'équipement -> type d'objet GLPI.
 * Modifiable dans les paramètres. Les noms d'objets sont ceux de GLPI 9.5/10.x.
 */
const GLPI_ITEMTYPES = [
  { key: 'Computer', label: 'Ordinateur (Computer)' },
  { key: 'Monitor', label: 'Moniteur (Monitor)' },
  { key: 'Printer', label: 'Imprimante (Printer)' },
  { key: 'NetworkEquipment', label: 'Matériel réseau (NetworkEquipment)' },
  { key: 'Peripheral', label: 'Périphérique (Peripheral)' },
  { key: 'Phone', label: 'Téléphone (Phone)' },
];

const DEFAULT_GLPI_MAPPING = {
  'Ordinateur de bureau': 'Computer',
  'Ordinateur portable': 'Computer',
  Tablette: 'Computer',
  Serveur: 'Computer',
  Imprimante: 'Printer',
  Scanner: 'Peripheral',
  'Pare-feu': 'NetworkEquipment',
  Switch: 'NetworkEquipment',
  Routeur: 'NetworkEquipment',
  "Point d'accès Wi-Fi": 'NetworkEquipment',
  Onduleur: 'Peripheral',
  'Écran': 'Monitor',
  'Périphérique': 'Peripheral',
  Autre: 'Peripheral',
};

/** Champs obligatoires par défaut (configurables). */
// Ce que GLPI fournit : le code immo (« Usager numéro ») identifie la machine ; le N° d'inventaire
// (colonne qui porte ici le N° de commande) et le Service (absent de l'export) ne sont pas exigés.
const DEFAULT_REQUIRED_FIELDS = ['type_equipement', 'marque', 'modele', 'num_serie', 'num_immobilisation', 'site', 'statut'];

/**
 * Lieux GLPI qui décrivent une sortie du parc et non un emplacement : ils ne deviennent
 * jamais des sites sans accord (comparaison sans accents ni casse, début du libellé).
 */
const DEFAULT_LIEUX_HORS_SITE = ['rebut', 'cession', 'cede', 'perdu', 'vole', 'retrait sans papier', 'retraite sans papier', 'don', 'retourne', 'retourner aux fournisseurs', 'reforme', 'detruit', 'hors service'];

const DEFAULT_SETTINGS = {
  seuil_garantie_jours: 90, // Listes!J5
  champs_obligatoires: DEFAULT_REQUIRED_FIELDS,
  glpi_correspondance: DEFAULT_GLPI_MAPPING,
  // N° d'inventaire proposé pour un nouvel équipement : {0000} = numéro sur 4 chiffres.
  format_inventaire: 'INF-{0000}',
  // Correspondances des valeurs GLPI choisies lors des imports (valeur GLPI normalisée -> valeur NexIT).
  glpi_types: {},
  glpi_statuts: {},
  glpi_lieux_hors_site: DEFAULT_LIEUX_HORS_SITE,
  // Champ NexIT qui reçoit la colonne « Numéro d'inventaire » d'un export GLPI. Dans ce parc, GLPI y
  // range le N° de bon de commande (partagé par un lot) : num_commande. Sinon : num_inventaire.
  glpi_colonne_inventaire: 'num_commande',
};

const fieldByKey = Object.fromEntries(EQUIPMENT_FIELDS.map((f) => [f.key, f]));

module.exports = {
  EQUIPMENT_FIELDS,
  COMPUTED_COLUMNS,
  MAINTENANCE_FIELDS,
  VERIFICATION_STATUSES,
  SITUATIONS,
  GROUPES_SITUATION,
  LIST_CATEGORIES,
  GLPI_ITEMTYPES,
  DEFAULT_GLPI_MAPPING,
  DEFAULT_REQUIRED_FIELDS,
  DEFAULT_SETTINGS,
  DEFAULT_LIEUX_HORS_SITE,
  fieldByKey,
};
