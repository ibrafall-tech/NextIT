'use strict';
/**
 * Importation (classeur XLSX, export GLPI en CSV, SLK ou XLSX) en deux temps :
 *
 *  1. analyse()  : lecture de toutes les feuilles, reconnaissance des colonnes, contrôle
 *     des formats, rapprochement EXACT avec le parc et entre les lignes du fichier.
 *     Rien n'est écrit dans le parc : le résultat est stocké comme prévisualisation.
 *  2. confirm()  : application des actions choisies ligne par ligne, et des
 *     correspondances de valeurs GLPI choisies (types, statuts, lieux).
 *
 * Classement d'une ligne :
 *  - existant        : même identifiant GLPI qu'une fiche déjà importée (même ressource) ;
 *  - correspondance  : un identifiant exact (série, inventaire, UUID, MAC) désigne une fiche,
 *                      sans contradiction ;
 *  - conflit         : un identifiant est partagé mais un autre identifiant diffère
 *                      (jamais de fusion automatique) ;
 *  - doublon_fichier : même identifiant qu'une ligne précédente du fichier, sans contradiction ;
 *  - invalide        : ligne inexploitable (aucun identifiant ni libellé) ;
 *  - exemple         : ligne d'exemple du modèle Excel ;
 *  - nouveau         : à ajouter (`incomplet` si des champs obligatoires manquent).
 * Une fiche existante n'est modifiée que sur demande : « compléter » ne remplit que les
 * champs vides, « mettre à jour » est un choix explicite, avec les écarts affichés.
 */
const { EQUIPMENT_FIELDS, COMPUTED_COLUMNS, MAINTENANCE_FIELDS, LIST_CATEGORIES, fieldByKey } = require('../domain/fields');
const { sanitizeField, checkAnomalies } = require('../domain/validation');
const { textKey, identifierKey, cleanText } = require('../domain/normalize');
const { buildKeys, createMatcher, KIND_LABEL } = require('../domain/duplicates');
const { translateGlpiRow, mapGlpiState, resolveHierarchy, GLPI_OBJECTS } = require('../domain/glpi');
const { readWorkbook } = require('./tabularReader');
const { cellValue, displayValue } = require('./excelUtils');
const { badRequest, notFound, conflict } = require('../errors');
const { transaction } = require('../db/connection');

/** Intitulés reconnus pour chaque champ (en plus de l'intitulé exact du classeur). */
const EQUIPMENT_ALIASES = {
  glpi_id: ['id'],
  num_inventaire: ['n inventaire', 'no inventaire', 'num inventaire', 'numero inventaire', 'numero d inventaire', 'n d inventaire', 'inventaire', 'asset tag', 'code inventaire', 'inventory number', 'otherserial'],
  // GLPI : le code immo est saisi dans le champ « Usager numéro » (colonne « Usager numéro » de l'export).
  num_immobilisation: ['n d immobilisation', 'n immobilisation', 'numero d immobilisation', 'numero immobilisation', 'immobilisation', 'code immobilisation', 'immobilization number',
    'code immo', 'n immo', 'numero immo', 'immo', 'usager numero', 'numero d usager', 'n usager', 'contact num', 'contact number', 'user number'],
  type_equipement: ['type d equipement', 'type equipement', 'type', 'categorie', 'type de materiel'],
  marque: ['marque', 'fabricant', 'constructeur', 'manufacturer'],
  modele: ['modele materiel', 'modele', 'model', 'reference'],
  num_serie: ['n de serie', 'n serie', 'no de serie', 'numero de serie', 'num serie', 'serie', 'serial', 'serial number', 's n', 'sn'],
  annee_production: ['annee de production', 'annee production', 'annee de fabrication', 'annee'],
  nom_hote: ['nom d hote', 'nom hote', 'hostname', 'nom machine', 'nom du poste', 'nom', 'name'],
  adresse_ip: ['adresse ip', 'adresses ip', 'ip', 'adresse ipv4', 'ip address', 'ip addresses'],
  systeme_exploitation: ['systeme d exploitation firmware', 'systeme d exploitation', 'systeme d exploitation nom', 'operating system', 'operating system name', 'os', 'firmware', 'systeme'],
  utilisateur: ['utilisateur affecte', 'utilisateur', 'affecte a', 'usager', 'proprietaire', 'user', 'alternate username', 'contact'],
  service: ['service', 'departement', 'direction service', 'groupe', 'group'],
  site: ['site localisation', 'site', 'localisation', 'lieu', 'emplacement', 'location'],
  date_achat: ['date d achat', 'date achat', 'achat', 'date d acquisition', 'date of purchase', 'purchase date'],
  garantie_mois: ['garantie mois', 'garantie', 'duree de garantie', 'duree garantie mois', 'warranty duration'],
  etat: ['etat'],
  statut: ['statut', 'status'],
  observations: ['observations', 'observation', 'commentaire', 'commentaires', 'comments', 'remarques', 'notes'],
  adresse_mac: ['adresse mac', 'adresses mac', 'mac', 'adresse physique', 'mac address'],
  uuid: ['uuid', 'uuid source', 'identifiant uuid'],
  nb_ports: ['nombre de ports', 'nb ports', 'ports'],
  num_commande: ['n de commande', 'n commande', 'no de commande', 'numero de commande', 'num commande', 'bon de commande', 'n bon de commande', 'order number', 'purchase order'],
};

const COMPUTED_ALIASES = {
  fin_garantie: ['fin de garantie auto', 'fin de garantie'],
  statut_garantie: ['statut garantie auto', 'statut garantie'],
  age_annees: ['age en annees auto', 'age en annees', 'age'],
  derniere_maintenance: ['derniere maintenance auto', 'derniere maintenance'],
};

