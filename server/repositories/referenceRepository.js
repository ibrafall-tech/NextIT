'use strict';
/** Accès aux données : listes de référence (feuille « Listes ») et paramètres. */

function createListRepository(db) {
  const stmts = {
    all: db.prepare('SELECT * FROM listes ORDER BY categorie, position, id'),
    get: db.prepare('SELECT * FROM listes WHERE id = ?'),
    find: db.prepare('SELECT * FROM listes WHERE categorie = ? AND valeur = ?'),
    maxPos: db.prepare('SELECT COALESCE(MAX(position), -1) AS p FROM listes WHERE categorie = ?'),
    insert: db.prepare('INSERT INTO listes (categorie, valeur, position) VALUES (?, ?, ?)'),
    rename: db.prepare('UPDATE listes SET valeur = ? WHERE id = ?'),
    move: db.prepare('UPDATE listes SET position = ? WHERE id = ?'),
    del: db.prepare('DELETE FROM listes WHERE id = ?'),
  };
  return {
    all: () => stmts.all.all(),
    get: (id) => stmts.get.get(id) || null,
    find: (categorie, valeur) => stmts.find.get(categorie, valeur) || null,
    /** { categorie: [valeurs ordonnées] } */
    byCategory() {
      const out = {};
      for (const r of stmts.all.all()) (out[r.categorie] ||= []).push(r.valeur);
      return out;
    },
    insert(categorie, valeur) {
      const pos = stmts.maxPos.get(categorie).p + 1;
      const info = stmts.insert.run(categorie, valeur, pos);
      return stmts.get.get(Number(info.lastInsertRowid));
    },
    rename: (id, valeur) => stmts.rename.run(valeur, id),
    move: (id, position) => stmts.move.run(position, id),
    delete: (id) => stmts.del.run(id).changes > 0,
  };
}

function createSettingsRepository(db) {
  const stmts = {
    all: db.prepare('SELECT cle, valeur FROM parametres'),
    set: db.prepare('INSERT INTO parametres (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur'),
  };
  return {
    all() {
      const out = {};
      for (const r of stmts.all.all()) out[r.cle] = JSON.parse(r.valeur);
      return out;
    },
    set: (cle, valeur) => stmts.set.run(cle, JSON.stringify(valeur)),
  };
}

module.exports = { createListRepository, createSettingsRepository };
