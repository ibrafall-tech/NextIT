'use strict';
/**
 * Traduction d'une ligne d'export GLPI vers les champs NexIT. GLPI exporte le contenu de
 * ses listes tel qu'affiché : statuts libres, lieux hiérarchiques (« Siège > Bâtiment A »),
 * valeurs multiples, durées (« 36 mois »).
 *
 * Règles :
 *  - rien n'est inventé : un champ absent reste vide (le Service, par exemple) ;
 *  - les valeurs GLPI reconnues sont converties (DESKTOP -> Ordinateur de bureau) ; les
 *    autres restent à classer et sont proposées à l'utilisateur dans l'aperçu ;
 *  - les choix de l'utilisateur sont mémorisés (réglages glpi_types, glpi_statuts) ;
 *  - un lieu qui décrit une sortie du parc (Cession, PERDU, REBUT…) ne devient pas un site ;
 *  - la valeur GLPI d'origine du statut et du lieu est conservée sur la fiche.
 */
const { cleanText, textKey, normalizeIp, isPlaceholderPerson, immoKey } = require('./normalize');
const { uuidKey } = require('./duplicates');
const { parseDate } = require('./dates');

/** Objets GLPI : type d'équipement à utiliser si l'export n'a pas de colonne Type. */
const GLPI_OBJECTS = {
  Computer: { label: 'Ordinateurs', typeParDefaut: null },
  Monitor: { label: 'Moniteurs', typeParDefaut: 'Écran' },
  Printer: { label: 'Imprimantes', typeParDefaut: 'Imprimante' },
  NetworkEquipment: { label: 'Matériel réseau', typeParDefaut: null },
  Peripheral: { label: 'Périphériques', typeParDefaut: 'Périphérique' },
  Phone: { label: 'Téléphones', typeParDefaut: 'Autre' },
};

/** Intitulés GLPI courants (français et anglais) -> type NexIT. Comparaison sans casse ni accents. */
const TYPE_SYNONYMS = {
  laptop: 'Ordinateur portable', portable: 'Ordinateur portable', notebook: 'Ordinateur portable', 'ordinateur portable': 'Ordinateur portable', 'pc portable': 'Ordinateur portable',
  desktop: 'Ordinateur de bureau', 'poste fixe': 'Ordinateur de bureau', 'pc fixe': 'Ordinateur de bureau', 'ordinateur de bureau': 'Ordinateur de bureau', tour: 'Ordinateur de bureau',
  'mini tower': 'Ordinateur de bureau', 'all in one': 'Ordinateur de bureau', workstation: 'Ordinateur de bureau', 'station de travail': 'Ordinateur de bureau', fixe: 'Ordinateur de bureau',
  tablette: 'Tablette', tablet: 'Tablette',
  server: 'Serveur', serveur: 'Serveur', printer: 'Imprimante', imprimante: 'Imprimante', copieur: 'Imprimante', multifonction: 'Imprimante', scanner: 'Scanner',
  firewall: 'Pare-feu', 'pare feu': 'Pare-feu', switch: 'Switch', commutateur: 'Switch', router: 'Routeur', routeur: 'Routeur',
  'access point': "Point d'accès Wi-Fi", 'point d acces': "Point d'accès Wi-Fi", 'borne wifi': "Point d'accès Wi-Fi", wifi: "Point d'accès Wi-Fi",
  ups: 'Onduleur', onduleur: 'Onduleur', monitor: 'Écran', moniteur: 'Écran', ecran: 'Écran', peripheral: 'Périphérique', peripherique: 'Périphérique',
};