const MAINTENANCE_ALIASES = {
  num_inventaire: EQUIPMENT_ALIASES.num_inventaire,
  equipement_auto: ['equipement auto'],
  date_intervention: ["date d intervention", 'date intervention', 'date'],
  type_intervention: ["type d intervention", 'type intervention'],
  description: ['description', 'libelle'],
  technicien: ['technicien', 'intervenant', 'prestataire'],
  statut: ['statut', 'etat intervention'],
};

const LIST_SHEET_ALIASES = {
  type_equipement: ['types d equipement'],
  service: ['services'],
  site: ['sites localisations', 'sites'],
  type_intervention: ['types d intervention'],
};

function aliasIndex(aliases, defs) {
  const idx = new Map();
  for (const [key, list] of Object.entries(aliases)) {
    const def = defs.find((d) => d.key === key);
    for (const a of [def ? textKey(def.excel) : null, ...list]) if (a && !idx.has(a)) idx.set(a, key);
  }
  return idx;
}

const EQ_INDEX = aliasIndex(EQUIPMENT_ALIASES, EQUIPMENT_FIELDS);
const COMP_INDEX = aliasIndex(COMPUTED_ALIASES, COMPUTED_COLUMNS);
const MAINT_INDEX = aliasIndex(MAINTENANCE_ALIASES, MAINTENANCE_FIELDS);
const LIST_INDEX = aliasIndex(LIST_SHEET_ALIASES, []);

/** Colonnes propres à GLPI : leur présence indique un export GLPI. */
const GLPI_MARKERS = new Set(['id', 'entite', 'entity', 'derniere modification', 'last update', 'date de creation', 'creation date']);
/** Champs reconnus par la fin de l'intitulé GLPI : « Ports réseau - Adresse MAC ». */
const TAIL_FIELDS = new Set(['adresse_ip', 'adresse_mac', 'date_achat', 'garantie_mois', 'num_immobilisation']);
/** Champs pouvant être alimentés par plusieurs colonnes : la première renseignée l'emporte. */
const MULTI_FIELDS = new Set(['utilisateur', 'adresse_ip', 'adresse_mac']);

const MAX_HEADER_SCAN = 15;
const MAX_ROWS = 20000;

/** Repère la ligne d'en-tête d'une feuille et associe chaque colonne à un champ. */
function detectHeader(ws) {
  let best = null;
  const lastRow = Math.min(ws.rowCount, MAX_HEADER_SCAN);
  for (let r = 1; r <= lastRow; r++) {
    const row = ws.getRow(r);
    const cells = [];
    row.eachCell({ includeEmpty: false }, (cell, col) => {
      const text = cleanText(displayValue(cellValue(cell)));
      if (text) cells.push({ col, text, key: textKey(text), tail: textKey(text.split(' - ').pop()) });
    });
    if (cells.length < 2) continue;
    for (const kind of ['inventaire', 'maintenance', 'listes']) {
      const index = kind === 'inventaire' ? EQ_INDEX : kind === 'maintenance' ? MAINT_INDEX : LIST_INDEX;
      const used = new Set();
      const mapping = [];
      for (const c of cells) {
        let field = index.get(c.key);
        if (!field && kind === 'inventaire' && TAIL_FIELDS.has(index.get(c.tail))) field = index.get(c.tail);
        if (field && (!used.has(field) || MULTI_FIELDS.has(field))) { used.add(field); mapping.push({ col: c.col, entete: c.text, champ: field }); }
      }
      let score = mapping.length;
      if (kind === 'maintenance' && !used.has('date_intervention') && !used.has('type_intervention')) score = 0;
      if (kind === 'inventaire' && !['num_inventaire', 'num_serie', 'nom_hote', 'modele'].some((k) => used.has(k))) score = 0;
      if (kind === 'listes') score = score >= 2 ? score : 0;
      const minimum = kind === 'listes' ? 2 : 3;
      if (score >= minimum && (!best || score > best.score)) {
        best = { kind, row: r, score, mapping, cells, glpi: kind === 'inventaire' && cells.some((c) => GLPI_MARKERS.has(c.key)) };
      }
    }
  }
  return best;
}

const fieldLabel = (champ) => (champ === 'glpi_id' ? 'Identifiant source GLPI' : (fieldByKey[champ] || MAINTENANCE_FIELDS.find((f) => f.key === champ) || {}).label || champ);

function describeColumns(header) {
  const mappedCols = new Set(header.mapping.map((m) => m.col));
  const calculees = [];
  const inconnues = [];
  for (const c of header.cells) {
    if (mappedCols.has(c.col)) continue;
    if (header.kind === 'listes') continue; // listes fixes ou paramètres : non importés
    if (header.kind === 'inventaire' && COMP_INDEX.has(c.key)) calculees.push(c.text);
    else if (header.kind === 'maintenance' && MAINT_INDEX.get(c.key) === 'equipement_auto') calculees.push(c.text);
    else inconnues.push(c.text);
  }
  const mapping = header.mapping.filter((m) => m.champ !== 'equipement_auto');
  let manquantes = [];
  if (header.kind === 'inventaire') {
    const present = new Set(mapping.map((m) => m.champ));
    manquantes = (header.glpi ? EQUIPMENT_FIELDS.filter((f) => ['service', 'marque', 'num_inventaire', 'site'].includes(f.key)) : EQUIPMENT_FIELDS.filter((f) => !f.extension))
      .filter((f) => !present.has(f.key)).map((f) => (header.glpi ? f.label : f.excel));
  } else if (header.kind === 'maintenance') {
    const present = new Set(mapping.map((m) => m.champ));
    manquantes = MAINTENANCE_FIELDS.filter((f) => !present.has(f.key)).map((f) => f.excel);
  }
  return { reconnues: mapping.map((m) => ({ ...m, libelle: fieldLabel(m.champ) })), calculees, inconnues, manquantes };
}

