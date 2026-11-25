'use strict';
/**
 * Accès à la base SQLite via le module intégré node:sqlite (aucune
 * compilation native nécessaire). Initialise le schéma et les données de
 * référence (listes, paramètres) au premier démarrage.
 */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { LIST_CATEGORIES, DEFAULT_SETTINGS } = require('../domain/fields');
const { DEFAULT_FAMILLES, DEFAULT_TYPES, guessFamily, defaultFieldsFor } = require('../domain/categories');

/**
 * Migrations appliquées dans l'ordre sur les bases existantes. schema.sql décrit
 * la version 1 ; chaque entrée ajoute la version suivante sans toucher aux données.
 */
const MIGRATIONS = [
  {
    version: 2,
    up: `
      ALTER TABLE equipements ADD COLUMN glpi_id INTEGER;
      ALTER TABLE equipements ADD COLUMN glpi_type TEXT;
      ALTER TABLE equipements ADD COLUMN glpi_sync_at TEXT;
      CREATE INDEX idx_eq_glpi ON equipements(glpi_type, glpi_id);
      CREATE TABLE pannes (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        equipement_id INTEGER NOT NULL REFERENCES equipements(id) ON DELETE CASCADE,
        date_debut    TEXT NOT NULL,
        date_fin      TEXT,          -- NULL = panne en cours
        description   TEXT,
        cause         TEXT,
        resolution    TEXT,
        technicien    TEXT,
        statut_avant  TEXT,          -- pour rétablir la machine à la clôture
        etat_avant    TEXT,
        created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX idx_pannes_eq ON pannes(equipement_id);
      CREATE INDEX idx_pannes_ouvertes ON pannes(date_fin);
      -- L'état n'existe pas dans GLPI : il n'est plus obligatoire par défaut.
      UPDATE parametres SET valeur = replace(valeur, ',"etat"', '') WHERE cle = 'champs_obligatoires';
    `,
  },
  {
    version: 3,
    up: `
      -- Une ligne par jour : permet de montrer l'évolution réelle du parc.
      CREATE TABLE instantanes (
        jour       TEXT PRIMARY KEY,
        total      INTEGER NOT NULL,
        production INTEGER NOT NULL,
        arret      INTEGER NOT NULL,
        hors       INTEGER NOT NULL
      );
    `,
  },
  {
    version: 4,
    up: `
      -- L'outil ne suit aucune donnée financière : le coût des interventions est retiré.
      ALTER TABLE maintenances DROP COLUMN cout;
    `,
  },
  {
    version: 5,
    up: `
      -- Champs techniques selon le type, et valeurs GLPI d'origine conservées.
      ALTER TABLE equipements ADD COLUMN uuid TEXT;
      ALTER TABLE equipements ADD COLUMN nb_ports INTEGER;
      ALTER TABLE equipements ADD COLUMN glpi_statut TEXT;
      ALTER TABLE equipements ADD COLUMN glpi_lieu TEXT;
      CREATE INDEX IF NOT EXISTS idx_eq_serie ON equipements(num_serie);
      CREATE INDEX IF NOT EXISTS idx_eq_inventaire ON equipements(num_inventaire);
      -- Familles (regroupements) et configuration de chaque type d'équipement.
      CREATE TABLE familles (
        cle      TEXT PRIMARY KEY,
        libelle  TEXT NOT NULL,
        icone    TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        actif    INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE types_config (
        type         TEXT PRIMARY KEY,          -- libellé, identique à la liste type_equipement
        famille      TEXT NOT NULL REFERENCES familles(cle) ON UPDATE CASCADE,
        champs       TEXT NOT NULL DEFAULT '[]', -- champs techniques affichés (JSON)
        obligatoires TEXT,                       -- champs obligatoires propres au type (JSON), NULL = réglage général
        actif        INTEGER NOT NULL DEFAULT 1
      );
      -- Décisions sur les groupes de doublons (identifiant partagé).
      CREATE TABLE decisions_groupes (
        cle         TEXT PRIMARY KEY,
        membres     TEXT NOT NULL,
        decision    TEXT NOT NULL,
        commentaire TEXT,
        auteur      TEXT,
        created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
    `,
    run: migrateCategories,
  },
  {
    version: 6,
    up: `
      -- N° de bon de commande, distinct du N° d'inventaire (jamais un identifiant de doublon).
      ALTER TABLE equipements ADD COLUMN num_commande TEXT;
    `,
    run: migrateCommande,
  },
  {
    version: 7,
    up: `
      -- Inventaire physique : campagnes, contrôles historisés, équipements découverts, journal des opérations.
      ALTER TABLE equipements ADD COLUMN emplacement TEXT;
      CREATE TABLE campagnes (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        nom          TEXT NOT NULL,
        date_debut   TEXT NOT NULL,
        date_fin     TEXT,                              -- fin prévue, facultative
        statut       TEXT NOT NULL DEFAULT 'preparation', -- preparation | en_cours | en_pause | terminee
        perimetre    TEXT NOT NULL DEFAULT '{}',        -- JSON { sites, familles, types, reformes }
        observations TEXT,
        bilan        TEXT,                              -- JSON figé à la clôture (compteurs, membres)
        auteur       TEXT,
        created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        demarree_le  TEXT,
        terminee_le  TEXT
      );
      -- Un contrôle n'est jamais modifié ni effacé : un nouveau contrôle du même équipement dans la même
      -- campagne devient le contrôle actif, les précédents restent dans l'historique (actif = 0).
      CREATE TABLE inventaire_controles (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        campagne_id    INTEGER NOT NULL REFERENCES campagnes(id),
        equipement_id  INTEGER NOT NULL,                -- sans clé étrangère : l'historique survit à la fiche
        resultat       TEXT NOT NULL,                   -- conforme | ecart | introuvable | non_accessible | reporte
        attendu        TEXT,                            -- JSON : valeurs enregistrées au moment du contrôle
        constate       TEXT,                            -- JSON : valeurs constatées sur le terrain
        ecarts         TEXT,                            -- JSON : [{ champ, libelle, attendu, constate, decision }]
        ecarts_resolus INTEGER NOT NULL DEFAULT 0,
        motif          TEXT,
        observations   TEXT,
        technicien     TEXT,
        actif          INTEGER NOT NULL DEFAULT 1,
        created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX idx_ctrl_campagne ON inventaire_controles(campagne_id, actif);
      CREATE INDEX idx_ctrl_equipement ON inventaire_controles(equipement_id);
      -- Matériel trouvé sur le terrain mais absent de la base (non référencé).
      CREATE TABLE inventaire_decouvertes (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        campagne_id     INTEGER NOT NULL REFERENCES campagnes(id),
        type_equipement TEXT,
        marque          TEXT,
        modele          TEXT,
        num_serie       TEXT,
        num_inventaire  TEXT,
        nom_hote        TEXT,
        site            TEXT,
        emplacement     TEXT,
        service         TEXT,
        utilisateur     TEXT,
        observations    TEXT,
        decouvert_le    TEXT NOT NULL,
        technicien      TEXT,
        equipement_id   INTEGER,                        -- fiche créée dans le Parc, le cas échéant
        created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX idx_decouverte_campagne ON inventaire_decouvertes(campagne_id);
      -- Historique des opérations de chaque campagne.
      CREATE TABLE inventaire_operations (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        campagne_id   INTEGER NOT NULL REFERENCES campagnes(id),
        equipement_id INTEGER,
        decouverte_id INTEGER,
        action        TEXT NOT NULL,
        resume        TEXT,
        details       TEXT,
        auteur        TEXT,
        created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      CREATE INDEX idx_operation_campagne ON inventaire_operations(campagne_id, id);
    `,
  },
  {
    version: 8,
    up: `
      -- Code immo (N° d'immobilisation) aussi sur le matériel découvert pendant l'inventaire.
      ALTER TABLE inventaire_decouvertes ADD COLUMN num_immobilisation TEXT;
    `,
    run: migrateObligatoires,
  },
];