/** Marques reconnues dans le libellé du modèle : seulement quand la marque ou sa gamme y figure. */
const BRANDS = [
  [/\bhp\b|hewlett|compaq|prodesk|probook|elitebook|elitedesk|eliteone|elite (tower|ssf|sff)|proliant|\bzbook\b/i, 'HP'],
  [/\bdell\b|latitude|optiplex|poweredge|vostro|inspiron/i, 'Dell'],
  [/lenovo|thinkpad|thinkcentre|thinkstation|thinkagile|ideapad|thinkbook/i, 'Lenovo'],
  [/\bapple\b|macbook|\bimac\b|mac mini|mac pro/i, 'Apple'],
  [/microsoft|\bsurface\b/i, 'Microsoft'],
  [/fujitsu|fujtsu|primergy|esprimo|lifebook/i, 'Fujitsu'],
  [/\basus\b/i, 'Asus'], [/\bacer\b/i, 'Acer'], [/samsung/i, 'Samsung'], [/toshiba/i, 'Toshiba'], [/\bcisco\b/i, 'Cisco'],
  [/epson/i, 'Epson'], [/\bcanon\b/i, 'Canon'], [/brother/i, 'Brother'], [/xerox/i, 'Xerox'], [/ricoh/i, 'Ricoh'], [/kyocera/i, 'Kyocera'],
  [/\bapc\b/i, 'APC'], [/\beaton\b/i, 'Eaton'], [/fortinet|fortigate/i, 'Fortinet'], [/ubiquiti|unifi/i, 'Ubiquiti'], [/huawei/i, 'Huawei'],
];

function brandFromModel(modele) {
  if (!modele) return null;
  const hit = BRANDS.find(([re]) => re.test(modele));
  return hit ? hit[1] : null;
}

const MULTI_MARK = '␞';
const VALUE_SEPARATORS = /␞|\$\$##\$\$|\r?\n/;

