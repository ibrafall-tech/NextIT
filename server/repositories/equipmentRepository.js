'use strict';
/** Accès aux données : table equipements. */
const { EQUIPMENT_FIELDS } = require('../domain/fields');

const DATA_COLUMNS = EQUIPMENT_FIELDS.map((f) => f.key);
const META_COLUMNS = ['statut_verification', 'archive', 'doublon_de', 'source', 'import_id', 'import_ligne', 'glpi_id', 'glpi_type', 'glpi_sync_at', 'glpi_statut', 'glpi_lieu'];
const WRITABLE = new Set([...DATA_COLUMNS, ...META_COLUMNS]);

const now = () => new Date().toISOString();

function createEquipmentRepository(db) {
  // Les requêtes dynamiques sont préparées une seule fois par jeu de colonnes (imports volumineux).
  const prepared = new Map();
  const prepare = (sql) => {
    if (!prepared.has(sql)) prepared.set(sql, db.prepare(sql));
    return prepared.get(sql);
  };
  const stmts = {
    get: db.prepare('SELECT * FROM equipements WHERE id = ?'),
    all: db.prepare('SELECT * FROM equipements WHERE archive = 0 ORDER BY id'),
    allWithArchived: db.prepare('SELECT * FROM equipements ORDER BY id'),
    del: db.prepare('DELETE FROM equipements WHERE id = ?'),
    lastMaintenance: db.prepare('SELECT equipement_id AS id, MAX(date_intervention) AS d FROM maintenances GROUP BY equipement_id'),
    count: db.prepare('SELECT COUNT(*) AS n FROM equipements WHERE archive = 0'),
  };

  return {
    get(id) {
      return stmts.get.get(id) || null;
    },

    all({ includeArchived = false } = {}) {
      return (includeArchived ? stmts.allWithArchived : stmts.all).all();
    },

    count() {
      return stmts.count.get().n;
    },

    insert(values) {
      const cols = Object.keys(values).filter((k) => WRITABLE.has(k));
      const sql = `INSERT INTO equipements (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
      const info = prepare(sql).run(...cols.map((c) => values[c] ?? null));
      return this.get(Number(info.lastInsertRowid));
    },

    update(id, values) {
      const cols = Object.keys(values).filter((k) => WRITABLE.has(k));
      if (cols.length === 0) return this.get(id);
      const sql = `UPDATE equipements SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`;
      prepare(sql).run(...cols.map((c) => values[c] ?? null), now(), id);
      return this.get(id);
    },

    delete(id) {
      return stmts.del.run(id).changes > 0;
    },

    /** Map id -> date de la dernière intervention (colonne U du classeur). */
    lastMaintenanceMap() {
      return new Map(stmts.lastMaintenance.all().map((r) => [r.id, r.d]));
    },
  };
}

module.exports = { createEquipmentRepository, DATA_COLUMNS };