/**
 * Version 8 : les champs obligatoires suivent ce que GLPI fournit réellement. Le N° d'inventaire
 * (absent de l'export : la colonne porte le N° de commande) et le Service (absent) faisaient signaler
 * toutes les fiches ; le code immo, saisi dans GLPI, les remplace. Seulement si le réglage n'a jamais
 * été modifié à la main.
 */
const ANCIENS_OBLIGATOIRES = ['num_inventaire', 'type_equipement', 'marque', 'modele', 'num_serie', 'service', 'site', 'statut'];
function migrateObligatoires(db) {
  // Sites d'exemple du modèle de départ, retirés s'ils ne servent à aucune fiche, découverte ni campagne.
  for (const site of ['Siège', 'Agence 1', 'Agence 2', 'Entrepôt']) {
    const utilise = db.prepare('SELECT 1 FROM equipements WHERE site = ? LIMIT 1').get(site)
      || db.prepare('SELECT 1 FROM inventaire_decouvertes WHERE site = ? LIMIT 1').get(site)
      || db.prepare('SELECT 1 FROM campagnes WHERE instr(perimetre, ?) > 0 LIMIT 1').get(JSON.stringify(site));
    if (!utilise) db.prepare("DELETE FROM listes WHERE categorie = 'site' AND valeur = ?").run(site);
  }
  const row = db.prepare("SELECT valeur FROM parametres WHERE cle = 'champs_obligatoires'").get();
  let actuels = null;
  try { actuels = JSON.parse(row?.valeur || 'null'); } catch { return; }
  if (!Array.isArray(actuels) || actuels.length !== ANCIENS_OBLIGATOIRES.length || !ANCIENS_OBLIGATOIRES.every((k) => actuels.includes(k))) return;
  db.prepare("UPDATE parametres SET valeur = ? WHERE cle = 'champs_obligatoires'").run(JSON.stringify(DEFAULT_SETTINGS.champs_obligatoires));
}

