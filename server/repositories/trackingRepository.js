'use strict';
/** Accès aux données : historique, décisions sur les doublons, imports. */

function createHistoryRepository(db) {
  const ins = db.prepare('INSERT INTO historique (equipement_id, action, resume, details, auteur) VALUES (?, ?, ?, ?, ?)');
  const parse = (r) => ({ ...r, details: r.details ? JSON.parse(r.details) : null });
  return {
    add({ equipement_id = null, action, resume = null, details = null, auteur = null }) {
      ins.run(equipement_id, action, resume, details ? JSON.stringify(details) : null, auteur);
    },
    list({ equipement_id, action, limit = 100, offset = 0 } = {}) {
      const where = [];
      const params = [];
      if (equipement_id) { where.push('h.equipement_id = ?'); params.push(equipement_id); }
      if (action) { where.push('h.action = ?'); params.push(action); }
      const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const rows = db.prepare(`SELECT h.*, e.num_inventaire FROM historique h LEFT JOIN equipements e ON e.id = h.equipement_id
        ${w} ORDER BY h.id DESC LIMIT ? OFFSET ?`).all(...params, limit, offset);
      const total = db.prepare(`SELECT COUNT(*) AS n FROM historique h ${w}`).get(...params).n;
      return { total, items: rows.map(parse) };
    },
  };
}

function createDecisionRepository(db) {
  const stmts = {
    all: db.prepare('SELECT * FROM decisions_doublons'),
    get: db.prepare('SELECT * FROM decisions_doublons WHERE equipement_a = ? AND equipement_b = ?'),
    upsert: db.prepare(`INSERT INTO decisions_doublons (equipement_a, equipement_b, decision, commentaire, signature, auteur)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(equipement_a, equipement_b) DO UPDATE SET decision = excluded.decision, commentaire = excluded.commentaire,
        signature = excluded.signature, auteur = excluded.auteur, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`),
    del: db.prepare('DELETE FROM decisions_doublons WHERE equipement_a = ? AND equipement_b = ?'),
    delFor: db.prepare('DELETE FROM decisions_doublons WHERE equipement_a = ? OR equipement_b = ?'),
  };
  return {
    map() {
      return new Map(stmts.all.all().map((d) => [`${d.equipement_a}-${d.equipement_b}`, d]));
    },
    get: (a, b) => stmts.get.get(Math.min(a, b), Math.max(a, b)) || null,
    upsert({ a, b, decision, commentaire = null, signature = null, auteur = null }) {
      stmts.upsert.run(Math.min(a, b), Math.max(a, b), decision, commentaire, signature, auteur);
      return stmts.get.get(Math.min(a, b), Math.max(a, b));
    },
    delete: (a, b) => stmts.del.run(Math.min(a, b), Math.max(a, b)).changes > 0,
    deleteFor: (id) => stmts.delFor.run(id, id),
  };
}

function createImportRepository(db) {
  const parse = (r) => r && ({ ...r, analyse: r.analyse ? JSON.parse(r.analyse) : null, bilan: r.bilan ? JSON.parse(r.bilan) : null });
  const stmts = {
    insert: db.prepare('INSERT INTO imports (fichier, analyse, auteur) VALUES (?, ?, ?)'),
    get: db.prepare('SELECT * FROM imports WHERE id = ?'),
    list: db.prepare('SELECT id, fichier, statut, bilan, auteur, created_at, confirmed_at FROM imports ORDER BY id DESC LIMIT 50'),
    finish: db.prepare("UPDATE imports SET statut = ?, bilan = ?, confirmed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"),
  };
  return {
    create(fichier, analyse, auteur) {
      const info = stmts.insert.run(fichier, JSON.stringify(analyse), auteur);
      return Number(info.lastInsertRowid);
    },
    get: (id) => parse(stmts.get.get(id)),
    list: () => stmts.list.all().map(parse),
    finish: (id, statut, bilan) => stmts.finish.run(statut, bilan ? JSON.stringify(bilan) : null, id),
  };
}

function createSnapshotRepository(db) {
  const stmts = {
    save: db.prepare(`INSERT INTO instantanes (jour, total, production, arret, hors) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(jour) DO UPDATE SET total = excluded.total, production = excluded.production, arret = excluded.arret, hors = excluded.hors`),
    since: db.prepare('SELECT * FROM instantanes WHERE jour >= ? ORDER BY jour'),
  };
  return {
    save: ({ jour, total, production, arret, hors }) => stmts.save.run(jour, total, production, arret, hors),
    since: (jour) => stmts.since.all(jour),
  };
}

module.exports = { createHistoryRepository, createDecisionRepository, createImportRepository, createSnapshotRepository };