function readRows(ws, header, sourceLines) {
  const rows = [];
  for (let r = header.row + 1; r <= ws.rowCount && rows.length < MAX_ROWS; r++) {
    const row = ws.getRow(r);
    const raw = {};
    let filled = false;
    for (const m of header.mapping) {
      if (m.champ === 'equipement_auto') continue;
      const v = cellValue(row.getCell(m.col));
      const empty = v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
      if (raw[m.champ] === undefined || raw[m.champ] === null) raw[m.champ] = empty ? null : v;
      if (!empty && m.champ !== 'glpi_id') filled = true;
    }
    // Numéro de ligne réel du fichier (un commentaire sur plusieurs lignes décale la numérotation).
    if (filled) rows.push({ ligne: sourceLines ? sourceLines[r - 1] : r, raw });
  }
  return rows;
}

const ACTIONS_LABELS = {
  ajouter: 'Ajouter',
  ajouter_corriger: 'Ajouter sans les valeurs invalides',
  completer: 'Relier et compléter (champs vides uniquement)',
  mettre_a_jour: 'Mettre à jour avec ce fichier',
  ignorer: 'Ignorer',
};

const ficheSummary = (e) => e && { num_inventaire: e.num_inventaire, marque: e.marque, modele: e.modele, num_serie: e.num_serie, nom_hote: e.nom_hote, utilisateur: e.utilisateur, glpi_id: e.glpi_id };
const labels = (kinds) => kinds.map((k) => KIND_LABEL[k]);

