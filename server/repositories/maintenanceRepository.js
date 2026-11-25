'use strict';
/** Accès aux données : table maintenances (feuille « Maintenance » du classeur). */

const COLUMNS = ['equipement_id', 'date_intervention', 'type_intervention', 'description', 'technicien', 'statut', 'import_id'];

const SELECT_JOIN = `
  SELECT m.*, e.num_inventaire, e.type_equipement, e.marque, e.modele
  FROM maintenances m JOIN equipements e ON e.id = m.equipement_id`;

function createMaintenanceRepository(db) {
  const stmts = {
    get: db.prepare(`${SELECT_JOIN} WHERE m.id = ?`),
    byEquipment: db.prepare(`${SELECT_JOIN} WHERE m.equipement_id = ? ORDER BY m.date_intervention DESC, m.id DESC`),
    all: db.prepare(`${SELECT_JOIN} ORDER BY m.date_intervention DESC, m.id DESC`),
    del: db.prepare('DELETE FROM maintenances WHERE id = ?'),
    reassign: db.prepare('UPDATE maintenances SET equipement_id = ? WHERE equipement_id = ?'),
    exists: db.prepare(`SELECT id FROM maintenances WHERE equipement_id = ? AND COALESCE(date_intervention,'') = COALESCE(?, '')
      AND COALESCE(type_intervention,'') = COALESCE(?, '') AND COALESCE(description,'') = COALESCE(?, '') LIMIT 1`),
  };

  return {
    get: (id) => stmts.get.get(id) || null,
    byEquipment: (equipementId) => stmts.byEquipment.all(equipementId),
    all: () => stmts.all.all(),
    exists: (m) => Boolean(stmts.exists.get(m.equipement_id, m.date_intervention ?? null, m.type_intervention ?? null, m.description ?? null)),

    insert(values) {
      const cols = COLUMNS.filter((c) => c in values);
      const info = db.prepare(`INSERT INTO maintenances (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((c) => values[c] ?? null));
      return stmts.get.get(Number(info.lastInsertRowid));
    },

    update(id, values) {
      const cols = COLUMNS.filter((c) => c in values && c !== 'import_id');
      if (cols.length) {
        db.prepare(`UPDATE maintenances SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
          .run(...cols.map((c) => values[c] ?? null), new Date().toISOString(), id);
      }
      return stmts.get.get(id) || null;
    },

    delete: (id) => stmts.del.run(id).changes > 0,
    reassign: (fromId, toId) => stmts.reassign.run(toId, fromId).changes,
  };
}

module.exports = { createMaintenanceRepository };
