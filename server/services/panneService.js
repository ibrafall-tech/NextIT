'use strict';
/**
 * Pannes : déclaration, suivi et clôture. La situation de la machine suit la panne :
 * déclarée, elle passe « En panne » (ou « En réparation ») ; clôturée, elle retourne
 * en service, en stock ou au rebut selon l'issue choisie.
 */
const { cleanText } = require('../domain/normalize');
const { parseDate, todayIso, diffDays } = require('../domain/dates');
const { ValidationError } = require('../domain/validation');
const { badRequest, notFound, conflict } = require('../errors');
const { transaction } = require('../db/connection');

/** Issue d'une panne -> statut de la machine à la clôture. */
const ISSUES = {
  remise_en_service: { label: 'Remise en service', statut: 'En service' },
  stock: { label: 'Retour en stock', statut: 'En stock' },
  reforme: { label: 'Réformée', statut: 'Réformé' },
};

function readDate(raw, field, label, errors) {
  const d = parseDate(raw);
  if (d === undefined || d === null) errors.push({ field, message: `${label} : date invalide ou absente.` });
  else if (d > todayIso()) errors.push({ field, message: `${label} : la date ne peut pas être dans le futur.` });
  return d;
}

function createPanneService({ db, repos, state }) {
  const label = (e) => e.num_inventaire || `#${e.id}`;
  const withDuree = (p, today) => ({ ...p, duree_jours: diffDays(p.date_debut, p.date_fin || today) });

  function declare(equipementId, input = {}, auteur) {
    const eq = repos.equipments.get(Number(equipementId));
    if (!eq) throw notFound('Machine');
    if (eq.archive) throw conflict('Cette fiche a été écartée comme doublon.');
    if (eq.statut === 'Réformé') throw conflict('Une machine réformée ne peut pas être déclarée en panne : remettez-la d\'abord en service ou en stock.');
    if (repos.pannes.hasOpen(eq.id)) throw conflict('Une panne est déjà en cours sur cette machine.');
    const errors = [];
    const date_debut = readDate(input.date_debut || todayIso(), 'date_debut', 'Début de la panne', errors);
    const description = cleanText(input.description);
    if (!description) errors.push({ field: 'description', message: 'Décrivez la panne en quelques mots.' });
    if (errors.length) throw new ValidationError(errors);
    const panne = transaction(db, () => {
      const created = repos.pannes.insert({
        equipement_id: eq.id, date_debut, description, technicien: cleanText(input.technicien),
        statut_avant: eq.statut, etat_avant: eq.etat,
      });
      repos.equipments.update(eq.id, { etat: 'Défectueux', ...(input.en_reparation ? { statut: 'En réparation' } : {}) });
      repos.history.add({ equipement_id: eq.id, action: 'panne', resume: `Panne déclarée : ${description}`, details: { panne_id: created.id }, auteur });
      return created;
    });
    state.bumpOps();
    return panne;
  }

  function close(id, input = {}, auteur) {
    const panne = repos.pannes.get(Number(id));
    if (!panne) throw notFound('Panne');
    if (panne.date_fin) throw conflict('Cette panne est déjà clôturée.');
    const issue = ISSUES[input.issue || 'remise_en_service'];
    if (!issue) throw badRequest('Issue de panne inconnue.');
    const errors = [];
    const date_fin = readDate(input.date_fin || todayIso(), 'date_fin', 'Fin de la panne', errors);
    if (date_fin && date_fin < panne.date_debut) errors.push({ field: 'date_fin', message: 'La fin de la panne ne peut pas précéder son début.' });
    if (errors.length) throw new ValidationError(errors);
    const resolution = cleanText(input.resolution);
    const technicien = cleanText(input.technicien) || panne.technicien;
    const etat = panne.etat_avant && panne.etat_avant !== 'Défectueux' ? panne.etat_avant : 'Bon';
    transaction(db, () => {
      repos.pannes.update(panne.id, { date_fin, cause: cleanText(input.cause), resolution, technicien });
      repos.equipments.update(panne.equipement_id, { statut: issue.statut, etat: input.issue === 'reforme' ? 'Défectueux' : etat });
      if (resolution) {
        repos.maintenances.insert({
          equipement_id: panne.equipement_id, date_intervention: date_fin, type_intervention: 'Corrective',
          description: resolution || panne.description, technicien, statut: 'Terminée',
        });
      }
      repos.history.add({
        equipement_id: panne.equipement_id, action: 'panne',
        resume: `Panne clôturée : ${issue.label}${resolution ? `. ${resolution}` : ''}`, details: { panne_id: panne.id, issue: input.issue || 'remise_en_service' }, auteur,
      });
    });
    state.bumpOps();
    return repos.pannes.get(panne.id);
  }

  function update(id, input = {}, auteur) {
    const panne = repos.pannes.get(Number(id));
    if (!panne) throw notFound('Panne');
    const errors = [];
    const date_debut = 'date_debut' in input ? readDate(input.date_debut, 'date_debut', 'Début de la panne', errors) : panne.date_debut;
    const description = 'description' in input ? cleanText(input.description) : panne.description;
    if (!description) errors.push({ field: 'description', message: 'Décrivez la panne en quelques mots.' });
    if (errors.length) throw new ValidationError(errors);
    const updated = transaction(db, () => {
      const u = repos.pannes.update(panne.id, { date_debut, description, technicien: 'technicien' in input ? cleanText(input.technicien) : panne.technicien });
      repos.history.add({ equipement_id: panne.equipement_id, action: 'panne', resume: 'Panne modifiée', auteur });
      return u;
    });
    state.bumpOps();
    return updated;
  }

  /** Supprime une panne enregistrée par erreur et rétablit la machine si elle était en cours. */
  function remove(id, auteur) {
    const panne = repos.pannes.get(Number(id));
    if (!panne) throw notFound('Panne');
    transaction(db, () => {
      repos.pannes.delete(panne.id);
      if (!panne.date_fin) repos.equipments.update(panne.equipement_id, { statut: panne.statut_avant, etat: panne.etat_avant });
      repos.history.add({ equipement_id: panne.equipement_id, action: 'panne', resume: `Panne supprimée : ${panne.description || ''}`, auteur });
    });
    state.bumpOps();
  }

  function byEquipment(equipementId) {
    const today = todayIso();
    return repos.pannes.byEquipment(Number(equipementId)).map((p) => withDuree(p, today));
  }

  /** Vue complète de l'écran Pannes. */
  function overview(analysisResult) {
    const today = todayIso();
    const all = repos.pannes.all().map((p) => withDuree(p, today));
    const ouvertes = all.filter((p) => !p.date_fin).sort((a, b) => b.duree_jours - a.duree_jours);
    const closes = all.filter((p) => p.date_fin);
    const withPanne = new Set(ouvertes.map((p) => p.equipement_id));
    const sansDeclaration = analysisResult.items
      .filter((e) => (e.situation === 'panne' || e.situation === 'reparation') && !withPanne.has(e.id))
      .map((e) => ({ id: e.id, num_inventaire: e.num_inventaire, type_equipement: e.type_equipement, marque: e.marque, modele: e.modele, site: e.site, situation: e.situation, utilisateur: e.utilisateur }));
    const mttr = closes.length ? Math.round((closes.reduce((s, p) => s + p.duree_jours, 0) / closes.length) * 10) / 10 : null;
    return { ouvertes, sans_declaration: sansDeclaration, recentes: closes.slice(0, 50), total_cloturees: closes.length, duree_moyenne: mttr, issues: Object.fromEntries(Object.entries(ISSUES).map(([k, v]) => [k, v.label])) };
  }

  return { declare, close, update, remove, byEquipment, overview, ISSUES };
}

module.exports = { createPanneService, ISSUES };