const MARQUEUR_GLPI = '$$' + '##$$';

/** Version 5 : familles et types, réparations des imports GLPI précédents. */
function migrateCategories(db) {
  const insFam = db.prepare('INSERT OR IGNORE INTO familles (cle, libelle, icone, position) VALUES (?, ?, ?, ?)');
  DEFAULT_FAMILLES.forEach((f, i) => insFam.run(f.cle, f.libelle, f.icone, i));
  // Nouveaux types proposés par défaut, ajoutés à la liste s'ils manquent.
  const list = new Set(db.prepare("SELECT valeur FROM listes WHERE categorie = 'type_equipement'").all().map((r) => r.valeur));
  const insList = db.prepare("INSERT INTO listes (categorie, valeur, position) VALUES ('type_equipement', ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM listes WHERE categorie = 'type_equipement'))");
  for (const t of ['Tablette', 'Périphérique']) if (!list.has(t)) { insList.run(t); list.add(t); }
  // Chaque type existant reçoit une famille et ses champs techniques (rien n'est supprimé).
  const insType = db.prepare('INSERT OR IGNORE INTO types_config (type, famille, champs) VALUES (?, ?, ?)');
  for (const type of list) {
    const known = DEFAULT_TYPES.find((t) => t.type === type);
    const famille = known ? known.famille : guessFamily(type);
    insType.run(type, famille, JSON.stringify(known ? known.champs : defaultFieldsFor(type, famille)));
  }
  // Réparation : les retours à la ligne des commentaires GLPI étaient stockés sous la forme d'un marqueur.
  for (const col of ['observations', 'utilisateur', 'site', 'service', 'modele', 'marque', 'nom_hote', 'systeme_exploitation']) {
    db.prepare(`UPDATE equipements SET ${col} = replace(${col}, ?, char(10)) WHERE instr(${col}, ?) > 0`).run(MARQUEUR_GLPI, MARQUEUR_GLPI);
  }
  // Réparation : fiches venues d'un export GLPI d'ordinateurs (colonne « Système d'exploitation »)
  // dont le type d'objet GLPI n'avait pas été déduit. Sans lui, le réimport ne les retrouvait pas.
  for (const imp of db.prepare('SELECT id, analyse FROM imports').all()) {
    let an = null;
    try { an = JSON.parse(imp.analyse); } catch { continue; }
    if (an?.format !== 'glpi') continue;
    const computers = (an.feuilles || []).some((f) => (f.colonnes?.reconnues || []).some((c) => c.champ === 'systeme_exploitation'));
    if (!computers) continue;
    db.prepare("UPDATE equipements SET glpi_type = 'Computer' WHERE import_id = ? AND glpi_id IS NOT NULL AND (glpi_type IS NULL OR glpi_type <> 'Computer')").run(imp.id);
  }
}