/** Retire le balisage et les marqueurs de valeur vide de GLPI ; les retours à la ligne sont marqués. */
function cleanGlpiValue(value) {
  if (typeof value !== 'string') return value;
  const s = value.replace(/&nbsp;/g, ' ').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
  // Les séparateurs de valeurs multiples (« $$##$$ » de GLPI, retours à la ligne) doivent survivre au nettoyage des espaces.
  const text = cleanText(s.replace(/\$\$##\$\$|\r?\n|<br\s*\/?>/gi, () => MULTI_MARK).replace(/<[^>]+>/g, ' '));
  if (!text || /^-{2,}$/.test(text)) return null;
  return text;
}

/** Texte libre multiligne (commentaires) : les retours à la ligne sont conservés. */
function multiline(value) {
  if (typeof value !== 'string') return value;
  return value.split(MULTI_MARK).map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim() || null;
}

/** Première adresse exploitable d'une cellule à valeurs multiples. */
function firstAddress(value, isUsable) {
  if (value === null || value === undefined) return null;
  const parts = String(value).split(VALUE_SEPARATORS).flatMap((p) => p.split(/[,;]|\s\/\s/)).map((p) => p.trim()).filter(Boolean);
  return parts.find(isUsable) ?? parts[0] ?? null;
}

const usableIp = (v) => {
  const ip = normalizeIp(v);
  return Boolean(ip) && !ip.startsWith('127.') && ip !== '::1' && ip !== '0.0.0.0' && !ip.includes(':');
};

function firstValue(value) {
  if (typeof value !== 'string') return value;
  return cleanText(value.split(VALUE_SEPARATORS)[0]);
}

/** Durée de garantie en mois : « 36 mois », « 3 ans », « 36 ». GLPI note -1 pour une garantie à vie. */
function warrantyMonths(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return value < 0 ? null : value;
  const m = String(value).trim().match(/^(-?\d+)\s*(.*)$/);
  if (!m) return value;
  const n = Number(m[1]);
  if (n < 0) return null;
  return /^(an|ans|annee|annees|année|années|year|years)\b/i.test(m[2]) ? n * 12 : n;
}

/**
 * Statut GLPI (libre) -> statut et état NexIT. Retourne null s'il n'est pas reconnu.
 * Les sorties du parc (cession, don, perte, retrait, retour fournisseur) deviennent « Réformé » :
 * le libellé GLPI exact reste visible sur la fiche.
 */
function mapGlpiState(value) {
  const k = textKey(value);
  if (!k) return null;
  if (/reforme|rebut|retire|retrait|retraite|hors service|\bhs\b.*definitif|scrap|retired|decommission|recycl|perdu|vole|cession|cede|\bdon\b|retourn|detruit/.test(k)) return { statut: 'Réformé' };
  if (/panne|defectueu|\bhs\b|broken|failed|out of order/.test(k)) return { statut: 'En service', etat: 'Défectueux' };
  if (/reparation|maintenance|\bsav\b|repair/.test(k)) return { statut: 'En réparation' };
  if (/stock|reserve|disponible|available|spare|magasin/.test(k)) return { statut: 'En stock', ...(/nouveau|neuf|new/.test(k) ? { etat: 'Neuf' } : /bon etat|bon/.test(k) ? { etat: 'Bon' } : {}) };
  if (/production|service|actif|active|deployed|deploye|utilis|in use|\bprod\b/.test(k)) return { statut: 'En service' };
  return null;
}

/** Lieu qui décrit une sortie du parc plutôt qu'un emplacement (Cession, PERDU, DON ECOLE…). */
function isOutOfSite(lieu, horsSite = []) {
  const k = textKey(lieu);
  if (!k) return false;
  return horsSite.some((h) => k === h || k.startsWith(`${h} `));
}

/** Cherche une valeur hiérarchique dans une liste : chemin complet, puis dernier, puis premier niveau. */
function resolveHierarchy(value, index) {
  if (!value) return null;
  const segments = String(value).split(/\s*>\s*/).map((s) => s.trim()).filter(Boolean);
  const candidates = [value, segments[segments.length - 1], segments[0]];
  for (const c of candidates) {
    const hit = index?.get(textKey(c));
    if (hit) return hit;
  }
  return segments[segments.length - 1] ?? value;
}

/** Type GLPI -> type NexIT : choix mémorisé, liste de référence, synonyme ; sinon null (à classer). */
function resolveType(value, { objet, index, choix = {} }) {
  const k = textKey(value);
  if (!k) return GLPI_OBJECTS[objet]?.typeParDefaut ?? null;
  if (choix[k]) return index?.get(textKey(choix[k])) || choix[k];
  const known = index?.get(k);
  if (known) return known;
  const synonym = TYPE_SYNONYMS[k];
  if (synonym) return index?.get(textKey(synonym)) || synonym;
  return null;
}

/**
 * Convertit les valeurs brutes d'une ligne GLPI.
 * @param {object} raw valeurs lues, par champ
 * @param {object} opts { objet, listIndex, mapping (type -> objet GLPI), settings }
 * @returns {{ raw, glpi: {id, type, type_brut, statut_brut, lieu_brut}, notes: string[], ignores: Array<{champ, valeur, motif}> }}
 */
function translateGlpiRow(raw, { objet = null, listIndex = {}, mapping = {}, settings = {} } = {}) {
  const r = {};
  for (const [k, v] of Object.entries(raw)) r[k] = cleanGlpiValue(v);
  const notes = [];
  const ignores = [];
  const brut = { type: firstValue(r.type_equipement), statut: firstValue(r.statut), lieu: firstValue(r.site) };

  for (const k of ['num_serie', 'num_inventaire', 'num_commande', 'num_immobilisation', 'nom_hote', 'marque', 'modele', 'systeme_exploitation', 'utilisateur', 'service']) {
    if (k in r) r[k] = firstValue(r[k]);
  }
  // Code immo : « PAS DE IMMO », « 000 »… ne sont pas des codes.
  if (r.num_immobilisation && (!immoKey(r.num_immobilisation) || /^(pas|sans|aucun|neant|na|nc)\b/i.test(textKey(r.num_immobilisation) || ''))) {
    ignores.push({ champ: 'num_immobilisation', valeur: r.num_immobilisation, motif: 'pas un code immo' });
    r.num_immobilisation = null;
  }
  if ('observations' in r) r.observations = multiline(r.observations);
  if ('adresse_ip' in r) r.adresse_ip = firstAddress(r.adresse_ip, usableIp);
  if ('adresse_mac' in r) r.adresse_mac = firstAddress(r.adresse_mac, (v) => v.replace(/[^0-9a-f]/gi, '').length === 12);
  if ('garantie_mois' in r) r.garantie_mois = warrantyMonths(r.garantie_mois);

  // Valeurs de remplissage : « Rebut » ou « ANONYMOUS » ne sont ni un utilisateur ni un nom de machine.
  for (const k of ['utilisateur', 'nom_hote']) {
    if (r[k] && isPlaceholderPerson(r[k])) { ignores.push({ champ: k, valeur: r[k], motif: 'valeur générique' }); r[k] = null; }
  }

  // UUID : seulement s'il en a le format ; sinon la valeur GLPI est gardée dans les observations.
  if (r.uuid) {
    const u = uuidKey(r.uuid);
    // Dans ce GLPI, le champ UUID sert souvent à noter la date d'achat (« 12/03/2019 ») : une date
    // complète devient la date d'achat ; une année ou un mois seuls (« 2010 », « 05/2024 ») restent en
    // observation, car le jour n'est pas connu et rien n'est inventé.
    const date = !u && /^\d{1,2}[/.-]\d{1,2}[/.-](\d{2}|\d{4})$/.test(r.uuid) ? parseDate(r.uuid) : null;
    if (date && !r.date_achat && date >= '1990-01-01') {
      r.date_achat = date;
      r.uuid = null;
    } else if (!u) {
      ignores.push({ champ: 'uuid', valeur: r.uuid, motif: "pas au format d'un UUID" });
      r.observations = [r.observations, `[GLPI] Champ UUID : ${r.uuid}`].filter(Boolean).join('\n');
      r.uuid = null;
    } else r.uuid = u;
  }

  // Marque : déduite du modèle uniquement si le modèle la nomme clairement.
  if (!r.marque && r.modele) {
    const b = brandFromModel(r.modele);
    if (b) r.marque = b;
  }

  // Lieu : une sortie du parc n'est pas un site.
  let lieuGlpi = null;
  if ('site' in r) {
    const lieu = firstValue(r.site);
    if (lieu && isOutOfSite(lieu, settings.glpi_lieux_hors_site || [])) {
      lieuGlpi = lieu;
      r.site = null;
    } else {
      r.site = resolveHierarchy(lieu, listIndex.site);
    }
  }
  if ('service' in r) r.service = resolveHierarchy(r.service, listIndex.service);
  r.type_equipement = resolveType(brut.type, { objet, index: listIndex.type_equipement, choix: settings.glpi_types || {} });
  if (brut.type && !r.type_equipement) notes.push(`Type GLPI « ${brut.type} » à classer.`);

  if (r.statut) {
    const choisi = (settings.glpi_statuts || {})[textKey(r.statut)];
    const mapped = choisi || mapGlpiState(r.statut);
    if (mapped) {
      r.statut = mapped.statut;
      if (mapped.etat) r.etat = mapped.etat;
    } else {
      notes.push(`Statut GLPI « ${r.statut} » à préciser.`);
      r.statut = null;
    }
  }

  const id = Number.parseInt(String(r.glpi_id ?? '').replace(/\s/g, ''), 10);
  delete r.glpi_id;
  return {
    raw: r,
    glpi: {
      id: Number.isInteger(id) && id > 0 ? id : null,
      type: objet || mapping[r.type_equipement] || 'Computer',
      type_brut: brut.type || null,
      statut_brut: brut.statut || null,
      lieu_brut: lieuGlpi,
    },
    notes,
    ignores,
  };
}

module.exports = { GLPI_OBJECTS, TYPE_SYNONYMS, mapGlpiState, translateGlpiRow, warrantyMonths, firstAddress, resolveHierarchy, brandFromModel, isOutOfSite };
