-- Schéma de la base du parc informatique (SQLite), version 1 : les évolutions sont dans db/connection.js.
-- Les colonnes de la table equipements reprennent la feuille « Inventaire »
-- du classeur Inventaire_Parc_Informatique.xlsx (colonnes A à V).
-- Les colonnes calculées du classeur (fin de garantie, statut garantie, âge,
-- dernière maintenance) ne sont pas stockées : elles sont recalculées par
-- server/domain/computed.js.

CREATE TABLE IF NOT EXISTS equipements (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  num_inventaire        TEXT,     -- A  N° inventaire
  num_immobilisation    TEXT,     -- B  N° d'immobilisation
  type_equipement       TEXT,     -- C  Type d'équipement (liste)
  marque                TEXT,     -- D  Marque
  modele                TEXT,     -- E  Modèle matériel
  num_serie             TEXT,     -- F  N° de série
  annee_production      INTEGER,  -- G  Année de production (1990-2100)
  nom_hote              TEXT,     -- H  Nom d'hôte
  adresse_ip            TEXT,     -- I  Adresse IP
  systeme_exploitation  TEXT,     -- J  Système d'exploitation / firmware
  utilisateur           TEXT,     -- K  Utilisateur affecté
  service               TEXT,     -- L  Service (liste)
  site                  TEXT,     -- M  Site / Localisation (liste)
  date_achat            TEXT,     -- N  Date d'achat (AAAA-MM-JJ)
  garantie_mois         INTEGER,  -- O  Garantie (mois, 0-120)
  etat                  TEXT,     -- S  État (liste fixe)
  statut                TEXT,     -- T  Statut (liste fixe)
  observations          TEXT,     -- V  Observations
  adresse_mac           TEXT,     -- Complément facultatif (absent du classeur, utile pour GLPI et les doublons)
  statut_verification   TEXT NOT NULL DEFAULT 'a_verifier',
  archive               INTEGER NOT NULL DEFAULT 0,  -- 1 = fiche écartée (doublon traité)
  doublon_de            INTEGER REFERENCES equipements(id) ON DELETE SET NULL,
  source                TEXT NOT NULL DEFAULT 'manuel', -- manuel | import
  import_id             INTEGER REFERENCES imports(id) ON DELETE SET NULL,
  import_ligne          TEXT,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_eq_inventaire ON equipements(num_inventaire);
CREATE INDEX IF NOT EXISTS idx_eq_serie ON equipements(num_serie);
CREATE INDEX IF NOT EXISTS idx_eq_statut_verif ON equipements(statut_verification);

-- Feuille « Maintenance » : une ligne par intervention.
CREATE TABLE IF NOT EXISTS maintenances (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  equipement_id      INTEGER NOT NULL REFERENCES equipements(id) ON DELETE CASCADE,
  date_intervention  TEXT,     -- C
  type_intervention  TEXT,     -- D (liste)
  description        TEXT,     -- E
  technicien         TEXT,     -- F
  cout               REAL,     -- G Coût (FCFA)
  statut             TEXT,     -- H (liste)
  import_id          INTEGER REFERENCES imports(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_maint_eq ON maintenances(equipement_id);

-- Feuille « Listes » : valeurs des menus déroulants.
CREATE TABLE IF NOT EXISTS listes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  categorie  TEXT NOT NULL,
  valeur     TEXT NOT NULL,
  position   INTEGER NOT NULL DEFAULT 0,
  UNIQUE (categorie, valeur)
);

-- Paramètres (seuil d'alerte de garantie, champs obligatoires, correspondances GLPI…).
CREATE TABLE IF NOT EXISTS parametres (
  cle     TEXT PRIMARY KEY,
  valeur  TEXT NOT NULL
);

-- Historique des modifications importantes (conservé même après suppression d'une fiche).
CREATE TABLE IF NOT EXISTS historique (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  equipement_id  INTEGER,
  action         TEXT NOT NULL,
  resume         TEXT,
  details        TEXT,   -- JSON
  auteur         TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_hist_eq ON historique(equipement_id);

-- Décisions prises sur les paires de doublons détectées.
CREATE TABLE IF NOT EXISTS decisions_doublons (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  equipement_a  INTEGER NOT NULL,
  equipement_b  INTEGER NOT NULL,
  decision      TEXT NOT NULL,  -- distincts | verification_manuelle | doublon_confirme | fusionne
  commentaire   TEXT,
  signature     TEXT,           -- empreinte des critères au moment de la décision
  auteur        TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (equipement_a, equipement_b),
  CHECK (equipement_a < equipement_b)
);

-- Imports Excel : analyse (prévisualisation) puis confirmation.
CREATE TABLE IF NOT EXISTS imports (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  fichier       TEXT NOT NULL,
  statut        TEXT NOT NULL DEFAULT 'analyse',  -- analyse | termine | annule
  analyse       TEXT,  -- JSON : résultat de l'analyse (prévisualisation)
  bilan         TEXT,  -- JSON : bilan après confirmation
  auteur        TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  confirmed_at  TEXT
);

CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);