/**
 * Version 6 : la colonne « Numéro d'inventaire » des exports GLPI contient des N° de bon de commande.
 * Pour les fiches créées par un import GLPI, la valeur passe dans le N° de commande, sans rien perdre.
 * Une valeur modifiée à la main dans NexIT reste un N° d'inventaire. Chaque déplacement est tracé.
 */
function migrateCommande(db) {
  const reglage = db.prepare("SELECT valeur FROM parametres WHERE cle = 'glpi_colonne_inventaire'").get();
  if (reglage && JSON.parse(reglage.valeur) === 'num_inventaire') return;
  const rows = db.prepare(`SELECT id, num_inventaire FROM equipements
    WHERE source = 'glpi' AND num_inventaire IS NOT NULL AND trim(num_inventaire) <> '' AND num_commande IS NULL`).all();
  const saisieManuelle = db.prepare(`SELECT 1 FROM historique WHERE equipement_id = ? AND action = 'modification'
    AND details LIKE '%"champ":"num_inventaire"%' LIMIT 1`);
  const move = db.prepare('UPDATE equipements SET num_commande = num_inventaire, num_inventaire = NULL WHERE id = ?');
  const trace = db.prepare("INSERT INTO historique (equipement_id, action, resume, details, auteur) VALUES (?, 'modification', ?, ?, 'NexIT')");
  for (const r of rows) {
    if (saisieManuelle.get(r.id)) continue;
    move.run(r.id);
    trace.run(r.id, `« ${r.num_inventaire} » rangé dans le N° de commande (colonne « Numéro d'inventaire » de GLPI)`, JSON.stringify({
      changements: [
        { champ: 'num_inventaire', libelle: 'N° inventaire', avant: r.num_inventaire, apres: null },
        { champ: 'num_commande', libelle: 'N° de commande', avant: null, apres: r.num_inventaire },
      ],
    }));
  }
}

function openDatabase(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA temp_store = MEMORY; PRAGMA cache_size = -32000;');
  initSchema(db, dbPath);
  return db;
}

function initSchema(db, dbPath) {
  db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  const row = db.prepare('SELECT version FROM schema_version LIMIT 1').get();
  const created = !row;
  if (created) {
    transaction(db, () => {
      db.prepare('INSERT INTO schema_version (version) VALUES (1)').run();
      seedReferenceData(db);
    });
  }
  migrate(db, created ? null : dbPath);
}

/**
 * Applique les migrations manquantes, chacune dans une transaction. Avant de modifier une
 * base existante, une copie complète est faite dans sauvegardes/ (retour arrière : remettre
 * cette copie à la place de la base).
 */
function migrate(db, dbPath = null) {
  const current = db.prepare('SELECT version FROM schema_version LIMIT 1').get().version;
  const pending = MIGRATIONS.filter((m) => m.version > current);
  if (pending.length && dbPath && dbPath !== ':memory:') {
    const dir = path.join(path.dirname(dbPath), 'sauvegardes');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `avant-migration-v${current}-vers-v${pending[pending.length - 1].version}-${new Date().toISOString().slice(0, 10)}.db`);
    if (!fs.existsSync(file)) db.prepare('VACUUM INTO ?').run(file);
  }
  for (const m of pending) {
    transaction(db, () => {
      db.exec(m.up);
      if (m.run) m.run(db);
      db.prepare('UPDATE schema_version SET version = ?').run(m.version);
    });
  }
}

/** Valeurs initiales reprises de la feuille « Listes » du classeur. */
function seedReferenceData(db) {
  const insList = db.prepare('INSERT OR IGNORE INTO listes (categorie, valeur, position) VALUES (?, ?, ?)');
  for (const cat of LIST_CATEGORIES) {
    cat.valeurs.forEach((v, i) => insList.run(cat.key, v, i));
  }
  const insParam = db.prepare('INSERT OR IGNORE INTO parametres (cle, valeur) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insParam.run(k, JSON.stringify(v));
}

/** Exécute fn dans une transaction (BEGIN/COMMIT, ROLLBACK en cas d'erreur). */
function transaction(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDatabase, transaction, MIGRATIONS };
