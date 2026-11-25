'use strict';
/** Journal de maintenance (feuille « Maintenance » du classeur). */
const { sanitizeMaintenance, ValidationError } = require('../domain/validation');
const { badRequest, notFound } = require('../errors');
const { transaction } = require('../db/connection');

function createMaintenanceService({ db, repos, reference, state }) {
  function validate(input) {
    const { data, errors } = sanitizeMaintenance(input || {}, { listIndex: reference.context().listIndex });
    if (!data.date_intervention && !errors.some((e) => e.field === 'date_intervention')) {
      errors.push({ field: 'date_intervention', message: "Date d'intervention obligatoire." });
    }
    if (errors.length) throw new ValidationError(errors);
    return data;
  }

  function label(m) {
    return `${m.type_intervention || 'Intervention'} du ${m.date_intervention || '?'}`;
  }

  return {
    list: () => repos.maintenances.all(),
    byEquipment(equipementId) {
      if (!repos.equipments.get(Number(equipementId))) throw notFound('Équipement');
      return repos.maintenances.byEquipment(Number(equipementId));
    },
    create(equipementId, input, auteur) {
      const eq = repos.equipments.get(Number(equipementId));
      if (!eq) throw notFound('Équipement');
      if (eq.archive) throw badRequest('Impossible d\'ajouter une intervention à une fiche écartée.');
      const data = validate(input);
      const m = transaction(db, () => {
        const created = repos.maintenances.insert({ ...data, equipement_id: eq.id });
        repos.history.add({ equipement_id: eq.id, action: 'maintenance', resume: `Intervention ajoutée : ${label(created)}`, auteur });
        return created;
      });
      state.bumpOps();
      return m;
    },
    update(id, input, auteur) {
      const before = repos.maintenances.get(Number(id));
      if (!before) throw notFound('Intervention');
      const data = validate({ ...before, ...input });
      const m = transaction(db, () => {
        const updated = repos.maintenances.update(before.id, data);
        repos.history.add({ equipement_id: before.equipement_id, action: 'maintenance', resume: `Intervention modifiée : ${label(updated)}`, auteur });
        return updated;
      });
      state.bumpOps();
      return m;
    },
    remove(id, auteur) {
      const before = repos.maintenances.get(Number(id));
      if (!before) throw notFound('Intervention');
      transaction(db, () => {
        repos.maintenances.delete(before.id);
        repos.history.add({ equipement_id: before.equipement_id, action: 'maintenance', resume: `Intervention supprimée : ${label(before)}`, details: { intervention: before }, auteur });
      });
      state.bumpOps();
    },
  };
}

module.exports = { createMaintenanceService };
