'use strict';
/**
 * Lecture des fichiers à importer. GLPI exporte ses listes en CSV et en SLK : ces
 * formats sont convertis en feuille exceljs pour suivre le même chemin qu'un XLSX.
 *
 * CSV : les champs entre guillemets peuvent contenir le séparateur, des guillemets
 * doublés et des retours à la ligne (commentaires GLPI) sans décaler les colonnes.
 * Chaque enregistrement garde le numéro de la ligne du fichier où il commence.
 */
const ExcelJS = require('exceljs');

/** Décode un fichier texte : UTF-8 (avec ou sans BOM), UTF-16, sinon Windows-1252. */
function decodeTextInfo(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buffer), encodage: 'UTF-16' };
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(buffer), encodage: 'UTF-16' };
  try {
    const bom = buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^﻿/, ''), encodage: bom ? 'UTF-8 (BOM)' : 'UTF-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(buffer), encodage: 'Windows-1252' };
  }
}

const decodeText = (buffer) => decodeTextInfo(buffer).text;

/** Séparateur le plus fréquent dans la ligne d'en-tête, hors guillemets. */
function detectDelimiter(text) {
  const counts = { ';': 0, ',': 0, '\t': 0 };
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && c in counts) counts[c]++;
  }
  const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return best[1] > 0 ? best[0] : ';';
}

/**
 * @returns {string[][]} enregistrements ; la propriété `lines` donne, pour chacun, la
 * ligne du fichier où il commence (1 = première ligne).
 */
function parseCsv(text) {
  const delimiter = detectDelimiter(text);
  const rows = [];
  const lines = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let start = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') line++;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) { row.push(cell); cell = ''; }
    else if (c === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      lines.push(start);
      row = [];
      cell = '';
      start = line;
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); lines.push(start); }
  rows.lines = lines;
  rows.delimiter = delimiter;
  return rows;
}

/** Format SYLK : enregistrements « C;Y<ligne>;X<colonne>;K<valeur> », lignes et colonnes reportées d'une cellule à l'autre. */
function parseSlk(text) {
  const rows = [];
  let x = 1;
  let y = 1;
  for (const line of text.split(/\r?\n/)) {
    const parts = line.replace(/;;/g, '\u0000').split(';').map((p) => p.replace(/\u0000/g, ';'));
    if (parts[0] !== 'C' && parts[0] !== 'F') continue;
    let value;
    for (const p of parts.slice(1)) {
      if (p[0] === 'X') x = Number(p.slice(1)) || x;
      else if (p[0] === 'Y') y = Number(p.slice(1)) || y;
      else if (p[0] === 'K') value = p.slice(1).replace(/^"|"$/g, '');
    }
    if (parts[0] === 'C' && value !== undefined) {
      while (rows.length < y) rows.push([]);
      rows[y - 1][x - 1] = value;
    }
  }
  return rows;
}

function workbookFromRows(rows, sheetName) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  rows.forEach((r, i) => {
    const row = ws.getRow(i + 1);
    r.forEach((v, c) => { if (v !== undefined && v !== '') row.getCell(c + 1).value = v; });
  });
  return wb;
}

const NAMES = { ';': 'point-virgule', ',': 'virgule', '\t': 'tabulation' };

/**
 * Lit un fichier. Pour un CSV, `wb.lecture` décrit la lecture : encodage, séparateur,
 * nombre d'enregistrements et lignes dont le nombre de colonnes diffère de l'en-tête.
 */
async function readWorkbook(buffer, filename) {
  const ext = (filename.match(/\.([a-z0-9]+)$/i)?.[1] || 'xlsx').toLowerCase();
  if (ext === 'csv') {
    const { text, encodage } = decodeTextInfo(buffer);
    const rows = parseCsv(text);
    const wb = workbookFromRows(rows, 'Fichier CSV');
    const width = rows[0]?.length || 0;
    const malAlignees = [];
    rows.forEach((r, i) => {
      if (i === 0 || !r.some((c) => String(c ?? '').trim())) return;
      if (r.length !== width) malAlignees.push({ ligne: rows.lines[i], colonnes: r.length });
    });
    wb.lecture = {
      format: 'CSV', encodage, separateur: NAMES[rows.delimiter] || rows.delimiter, colonnes: width,
      enregistrements: Math.max(0, rows.length - 1), lignes_fichier: (text.match(/\n/g) || []).length + 1,
      multilignes: rows.filter((r) => r.some((c) => /\n/.test(c))).length,
      mal_alignees: malAlignees.slice(0, 50), nb_mal_alignees: malAlignees.length,
    };
    wb.sourceLines = rows.lines;
    return wb;
  }
  if (ext === 'slk') return workbookFromRows(parseSlk(decodeText(buffer)), 'Fichier SLK');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb;
}

module.exports = { readWorkbook, parseCsv, parseSlk, decodeText, decodeTextInfo, detectDelimiter };
