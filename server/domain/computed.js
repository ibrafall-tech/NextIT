'use strict';
/**
 * Colonnes calculées du classeur (cellules grises « auto ») :
 *  P  Fin de garantie      = EDATE(Date d'achat ; Garantie en mois)
 *  Q  Statut garantie      = Expirée / Expire bientôt (seuil Listes!J5) / Sous garantie
 *  R  Âge en années        = ARRONDI((AUJOURDHUI() - Date d'achat) / 365,25 ; 1)
 *  U  Dernière maintenance = date d'intervention la plus récente de l'onglet Maintenance
 */
const { addMonths, diffDays, todayIso } = require('./dates');

const WARRANTY = { EXPIRED: 'Expirée', SOON: 'Expire bientôt', OK: 'Sous garantie' };

function warrantyEnd(dateAchat, garantieMois) {
  if (!dateAchat || garantieMois === null || garantieMois === undefined || garantieMois === '') return null;
  return addMonths(dateAchat, Number(garantieMois));
}

function warrantyStatus(finGarantie, seuilJours, today = todayIso()) {
  if (!finGarantie) return null;
  const remaining = diffDays(today, finGarantie);
  if (remaining < 0) return WARRANTY.EXPIRED;
  if (remaining <= seuilJours) return WARRANTY.SOON;
  return WARRANTY.OK;
}

function ageYears(dateAchat, today = todayIso()) {
  if (!dateAchat) return null;
  return Math.round((diffDays(dateAchat, today) / 365.25) * 10) / 10;
}

/** Ajoute les champs calculés à un équipement. */
function withComputed(eq, { seuilJours = 90, derniereMaintenance = null, today = todayIso() } = {}) {
  const fin = warrantyEnd(eq.date_achat, eq.garantie_mois);
  return {
    ...eq,
    fin_garantie: fin,
    statut_garantie: warrantyStatus(fin, seuilJours, today),
    age_annees: ageYears(eq.date_achat, today),
    derniere_maintenance: derniereMaintenance,
  };
}

module.exports = { WARRANTY, warrantyEnd, warrantyStatus, ageYears, withComputed };
