'use strict';
/** Accès aux données : table pannes. Une panne sans date de fin est en cours. */

const COLUMNS = ['equipement_id', 'date_debut', 'date_fin', 'description', 'cause', 'resolution', 'technicien', 'statut_avant', 'etat_avant'];

const SELECT_JOIN = `
  SELECT p.*, e.num_inventaire, e.type_equipement, e.marque, e.modele, e.site, e.service, e.utilisateur, e.nom_hote
  FROM pannes p JOIN equipements e ON e.id = p.equipement_id`;

function createPanneRepository(db) {
  const stmts = {
    get: db.prepare(`${SELECT_JOIN} WHERE p.id = ?`),
    all: db.prepare(`${SELECT_JOIN} WHERE e.archive = 0 ORDER BY p.date_fin IS NOT NULL, p.date_debut DESC, p.id DESC`),
    byEquipment: db.prepare(`${SELECT_JOIN} WHERE p.equipement_id = ? ORDER BY p.date_debut DESC, p.id DESC`),
    open: db.prepare('SELECT id, equipement_id, date_debut FROM pannes WHERE date_fin IS NULL'),
    openFor: db.prepare('SELECT id FROM pannes WHERE equipement_id = ? AND date_fin IS NULL LIMIT 1'),
    del: db.prepare('DELETE FROM pannes WHERE id = ?'),
    reassign: db.prepare('UPDATE pannes SET equipement_id = ? WHERE equipement_id = ?'),
  };
  return {
    get: (id) => stmts.get.get(id) || null,
    all: () => stmts.all.all(),
    byEquipment: (id) => stmts.byEquipment.all(id),
    /** Map equipement_id -> panne en cours (la plus ancienne). */
    openMap() {
      const map = new Map();
      for (const p of stmts.open.all()) {
        const cur = map.get(p.equipement_id);
        if (!cur || p.date_debut < cur.date_debut) map.set(p.equipement_id, p);
      }
      return map;
    },
    hasOpen: (equipementId) => Boolean(stmts.openFor.get(equipementId)),
    insert(values) {
      const cols = COLUMNS.filter((c) => c in values);
      const info = db.prepare(`INSERT INTO pannes (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => values[c] ?? null));
      return stmts.get.get(Number(info.lastInsertRowid));
    },
    update(id, values) {
      const cols = COLUMNS.filter((c) => c in values);
      if (cols.length) {
        db.prepare(`UPDATE pannes SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
          .run(...cols.map((c) => values[c] ?? null), new Date().toISOString(), id);
      }
      return stmts.get.get(id) || null;
    },
    delete: (id) => stmts.del.run(id).changes > 0,
    reassign: (fromId, toId) => stmts.reassign.run(toId, fromId).changes,
  };
}

module.exports = { createPanneRepository };
