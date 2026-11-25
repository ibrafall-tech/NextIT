'use strict';
/** Accès aux données : familles, configuration des types d'équipement, décisions sur les groupes de doublons. */

const parseList = (v) => {
  if (v === null || v === undefined) return null;
  try { const a = JSON.parse(v); return Array.isArray(a) ? a : null; } catch { return null; }
};

function createFamilyRepository(db) {
  const stmts = {
    all: db.prepare('SELECT * FROM familles ORDER BY position, libelle'),
    get: db.prepare('SELECT * FROM familles WHERE cle = ?'),
    insert: db.prepare('INSERT INTO familles (cle, libelle, icone, position) VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM familles))'),
    update: db.prepare('UPDATE familles SET libelle = ?, icone = ?, actif = ? WHERE cle = ?'),
    move: db.prepare('UPDATE familles SET position = ? WHERE cle = ?'),
  };
  const row = (r) => (r ? { ...r, actif: Boolean(r.actif) } : null);
  return {
    all: () => stmts.all.all().map(row),
    get: (cle) => row(stmts.get.get(cle)),
    insert: (cle, libelle, icone) => { stmts.insert.run(cle, libelle, icone); return row(stmts.get.get(cle)); },
    update: (cle, { libelle, icone, actif }) => { stmts.update.run(libelle, icone, actif ? 1 : 0, cle); return row(stmts.get.get(cle)); },
    move: (cle, position) => stmts.move.run(position, cle),
  };
}

function createTypeConfigRepository(db) {
  const stmts = {
    all: db.prepare('SELECT * FROM types_config'),
    get: db.prepare('SELECT * FROM types_config WHERE type = ?'),
    upsert: db.prepare(`INSERT INTO types_config (type, famille, champs, obligatoires, actif) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(type) DO UPDATE SET famille = excluded.famille, champs = excluded.champs, obligatoires = excluded.obligatoires, actif = excluded.actif`),
    rename: db.prepare('UPDATE types_config SET type = ? WHERE type = ?'),
    del: db.prepare('DELETE FROM types_config WHERE type = ?'),
  };
  const row = (r) => (r ? { type: r.type, famille: r.famille, champs: parseList(r.champs) || [], obligatoires: parseList(r.obligatoires), actif: Boolean(r.actif) } : null);
  return {
    all: () => stmts.all.all().map(row),
    get: (type) => row(stmts.get.get(type)),
    upsert: ({ type, famille, champs = [], obligatoires = null, actif = true }) => {
      stmts.upsert.run(type, famille, JSON.stringify(champs), obligatoires ? JSON.stringify(obligatoires) : null, actif ? 1 : 0);
      return row(stmts.get.get(type));
    },
    rename: (from, to) => stmts.rename.run(to, from),
    delete: (type) => stmts.del.run(type).changes > 0,
  };
}

function createGroupDecisionRepository(db) {
  const stmts = {
    all: db.prepare('SELECT * FROM decisions_groupes'),
    get: db.prepare('SELECT * FROM decisions_groupes WHERE cle = ?'),
    upsert: db.prepare(`INSERT INTO decisions_groupes (cle, membres, decision, commentaire, auteur) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(cle) DO UPDATE SET membres = excluded.membres, decision = excluded.decision, commentaire = excluded.commentaire, auteur = excluded.auteur,
      created_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`),
    del: db.prepare('DELETE FROM decisions_groupes WHERE cle = ?'),
  };
  return {
    map: () => new Map(stmts.all.all().map((d) => [d.cle, d])),
    get: (cle) => stmts.get.get(cle) || null,
    upsert: ({ cle, membres, decision, commentaire = null, auteur = null }) => { stmts.upsert.run(cle, membres, decision, commentaire, auteur); return stmts.get.get(cle); },
    delete: (cle) => stmts.del.run(cle).changes > 0,
  };
}

module.exports = { createFamilyRepository, createTypeConfigRepository, createGroupDecisionRepository };
