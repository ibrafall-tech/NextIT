'use strict';
/** Outils de lecture des cellules exceljs. */

/** Valeur exploitable d'une cellule (résultat des formules, texte des liens et textes enrichis). */
function cellValue(cell) {
  let v = cell?.value;
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if ('formula' in v || 'sharedFormula' in v) v = v.result;
    else if (Array.isArray(v.richText)) v = v.richText.map((t) => t.text).join('');
    else if ('text' in v && 'hyperlink' in v) v = typeof v.text === 'object' && v.text?.richText ? v.text.richText.map((t) => t.text).join('') : v.text;
    else if ('error' in v) return null;
  }
  if (v === null || v === undefined) return null;
  if (typeof v === 'object' && !(v instanceof Date)) {
    if ('error' in v) return null;
    return null;
  }
  return v;
}

/** Représentation texte d'une valeur brute (pour l'affichage dans la prévisualisation). */
function displayValue(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  return String(v);
}

function isFormulaCell(cell) {
  const v = cell?.value;
  return Boolean(v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v));
}

module.exports = { cellValue, displayValue, isFormulaCell };