function createImportService({ db, repos, reference, analysis, state }) {
  async function load(buffer, fichier) {
    try {
      return await readWorkbook(buffer, fichier);
    } catch {
      throw badRequest("Le fichier n'a pas pu être lu : vérifiez qu'il s'agit d'un classeur .xlsx, d'un .csv ou d'un .slk valide (les anciens fichiers .xls doivent être réenregistrés au format .xlsx).");
    }
  }

  /** Écarts entre une fiche existante et les valeurs du fichier. */
  function compareWith(e, valeurs) {
    const completables = [];
    const conflits = [];
    // Les notes ajoutées par NexIT ([GLPI] …, [Import] …) ne sont pas des écarts.
    const comparable = (k, v) => {
      let s = String(v);
      if (k === 'observations') s = s.split('\n').filter((l) => !/^\[(GLPI|Import)\]/.test(l.trim())).join('\n');
      return s.replace(/\s+/g, ' ').trim().toLowerCase();
    };
    for (const def of EQUIPMENT_FIELDS) {
      const v = valeurs[def.key];
      if (v === null || v === undefined) continue;
      const cur = e[def.key];
      if (cur === null || cur === undefined || cur === '') completables.push({ champ: def.key, libelle: def.label, valeur: v });
      else if (comparable(def.key, cur) !== comparable(def.key, v)) conflits.push({ champ: def.key, libelle: def.label, base: cur, fichier: v });
    }
    return { completables, conflits };
  }

  function analyseInventoryRows(sheetName, rows, ctx, env) {
    const { existingMatcher, existingById, fileMatcher, fileLines, newListValues, offset, isGlpi, objet, byGlpi, seenIds, glpiValues } = env;
    const out = [];
    for (const { ligne, raw: sourceRaw } of rows) {
      let raw = sourceRaw;
      let glpi = null;
      let notes = [];
      let ignores = [];
      if (isGlpi) {
        ({ raw, glpi, notes, ignores } = translateGlpiRow(sourceRaw, { objet, listIndex: ctx.listIndex, mapping: ctx.settings.glpi_correspondance, settings: ctx.settings }));
        glpiValues.add(glpi, raw, ignores);
      }
      const valeurs = {};
      const erreurs = [];
      for (const def of EQUIPMENT_FIELDS) {
        if (!(def.key in raw)) continue;
        const r = sanitizeField(def, raw[def.key], ctx.listIndex);
        if (r.error) erreurs.push({ field: def.key, message: r.error, valeur: displayValue(raw[def.key]) });
        else valeurs[def.key] = r.value;
      }
      const anomalies = checkAnomalies(valeurs, { listIndex: ctx.listIndex, requiredFields: ctx.requiredFor(valeurs.type_equipement) });
      for (const a of anomalies) {
        if (a.code !== 'hors_liste') continue;
        const cat = fieldByKey[a.field].liste;
        const cats = LIST_CATEGORIES.find((c) => c.key === cat);
        // Les lieux d'un export GLPI sont traités à part (sites ou sorties du parc).
        if (cats && !cats.fixe && !(isGlpi && cat === 'site')) newListValues.set(`${cat}|${valeurs[a.field]}`, { categorie: cat, valeur: valeurs[a.field] });
      }

      const keys = buildKeys({ id: -1, ...valeurs, glpi_id: glpi?.id, glpi_type: glpi?.type });
      const matchesDb = existingMatcher.find(keys, { ignore: ['glpi'] }).map((m) => ({
        id: m.id, partages: labels(m.partages), contradictions: labels(m.contradictions), fiche: ficheSummary(existingById.get(m.id)),
      }));
      const matchesFile = fileMatcher.find(keys, { ignore: ['glpi'] }).map((m) => ({
        index: m.id, ligne: fileLines.get(m.id), partages: labels(m.partages), contradictions: labels(m.contradictions),
      }));
      const linked = keys.glpi ? byGlpi.get(keys.glpi) : null;
      const identifiable = Boolean(glpi?.id || ['num_serie', 'num_inventaire', 'nom_hote', 'modele', 'uuid', 'adresse_mac'].some((k) => valeurs[k]));

      const index = out.length + offset;
      let statut = 'nouveau';
      let actionDefaut = 'ajouter';
      let actions = ['ajouter', 'ignorer'];
      let motif = null;
      let completables = [];
      let conflits = [];
      let cibleId = null;

      if (!identifiable) {
        statut = 'invalide';
        actionDefaut = 'ignorer';
        actions = ['ignorer'];
        motif = 'Ligne inexploitable : aucun identifiant ni libellé';
      } else if (linked) {
        // Même identifiant GLPI : c'est la même ressource, déjà importée.
        statut = 'existant';
        cibleId = linked.id;
        seenIds.add(linked.id);
        ({ completables, conflits } = compareWith(existingById.get(linked.id), valeurs));
        actionDefaut = 'completer';
        actions = conflits.length ? ['completer', 'mettre_a_jour', 'ignorer'] : ['completer', 'ignorer'];
        motif = conflits.length ? `Déjà importée (identifiant GLPI ${glpi.id}), ${conflits.length} écart(s)` : `Déjà importée (identifiant GLPI ${glpi.id}), identique`;
      } else if (matchesDb.length) {
        const sans = matchesDb.filter((m) => !m.contradictions.length);
        const target = sans.length === 1 && matchesDb.length === 1 ? existingById.get(sans[0].id) : null;
        const autreGlpi = target && isGlpi && glpi?.id && target.glpi_id && target.glpi_id !== glpi.id;
        if (target && !autreGlpi) {
          statut = 'correspondance';
          cibleId = target.id;
          seenIds.add(target.id);
          ({ completables, conflits } = compareWith(target, valeurs));
          actionDefaut = isGlpi ? 'completer' : 'ignorer';
          actions = ['completer', 'mettre_a_jour', 'ajouter', 'ignorer'];
          motif = `Même ${matchesDb[0].partages.join(', ')} que ${target.num_inventaire || `la fiche ${target.id}`}`;
        } else {
          statut = 'conflit';
          // Un N° d'inventaire partagé avec des N° de série différents : équipements distincts.
          const inventaireSeul = matchesDb.every((m) => m.partages.length === 1 && m.partages[0] === KIND_LABEL.inventaire);
          actionDefaut = inventaireSeul || autreGlpi ? 'ajouter' : 'ignorer';
          actions = matchesDb.length === 1 ? ['ajouter', 'ignorer', 'completer'] : ['ajouter', 'ignorer'];
          if (matchesDb.length === 1) cibleId = matchesDb[0].id;
          motif = autreGlpi
            ? `Même ${matchesDb[0].partages.join(', ')} qu'une fiche reliée à un autre identifiant GLPI : la même machine figure deux fois dans GLPI`
            : `Identifiant partagé avec ${matchesDb.length} fiche(s), mais ${[...new Set(matchesDb.flatMap((m) => m.contradictions))].join(', ') || 'autre identifiant'} différent(s)`;
        }
      } else if (matchesFile.length) {
        const sans = matchesFile.filter((m) => !m.contradictions.length);
        if (sans.length) {
          statut = 'doublon_fichier';
          // Deux enregistrements GLPI distincts pour la même machine : les deux sont repris et signalés.
          actionDefaut = isGlpi && glpi?.id ? 'ajouter' : 'ignorer';
          motif = `Même ${sans[0].partages.join(', ')} que la ligne ${sans[0].ligne}${isGlpi ? ' : doublon exact dans GLPI' : ''}`;
        } else {
          statut = 'conflit';
          actionDefaut = 'ajouter';
          motif = `${matchesFile[0].partages.join(', ')} partagé avec la ligne ${matchesFile[0].ligne}, mais ${matchesFile[0].contradictions.join(', ')} différent(s)`;
        }
      } else if (anomalies.some((a) => a.code === 'ligne_exemple')) {
        statut = 'exemple';
        actionDefaut = 'ignorer';
        motif = "Ligne d'exemple du modèle Excel";
      }

      // Des valeurs au mauvais format n'empêchent pas l'ajout : elles sont retirées et notées.
      if (erreurs.length && actions.includes('ajouter')) {
        actions = actions.map((a) => (a === 'ajouter' ? 'ajouter_corriger' : a));
        if (actionDefaut === 'ajouter') actionDefaut = 'ajouter_corriger';
      }

      out.push({
        index, feuille: sheetName, ligne, valeurs,
        brutes: Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, displayValue(v)])),
        erreurs, anomalies, incomplet: anomalies.some((a) => a.code === 'champ_obligatoire'),
        correspondances: matchesDb, correspondances_fichier: matchesFile,
        statut, motif, action_defaut: actionDefaut, actions_possibles: actions, completables, conflits,
        cible_id: cibleId, glpi, notes,
      });
      fileMatcher.add({ ...keys, id: index });
      fileLines.set(index, ligne);
    }
    return out;
  }

  /** Valeurs GLPI rencontrées : base des correspondances contrôlables de l'aperçu. */
  function createGlpiValues(ctx) {
    const types = new Map();
    const statuts = new Map();
    const lieux = new Map();
    const ignores = new Map();
    const siteIndex = ctx.listIndex.site;
    return {
      add(glpi, raw, ign) {
        if (glpi.type_brut) {
          const k = textKey(glpi.type_brut);
          if (!types.has(k)) types.set(k, { brut: glpi.type_brut, cle: k, nombre: 0, type: raw.type_equipement || null, memorise: Boolean(ctx.settings.glpi_types?.[k]) });
          types.get(k).nombre++;
        }
        if (glpi.statut_brut) {
          const k = textKey(glpi.statut_brut);
          if (!statuts.has(k)) {
            const choisi = ctx.settings.glpi_statuts?.[k];
            const m = choisi || mapGlpiState(glpi.statut_brut);
            statuts.set(k, { brut: glpi.statut_brut, cle: k, nombre: 0, statut: m?.statut || null, etat: m?.etat || null, memorise: Boolean(choisi) });
          }
          statuts.get(k).nombre++;
        }
        // Lieux : ceux qui ne sont pas encore des sites, et ceux reconnus comme sorties du parc.
        const lieu = glpi.lieu_brut || raw.site;
        if (lieu && (glpi.lieu_brut || !siteIndex?.has(textKey(lieu)))) {
          const k = textKey(lieu);
          if (!lieux.has(k)) lieux.set(k, { brut: lieu, cle: k, nombre: 0, choix: glpi.lieu_brut ? 'hors_site' : 'site' });
          lieux.get(k).nombre++;
        }
        for (const i of ign) {
          if (!ignores.has(i.champ)) ignores.set(i.champ, { champ: i.champ, libelle: fieldByKey[i.champ]?.label || i.champ, motif: i.motif, nombre: 0, exemples: new Set() });
          const x = ignores.get(i.champ);
          x.nombre++;
          if (x.exemples.size < 6) x.exemples.add(i.valeur);
        }
      },
      result() {
        const byCount = (a, b) => b.nombre - a.nombre;
        return {
          types: [...types.values()].sort(byCount),
          statuts: [...statuts.values()].sort(byCount),
          lieux: [...lieux.values()].sort(byCount),
          ignores: [...ignores.values()].map((x) => ({ ...x, exemples: [...x.exemples] })),
        };
      },
    };
  }

  function analyseMaintenanceRows(sheetName, rows, ctx, inventoryRows) {
    const allEquip = repos.equipments.all();
    const dbByInv = new Map();
    for (const e of allEquip) {
      const k = identifierKey(e.num_inventaire);
      if (k && !dbByInv.has(k)) dbByInv.set(k, e);
    }
    const fileByInv = new Map();
    for (const r of inventoryRows) {
      const k = identifierKey(r.valeurs.num_inventaire);
      if (k && !fileByInv.has(k)) fileByInv.set(k, r);
    }
    return rows.map(({ ligne, raw }, i) => {
      const valeurs = {};
      const erreurs = [];
      for (const def of MAINTENANCE_FIELDS) {
        if (!(def.key in raw)) continue;
        const r = sanitizeField(def, raw[def.key], ctx.listIndex);
        if (r.error) erreurs.push({ field: def.key, message: r.error, valeur: displayValue(raw[def.key]) });
        else valeurs[def.key] = r.value;
      }
      const invKey = identifierKey(valeurs.num_inventaire);
      const enBase = invKey ? dbByInv.get(invKey) : null;
      const dansFichier = invKey ? fileByInv.get(invKey) : null;
      let statut = 'nouveau';
      let motif = null;
      if (erreurs.length) { statut = 'invalide'; motif = 'Valeurs au format invalide'; }
      else if (!valeurs.date_intervention) { statut = 'invalide'; motif = "Date d'intervention absente"; }
      else if (!enBase && !dansFichier) { statut = 'inconnu'; motif = "N° d'inventaire inconnu (ni dans l'inventaire, ni dans le fichier)"; }
      else if (enBase && repos.maintenances.exists({ ...valeurs, equipement_id: enBase.id })) { statut = 'existant'; motif = 'Intervention déjà enregistrée'; }
      else if (/\bexemple\b/i.test(valeurs.description || '')) { statut = 'exemple'; motif = "Ligne d'exemple du modèle Excel"; }
      return {
        index: i, feuille: sheetName, ligne, valeurs, erreurs,
        brutes: Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, displayValue(v)])),
        equipement_id: enBase ? enBase.id : null,
        ligne_inventaire: dansFichier ? dansFichier.index : null,
        statut, motif, action_defaut: statut === 'nouveau' ? 'ajouter' : 'ignorer',
        actions_possibles: ['nouveau', 'exemple'].includes(statut) ? ['ajouter', 'ignorer'] : ['ignorer'],
      };
    });
  }

  function analyseListSheet(ws, header, ctx) {
    const out = [];
    for (let r = header.row + 1; r <= Math.min(ws.rowCount, header.row + 200); r++) {
      const row = ws.getRow(r);
      for (const m of header.mapping) {
        const v = cleanText(displayValue(cellValue(row.getCell(m.col))));
        if (!v) continue;
        if (!ctx.listIndex[m.champ]?.has(textKey(v))) out.push({ categorie: m.champ, valeur: v });
      }
    }
    return out;
  }

  async function analyse(buffer, fichier, auteur, { objet = null } = {}) {
    if (!buffer || buffer.length === 0) throw badRequest('Le fichier est vide.');
    if (objet && !GLPI_OBJECTS[objet]) throw badRequest("Type d'objet GLPI inconnu.");
    const wb = await load(buffer, fichier);
    const ctx = reference.context({ fresh: true });
    const existing = repos.equipments.all();
    const existingMatcher = createMatcher(existing.map(buildKeys));
    const existingById = new Map(existing.map((e) => [e.id, e]));
    const byGlpi = new Map(existing.filter((e) => e.glpi_id).map((e) => [buildKeys(e).glpi, e]));
    const seenIds = new Set();
    const feuilles = [];
    let lignes = [];
    const maintenanceSheets = [];
    const newListValues = new Map();
    const fileMatcher = createMatcher();
    const fileLines = new Map();
    const glpiValues = createGlpiValues(ctx);
    let isGlpiFile = false;
    let objetUtilise = objet;

    wb.eachSheet((ws) => {
      const header = detectHeader(ws);
      if (!header) {
        feuilles.push({ nom: ws.name, type: 'ignoree', motif: "Aucune ligne d'en-tête reconnue (feuille d'aide, de calcul ou vide)." });
        return;
      }
      // Export GLPI : la colonne « Numéro d'inventaire » porte ici le N° de bon de commande (réglage GLPI).
      if (header.kind === 'inventaire' && header.glpi && ctx.settings.glpi_colonne_inventaire !== 'num_inventaire') {
        const dejaCommande = header.mapping.some((m) => m.champ === 'num_commande');
        header.mapping = header.mapping.filter((m) => !(m.champ === 'num_inventaire' && dejaCommande))
          .map((m) => (m.champ === 'num_inventaire' ? { ...m, champ: 'num_commande' } : m));
      }
      const colonnes = describeColumns(header);
      if (header.kind === 'listes') {
        const values = analyseListSheet(ws, header, ctx);
        values.forEach((v) => newListValues.set(`${v.categorie}|${v.valeur}`, v));
        feuilles.push({ nom: ws.name, type: 'listes', ligne_entete: header.row, colonnes, nb_lignes: values.length });
        return;
      }
      const rows = readRows(ws, header, wb.sourceLines);
      feuilles.push({ nom: ws.name, type: header.kind, ligne_entete: header.row, colonnes, nb_lignes: rows.length });
      if (header.kind === 'inventaire') {
        isGlpiFile = isGlpiFile || header.glpi;
        // Un export GLPI d'ordinateurs se reconnaît à sa colonne « Système d'exploitation ».
        if (header.glpi && !objetUtilise && header.mapping.some((m) => m.champ === 'systeme_exploitation')) objetUtilise = 'Computer';
        lignes = lignes.concat(analyseInventoryRows(ws.name, rows, ctx, {
          existingMatcher, existingById, fileMatcher, fileLines, newListValues, offset: lignes.length, isGlpi: header.glpi, objet: objetUtilise, byGlpi, seenIds, glpiValues,
        }));
      } else {
        maintenanceSheets.push({ ws, rows });
      }
    });

    if (!feuilles.some((f) => f.type === 'inventaire' || f.type === 'maintenance')) {
      throw badRequest("Aucune liste d'équipements reconnue dans ce fichier. La ligne d'en-tête doit contenir des colonnes comme « N° inventaire », « N° de série », « Marque », « Modèle ».", { feuilles });
    }

    let maintenances = [];
    for (const { ws, rows } of maintenanceSheets) {
      maintenances = maintenances.concat(analyseMaintenanceRows(ws.name, rows, ctx, lignes).map((m, i) => ({ ...m, index: maintenances.length + i })));
    }

    const count = (s) => lignes.filter((l) => l.statut === s).length;
    // Fiches déjà reliées à GLPI, de mêmes types d'objets, mais absentes de ce fichier
    const typesVus = new Set(lignes.map((l) => l.glpi?.type).filter(Boolean));
    const absents = isGlpiFile
      ? existing.filter((e) => e.glpi_id && typesVus.has(e.glpi_type || 'Computer') && !seenIds.has(e.id)).map((e) => ({ id: e.id, num_inventaire: e.num_inventaire, marque: e.marque, modele: e.modele }))
      : [];
    const result = {
      fichier,
      format: isGlpiFile ? 'glpi' : 'classeur',
      objet_glpi: isGlpiFile ? objetUtilise || null : null,
      lecture: wb.lecture || null,
      absents_glpi: absents.slice(0, 200),
      feuilles,
      lignes,
      maintenances,
      listes_nouvelles: [...newListValues.values()],
      valeurs_glpi: isGlpiFile ? glpiValues.result() : null,
      actions_libelles: ACTIONS_LABELS,
      resume: {
        lignes: lignes.length,
        nouveau: count('nouveau'),
        a_completer: lignes.filter((l) => l.statut === 'nouveau' && l.incomplet).length,
        existant: count('existant'),
        correspondance: count('correspondance'),
        doublon_fichier: count('doublon_fichier'),
        conflit: count('conflit'),
        invalide: count('invalide'),
        exemple: count('exemple'),
        valeurs_invalides: lignes.filter((l) => l.erreurs.length).length,
        ecarts_glpi: lignes.filter((l) => (l.statut === 'existant' || l.statut === 'correspondance') && l.conflits.length).length,
        absents_glpi: absents.length,
        maintenances: maintenances.length,
        maintenances_importables: maintenances.filter((m) => m.statut === 'nouveau').length,
      },
    };
    const id = repos.imports.create(fichier, result, auteur);
    return { id, statut: 'analyse', ...result };
  }

  function get(id) {
    const imp = repos.imports.get(Number(id));
    if (!imp) throw notFound('Import');
    return { id: imp.id, statut: imp.statut, fichier: imp.fichier, created_at: imp.created_at, confirmed_at: imp.confirmed_at, bilan: imp.bilan, ...(imp.statut === 'analyse' ? imp.analyse : { resume: imp.analyse?.resume, feuilles: imp.analyse?.feuilles }) };
  }

  /**
   * Correspondances GLPI choisies dans l'aperçu, appliquées aux valeurs d'une ligne.
   * @param {object} corr { types: {cle: type|''}, statuts: {cle: {statut, etat}|''}, lieux: {cle: 'site'|'hors_site'} }
   */
  function applyGlpiChoices(l, valeurs, corr, ctx) {
    const extra = {};
    if (!l.glpi) return extra;
    const tk = textKey(l.glpi.type_brut);
    if (tk && corr.types && tk in corr.types) valeurs.type_equipement = corr.types[tk] || null;
    const sk = textKey(l.glpi.statut_brut);
    if (sk && corr.statuts && sk in corr.statuts) {
      const c = corr.statuts[sk];
      valeurs.statut = c?.statut || null;
      if (c?.etat) valeurs.etat = c.etat;
    }
    const lieu = l.glpi.lieu_brut || l.valeurs.site || null;
    const lk = textKey(lieu);
    const choix = lk && corr.lieux ? corr.lieux[lk] : undefined;
    if (choix === 'hors_site' || (choix === undefined && l.glpi.lieu_brut)) {
      valeurs.site = null;
      extra.glpi_lieu = lieu;
    } else if (choix === 'site' && lieu) {
      valeurs.site = resolveHierarchy(lieu, ctx.listIndex.site);
    }
    if (l.glpi.statut_brut) extra.glpi_statut = l.glpi.statut_brut;
    return extra;
  }

  /**
   * @param {object} choix { actions: {index: action}, actions_maintenance: {index: action}, listes: [{categorie, valeur}],
   *                         correspondances: { types, statuts, lieux } }
   */
  function confirm(id, choix = {}, auteur = null) {
    const imp = repos.imports.get(Number(id));
    if (!imp) throw notFound('Import');
    if (imp.statut !== 'analyse') throw conflict('Cet import a déjà été confirmé ou annulé.');
    const an = imp.analyse;
    const actions = choix.actions || {};
    const actionsMaint = choix.actions_maintenance || {};
    const listes = Array.isArray(choix.listes) ? choix.listes : [];
    const corr = choix.correspondances || {};

    const bilan = {
      lignes_traitees: an.lignes.length, ajoutees: 0, completees: 0, mises_a_jour: 0, liees: 0, inchangees: 0, ignorees: 0, a_corriger: 0, a_verifier: 0,
      maintenances: { traitees: an.maintenances.length, ajoutees: 0, ignorees: 0 },
      listes_ajoutees: [], details_ignorees: [], champs_completes: 0, correspondances_memorisees: 0,
    };
    const createdIds = [];

    transaction(db, () => {
      // 1. Valeurs de listes acceptées par l'utilisateur
      const addList = (categorie, valeurRaw) => {
        const cat = LIST_CATEGORIES.find((c) => c.key === categorie);
        const valeur = cleanText(valeurRaw);
        if (!cat || cat.fixe || !valeur) return;
        if (repos.lists.find(categorie, valeur)) return;
        repos.lists.insert(categorie, valeur);
        if (categorie === 'type_equipement') reference.ensureTypeConfig(valeur);
        bilan.listes_ajoutees.push({ categorie: cat.label, valeur });
      };
      for (const l of listes) {
        if (!an.listes_nouvelles.some((n) => n.categorie === l.categorie && n.valeur === cleanText(l.valeur))) continue;
        addList(l.categorie, l.valeur);
      }
      // Lieux GLPI retenus comme sites
      if (an.valeurs_glpi) {
        for (const lieu of an.valeurs_glpi.lieux) {
          const c = corr.lieux?.[lieu.cle] ?? lieu.choix;
          if (c === 'site') addList('site', resolveHierarchy(lieu.brut, null));
        }
      }

      // 2. Correspondances GLPI mémorisées pour les prochains imports
      if (an.valeurs_glpi) {
        const ctx0 = reference.context({ fresh: true });
        const glpiTypes = { ...(ctx0.settings.glpi_types || {}) };
        for (const [k, v] of Object.entries(corr.types || {})) {
          if (v && (ctx0.lists.type_equipement || []).includes(v)) { glpiTypes[k] = v; bilan.correspondances_memorisees++; }
        }
        const glpiStatuts = { ...(ctx0.settings.glpi_statuts || {}) };
        for (const [k, v] of Object.entries(corr.statuts || {})) {
          if (v?.statut && (ctx0.lists.statut || []).includes(v.statut)) { glpiStatuts[k] = { statut: v.statut, ...(v.etat ? { etat: v.etat } : {}) }; bilan.correspondances_memorisees++; }
        }
        const horsSite = new Set(ctx0.settings.glpi_lieux_hors_site || []);
        for (const [k, v] of Object.entries(corr.lieux || {})) {
          if (v === 'hors_site') horsSite.add(k);
          else if (v === 'site') horsSite.delete(k);
        }
        repos.settings.set('glpi_types', glpiTypes);
        repos.settings.set('glpi_statuts', glpiStatuts);
        repos.settings.set('glpi_lieux_hors_site', [...horsSite]);
      }
      const ctxAfter = reference.context({ fresh: true });

      // 3. Lignes d'inventaire
      const createdByIndex = new Map();
      for (const l of an.lignes) {
        const action = actions[l.index] ?? l.action_defaut;
        if (!l.actions_possibles.includes(action) || action === 'ignorer') {
          bilan.ignorees++;
          bilan.details_ignorees.push({ feuille: l.feuille, ligne: l.ligne, motif: l.motif || 'Ignorée par l\'utilisateur' });
          continue;
        }
        const ref = `${l.feuille}!${l.ligne}`;
        const brutes = { ...l.valeurs };
        const extra = applyGlpiChoices(l, brutes, corr, ctxAfter);
        // Les valeurs sont revalidées avec les listes à jour (orthographe officielle).
        const valeurs = {};
        for (const [k, v] of Object.entries(brutes)) {
          if (!fieldByKey[k]) continue;
          const r = sanitizeField(fieldByKey[k], v, ctxAfter.listIndex);
          valeurs[k] = r.error ? v : r.value;
        }
        const glpiValues = l.glpi?.id ? { glpi_id: l.glpi.id, glpi_type: l.glpi.type, glpi_sync_at: new Date().toISOString(), ...extra } : extra;
        if (action === 'completer' || action === 'mettre_a_jour') {
          const target = repos.equipments.get(l.cible_id);
          if (!target || target.archive) {
            bilan.ignorees++;
            bilan.details_ignorees.push({ feuille: l.feuille, ligne: l.ligne, motif: 'Fiche existante introuvable au moment de la confirmation' });
            continue;
          }
          const fill = {};
          const changements = [];
          for (const [k, v] of Object.entries(valeurs)) {
            if (v === null || v === undefined) continue;
            const empty = target[k] === null || target[k] === undefined || target[k] === '';
            if (empty || (action === 'mettre_a_jour' && String(target[k]) !== String(v))) {
              fill[k] = v;
              changements.push({ champ: k, libelle: fieldByKey[k].label, avant: target[k] ?? null, apres: v });
            }
          }
          // Un lien vers un autre identifiant GLPI n'est jamais remplacé en silence.
          const link = target.glpi_id && l.glpi?.id && target.glpi_id !== l.glpi.id ? extra : glpiValues;
          createdByIndex.set(l.index, target.id);
          const linking = Boolean(link.glpi_id && !target.glpi_id);
          const metaChanged = Object.entries(link).some(([k, v]) => k !== 'glpi_sync_at' && v !== undefined && (target[k] ?? null) !== (v ?? null));
          if (changements.length === 0 && !linking && !metaChanged) {
            bilan.inchangees++;
            continue;
          }
          if (changements.length && (target.statut_verification === 'valide' || target.statut_verification === 'pret_export')) fill.statut_verification = 'en_cours';
          repos.equipments.update(target.id, { ...fill, ...link });
          if (linking) bilan.liees++;
          if (changements.length) {
            repos.history.add({
              equipement_id: target.id, action: 'import',
              resume: `Fiche ${action === 'mettre_a_jour' ? 'mise à jour' : 'complétée'} par l'import « ${an.fichier} » (ligne ${l.ligne}) : ${changements.map((c) => c.libelle).join(', ')}`,
              details: { import_id: imp.id, changements }, auteur,
            });
            if (action === 'mettre_a_jour') bilan.mises_a_jour++;
            else bilan.completees++;
            bilan.champs_completes += changements.length;
          }
          continue;
        }
        let statut = 'a_verifier';
        if (action === 'ajouter_corriger' && l.erreurs.length) {
          statut = 'a_corriger';
          const origin = l.erreurs.map((e) => `${fieldByKey[e.field].label} = « ${e.valeur} »`).join(' ; ');
          valeurs.observations = [valeurs.observations, `[Import] Valeurs invalides retirées : ${origin}`].filter(Boolean).join('\n');
          bilan.a_corriger++;
        }
        const created = repos.equipments.insert({ ...valeurs, ...glpiValues, statut_verification: statut, source: an.format === 'glpi' ? 'glpi' : 'import', import_id: imp.id, import_ligne: ref });
        repos.history.add({
          equipement_id: created.id, action: 'creation',
          resume: `Création par l'import « ${an.fichier} » (ligne ${l.ligne})${statut === 'a_corriger' ? ' — valeurs invalides retirées' : ''}`,
          details: { import_id: imp.id }, auteur,
        });
        createdIds.push(created.id);
        createdByIndex.set(l.index, created.id);
        bilan.ajoutees++;
      }

      // 4. Interventions de maintenance
      for (const m of an.maintenances) {
        const action = actionsMaint[m.index] ?? m.action_defaut;
        if (action !== 'ajouter' || !m.actions_possibles.includes('ajouter')) { bilan.maintenances.ignorees++; continue; }
        const equipementId = m.equipement_id ?? (m.ligne_inventaire !== null ? createdByIndex.get(m.ligne_inventaire) : null);
        if (!equipementId || !repos.equipments.get(equipementId)) { bilan.maintenances.ignorees++; continue; }
        const values = { ...m.valeurs, equipement_id: equipementId, import_id: imp.id };
        delete values.num_inventaire;
        if (repos.maintenances.exists(values)) { bilan.maintenances.ignorees++; continue; }
        repos.maintenances.insert(values);
        bilan.maintenances.ajoutees++;
      }

      repos.history.add({
        action: 'import',
        resume: `Import « ${an.fichier} » : ${bilan.ajoutees} ajoutée(s), ${bilan.completees} complétée(s), ${bilan.mises_a_jour} mise(s) à jour, ${bilan.liees} reliée(s), ${bilan.inchangees} déjà à jour, ${bilan.ignorees} ignorée(s), ${bilan.maintenances.ajoutees} intervention(s)`,
        details: { import_id: imp.id }, auteur,
      });
      state.bump();
    });

    // Fiches ajoutées à vérifier : champs manquants, doublon exact ou conflit d'identifiants
    const a = analysis.get();
    bilan.a_verifier = createdIds.filter((cid) => {
      const e = a.byId.get(cid);
      return e && (e.anomalies.length > 0 || e.doublons.exacts + e.doublons.conflits > 0);
    }).length;
    repos.imports.finish(imp.id, 'termine', bilan);
    return { id: imp.id, statut: 'termine', bilan };
  }

  function cancel(id) {
    const imp = repos.imports.get(Number(id));
    if (!imp) throw notFound('Import');
    if (imp.statut !== 'analyse') throw conflict('Cet import a déjà été confirmé ou annulé.');
    repos.imports.finish(imp.id, 'annule', null);
    return { id: imp.id, statut: 'annule' };
  }

  return { analyse, get, confirm, cancel, list: () => repos.imports.list() };
}

module.exports = { createImportService, detectHeader };
