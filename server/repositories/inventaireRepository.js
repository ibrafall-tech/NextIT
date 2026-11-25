'use strict';
/** Accès aux données de l'inventaire physique : campagnes, contrôles, découvertes, journal des opérations. */

const json = (v, fallback = null) => {
  if (v === null || v === undefined || v === '') return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
};

function createInventoryRepository(db) {
  const stmts = {
    campagnes: db.prepare('SELECT * FROM campagnes ORDER BY id DESC'),
    campagne: db.prepare('SELECT * FROM campagnes WHERE id = ?'),
    insertCampagne: db.prepare('INSERT INTO campagnes (nom, date_debut, date_fin, perimetre, observations, auteur) VALUES (?, ?, ?, ?, ?, ?)'),
    updateCampagne: db.prepare('UPDATE campagnes SET nom = ?, date_debut = ?, date_fin = ?, perimetre = ?, observations = ? WHERE id = ?'),
    setStatut: db.prepare('UPDATE campagnes SET statut = ? WHERE id = ?'),
    demarrer: db.prepare("UPDATE campagnes SET statut = 'en_cours', demarree_le = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"),
    terminer: db.prepare("UPDATE campagnes SET statut = 'terminee', terminee_le = strftime('%Y-%m-%dT%H:%M:%fZ','now'), bilan = ? WHERE id = ?"),

    actifs: db.prepare('SELECT * FROM inventaire_controles WHERE campagne_id = ? AND actif = 1'),
    controle: db.prepare('SELECT * FROM inventaire_controles WHERE id = ?'),
    desactiver: db.prepare('UPDATE inventaire_controles SET actif = 0 WHERE campagne_id = ? AND equipement_id = ? AND actif = 1'),
    insertControle: db.prepare(`INSERT INTO inventaire_controles (campagne_id, equipement_id, resultat, attendu, constate, ecarts, motif, observations, technicien)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    precedent: db.prepare('SELECT * FROM inventaire_controles WHERE campagne_id = ? AND equipement_id = ? AND id < ? ORDER BY id DESC LIMIT 1'),
    setActif: db.prepare('UPDATE inventaire_controles SET actif = ? WHERE id = ?'),
    majEcarts: db.prepare('UPDATE inventaire_controles SET ecarts = ?, ecarts_resolus = ?, observations = ? WHERE id = ?'),
    parEquipement: db.prepare(`SELECT c.*, k.nom AS campagne_nom FROM inventaire_controles c JOIN campagnes k ON k.id = c.campagne_id
      WHERE c.equipement_id = ? ORDER BY c.id DESC`),

    decouvertes: db.prepare('SELECT * FROM inventaire_decouvertes WHERE campagne_id = ? ORDER BY id DESC'),
    decouverte: db.prepare('SELECT * FROM inventaire_decouvertes WHERE id = ?'),
    supprimerDecouverte: db.prepare('DELETE FROM inventaire_decouvertes WHERE id = ?'),
    lierDecouverte: db.prepare('UPDATE inventaire_decouvertes SET equipement_id = ? WHERE id = ?'),

    operation: db.prepare('INSERT INTO inventaire_operations (campagne_id, equipement_id, decouverte_id, action, resume, details, auteur) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    operations: db.prepare('SELECT * FROM inventaire_operations WHERE campagne_id = ? ORDER BY id DESC LIMIT ?'),
  };

  const campagne = (r) => (r ? { ...r, perimetre: json(r.perimetre, {}), bilan: json(r.bilan) } : null);
  const controle = (r) => (r ? {
    ...r, attendu: json(r.attendu, {}), constate: json(r.constate), ecarts: json(r.ecarts, []), ecarts_resolus: Boolean(r.ecarts_resolus), actif: Boolean(r.actif),
  } : null);
  const DECOUVERTE_COLS = ['type_equipement', 'marque', 'modele', 'num_serie', 'num_inventaire', 'num_immobilisation', 'nom_hote', 'site', 'emplacement', 'service', 'utilisateur', 'observations', 'decouvert_le'];

  return {
    DECOUVERTE_COLS,
    campagnes: () => stmts.campagnes.all().map(campagne),
    campagne: (id) => campagne(stmts.campagne.get(id)),
    createCampagne({ nom, date_debut, date_fin, perimetre, observations, auteur }) {
      const r = stmts.insertCampagne.run(nom, date_debut, date_fin ?? null, JSON.stringify(perimetre), observations ?? null, auteur ?? null);
      return campagne(stmts.campagne.get(r.lastInsertRowid));
    },
    updateCampagne(id, { nom, date_debut, date_fin, perimetre, observations }) {
      stmts.updateCampagne.run(nom, date_debut, date_fin ?? null, JSON.stringify(perimetre), observations ?? null, id);
      return campagne(stmts.campagne.get(id));
    },
    setStatut: (id, statut) => stmts.setStatut.run(statut, id),
    demarrer: (id) => stmts.demarrer.run(id),
    terminer: (id, bilan) => stmts.terminer.run(JSON.stringify(bilan), id),

    /** Contrôle actif (le plus récent) de chaque équipement de la campagne. */
    actifs: (campagneId) => new Map(stmts.actifs.all(campagneId).map((r) => [r.equipement_id, controle(r)])),
    controle: (id) => controle(stmts.controle.get(id)),
    /** Enregistre un contrôle : il devient le contrôle actif, les précédents sont conservés. */
    addControle(c) {
      stmts.desactiver.run(c.campagne_id, c.equipement_id);
      const r = stmts.insertControle.run(c.campagne_id, c.equipement_id, c.resultat, JSON.stringify(c.attendu || {}),
        c.constate ? JSON.stringify(c.constate) : null, JSON.stringify(c.ecarts || []), c.motif ?? null, c.observations ?? null, c.technicien ?? null);
      return controle(stmts.controle.get(r.lastInsertRowid));
    },
    /**
     * Annule un contrôle actif : il reste en base (inactif) et le contrôle précédent de la même
     * campagne redevient actif ; sans contrôle précédent, l'équipement redevient « à inventorier ».
     */
    annulerControle(c) {
      stmts.setActif.run(0, c.id);
      const prev = stmts.precedent.get(c.campagne_id, c.equipement_id, c.id);
      if (prev) stmts.setActif.run(1, prev.id);
      return controle(prev);
    },
    majEcarts: (id, ecarts, resolus, observations) => stmts.majEcarts.run(JSON.stringify(ecarts), resolus ? 1 : 0, observations ?? null, id),
    parEquipement: (equipementId) => stmts.parEquipement.all(equipementId).map(controle),

    decouvertes: (campagneId) => stmts.decouvertes.all(campagneId),
    decouverte: (id) => stmts.decouverte.get(id) || null,
    createDecouverte(campagneId, values, technicien) {
      const cols = DECOUVERTE_COLS.filter((k) => values[k] !== undefined);
      const r = db.prepare(`INSERT INTO inventaire_decouvertes (campagne_id, technicien, ${cols.join(', ')}) VALUES (?, ?, ${cols.map(() => '?').join(', ')})`)
        .run(campagneId, technicien ?? null, ...cols.map((k) => values[k]));
      return stmts.decouverte.get(r.lastInsertRowid);
    },
    updateDecouverte(id, values) {
      const cols = DECOUVERTE_COLS.filter((k) => values[k] !== undefined);
      if (cols.length) db.prepare(`UPDATE inventaire_decouvertes SET ${cols.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((k) => values[k]), id);
      return stmts.decouverte.get(id);
    },
    supprimerDecouverte: (id) => stmts.supprimerDecouverte.run(id),
    lierDecouverte: (id, equipementId) => stmts.lierDecouverte.run(equipementId, id),

    operation: ({ campagne_id, equipement_id = null, decouverte_id = null, action, resume, details = null, auteur = null }) =>
      stmts.operation.run(campagne_id, equipement_id, decouverte_id, action, resume ?? null, details ? JSON.stringify(details) : null, auteur),
    operations: (campagneId, limit = 200) => stmts.operations.all(campagneId, limit).map((r) => ({ ...r, details: json(r.details) })),
  };
}

module.exports = { createInventoryRepository };
