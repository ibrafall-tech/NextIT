'use strict';
/**
 * Gestion des dates au format ISO AAAA-MM-JJ (sans fuseau horaire),
 * y compris les dates Excel (objets Date ou numéros de série).
 */

const pad = (n) => String(n).padStart(2, '0');

function isValidYmd(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (m < 1 || m > 12 || d < 1) return false;
  return d <= daysInMonth(y, m);
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function toIso(y, m, d) {
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Convertit une valeur en date ISO. Retourne :
 *  - null si la valeur est vide,
 *  - undefined si la valeur n'est pas une date reconnue.
 */
function parseDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return undefined;
    // exceljs fournit des dates à minuit UTC : on lit les composantes UTC.
    // Une heure résiduelle (ex. 23:00 due à un décalage) est arrondie au jour le plus proche.
    const t = new Date(value.getTime() + 12 * 3600 * 1000);
    return toIso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }
  if (typeof value === 'number') {
    // Numéro de série Excel (système 1900).
    if (value < 1 || value > 2958465) return undefined;
    const ms = Math.round((value - 25569) * 86400 * 1000);
    return parseDate(new Date(ms));
  }
  const s = String(value).trim();
  if (s === '') return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return isValidYmd(y, mo, d) ? toIso(y, mo, d) : undefined;
  }
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    let y = Number(m[3]);
    if (m[3].length === 2) y += y < 70 ? 2000 : 1900;
    const [d, mo] = [Number(m[1]), Number(m[2])];
    return isValidYmd(y, mo, d) ? toIso(y, mo, d) : undefined;
  }
  if (/^\d+(\.\d+)?$/.test(s)) return parseDate(Number(s));
  return undefined;
}

/** Équivalent de la fonction Excel EDATE (MOIS.DECALER). */
function addMonths(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const total = (y * 12 + (m - 1)) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return toIso(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

function todayIso(now = new Date()) {
  return toIso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** Nombre de jours entre deux dates ISO (b - a). */
function diffDays(a, b) {
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000);
}

function formatFr(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/** Date ISO -> objet Date à minuit UTC (pour l'écriture Excel). */
function isoToUtcDate(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

module.exports = { parseDate, addMonths, todayIso, diffDays, formatFr, isoToUtcDate, isValidYmd };
