'use strict';
/**
 * Exports :
 *  - Excel : même structure que le classeur d'origine (feuilles Inventaire et
 *    Maintenance, en-têtes ligne 4, données à partir de la ligne 5), ce qui
 *    permet de réimporter le fichier. Colonnes supplémentaires en fin de feuille.
 *  - CSV   : feuille Inventaire, séparateur « ; », UTF-8 avec BOM (Excel FR).
 *  - GLPI  : archive ZIP avec un CSV par type d'objet GLPI, un fichier JSON
 *    structuré et une notice de correspondance des champs.
 */
const ExcelJS = require('exceljs');
const archiver = require('archiver');
const { PassThrough } = require('node:stream');
const { EQUIPMENT_FIELDS, COMPUTED_COLUMNS, VERIFICATION_STATUSES, SITUATIONS, GLPI_ITEMTYPES } = require('../domain/fields');
const { formatFr, isoToUtcDate, todayIso } = require('../domain/dates');
const { badRequest } = require('../errors');

const STATUS_LABEL = Object.fromEntries(VERIFICATION_STATUSES.map((s) => [s.key, s.label]));
const SITUATION_LABEL = Object.fromEntries(SITUATIONS.map((s) => [s.key, s.label]));
const PERIMETRES = {
  tous: { label: 'Toutes les machines', statuts: null },
  valides: { label: 'Fiches validées (Validé et Prêt pour GLPI)', statuts: ['valide', 'pret_export'] },
  prets: { label: 'Fiches prêtes pour GLPI', statuts: ['pret_export'] },
};

const byKey = Object.fromEntries(EQUIPMENT_FIELDS.map((f) => [f.key, f]));
const compByKey = Object.fromEntries(COMPUTED_COLUMNS.map((f) => [f.key, f]));

/** Colonnes de la feuille Inventaire, dans l'ordre du classeur (A à V) puis compléments. */
const INVENTORY_COLUMNS = [
  ...['num_inventaire', 'num_immobilisation', 'type_equipement', 'marque', 'modele', 'num_serie', 'annee_production', 'nom_hote',
    'adresse_ip', 'systeme_exploitation', 'utilisateur', 'service', 'site', 'date_achat', 'garantie_mois'].map((k) => ({ key: k, header: byKey[k].excel, kind: byKey[k].type })),
  { key: 'fin_garantie', header: compByKey.fin_garantie.excel, kind: 'date' },
  { key: 'statut_garantie', header: compByKey.statut_garantie.excel, kind: 'text' },
  { key: 'age_annees', header: compByKey.age_annees.excel, kind: 'decimal' },
  { key: 'etat', header: byKey.etat.excel, kind: 'text' },
  { key: 'statut', header: byKey.statut.excel, kind: 'text' },
  { key: 'derniere_maintenance', header: compByKey.derniere_maintenance.excel, kind: 'date' },
  { key: 'observations', header: byKey.observations.excel, kind: 'text' },
  { key: 'adresse_mac', header: byKey.adresse_mac.excel, kind: 'text', extra: true },
  { key: 'num_commande', header: byKey.num_commande.excel, kind: 'text', extra: true },
  { key: 'situation_libelle', header: 'Situation', kind: 'text', extra: true },
  { key: 'statut_verification_libelle', header: 'Statut de vérification', kind: 'text', extra: true },
  { key: 'anomalies_texte', header: 'Anomalies', kind: 'text', extra: true },
  { key: 'id', header: 'ID application', kind: 'int', extra: true },
];
const WIDTHS = [14, 18, 22, 14, 20, 18, 12, 18, 15, 22, 22, 18, 18, 13, 11, 14, 16, 12, 13, 15, 16, 34, 20, 20, 16, 22, 50, 10];

const MAINTENANCE_COLUMNS = [
  { key: 'num_inventaire', header: 'N° inventaire', kind: 'text', width: 14 },
  { key: 'equipement', header: 'Équipement (auto)', kind: 'text', width: 34 },
  { key: 'date_intervention', header: "Date d'intervention", kind: 'date', width: 14 },
  { key: 'type_intervention', header: "Type d'intervention", kind: 'text', width: 20 },
  { key: 'description', header: 'Description', kind: 'text', width: 40 },
  { key: 'technicien', header: 'Technicien', kind: 'text', width: 18 },
  { key: 'statut', header: 'Statut', kind: 'text', width: 12 },
];

/** Champs GLPI (libellés FR de l'interface GLPI, nom technique entre parenthèses dans la notice). */
const GLPI_COLUMNS = [
  { header: 'Nom', glpi: 'name', value: (e) => e.nom_hote || e.num_inventaire || '' },
  { header: "Numéro d'inventaire", glpi: 'otherserial', value: (e) => ('glpi_otherserial' in e ? e.glpi_otherserial : e.num_inventaire) },
  { header: 'Numéro de série', glpi: 'serial', value: (e) => e.num_serie },
  { header: 'Type', glpi: '<itemtype>types_id', value: (e) => e.type_equipement },
  { header: 'Fabricant', glpi: 'manufacturers_id', value: (e) => e.marque },
  { header: 'Modèle', glpi: '<itemtype>models_id', value: (e) => e.modele },
  { header: 'Statut', glpi: 'states_id', value: (e) => e.statut },
  { header: 'Lieu', glpi: 'locations_id', value: (e) => e.site },
  { header: 'Groupe', glpi: 'groups_id', value: (e) => e.service },
  { header: 'Usager', glpi: 'contact', value: (e) => e.utilisateur },
  { header: "Système d'exploitation / firmware", glpi: 'operatingsystems_id (Computer) / firmware', value: (e) => e.systeme_exploitation },
  { header: 'Adresse IP', glpi: 'NetworkPort > IPAddress', value: (e) => e.adresse_ip },
  { header: 'Adresse MAC', glpi: 'NetworkPort > mac', value: (e) => e.adresse_mac },
  { header: "Date d'achat", glpi: 'Infocom.buy_date', value: (e) => e.date_achat },
  { header: 'Durée de garantie (mois)', glpi: 'Infocom.warranty_duration', value: (e) => e.garantie_mois },
  { header: "Numéro d'immobilisation", glpi: 'Infocom.immo_number', value: (e) => e.num_immobilisation },
  { header: 'Commentaires', glpi: 'comment', value: (e) => glpiComment(e) },
];

function glpiComment(e) {
  return [
    e.etat ? `État : ${e.etat}` : null,
    e.annee_production ? `Année de production : ${e.annee_production}` : null,
    e.observations || null,
    `NexIT : fiche #${e.id}`,
  ].filter(Boolean).join(' | ');
}

function csvEscape(v, sep) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(headers, rows, { sep = ';', bom = true } = {}) {
  const lines = [headers.map((h) => csvEscape(h, sep)).join(sep), ...rows.map((r) => r.map((v) => csvEscape(v, sep)).join(sep))];
  return (bom ? '﻿' : '') + lines.join('\r\n') + '\r\n';
}

function prepare(e) {
  return {
    ...e,
    statut_verification_libelle: STATUS_LABEL[e.statut_verification] || e.statut_verification,
    situation_libelle: SITUATION_LABEL[e.situation] || '',
    anomalies_texte: e.anomalies.map((a) => a.message).join(' | '),
  };
}

function createExportService({ repos, analysis, equipments }) {
  /** Les filtres de l'écran Inventaire sont limités à un pageSize de 1000 : on les rejoue sans pagination. */
  function listAll(filters) {
    const res = equipments.list({ ...filters, page: 1, pageSize: 1000 });
    if (res.pages <= 1) return res.items;
    let items = res.items;
    for (let p = 2; p <= res.pages; p++) items = items.concat(equipments.list({ ...filters, page: p, pageSize: 1000 }).items);
    return items;
  }

  function rowsFor(perimetre, filters) {
    const p = PERIMETRES[perimetre || 'tous'];
    if (!p) throw badRequest("Périmètre d'export inconnu.");
    const items = listAll(filters || {});
    return (p.statuts ? items.filter((e) => p.statuts.includes(e.statut_verification)) : items).map(prepare);
  }

  function preview(perimetre, filters) {
    const rows = rowsFor(perimetre, filters);
    const mapping = analysis.get().ctx.settings.glpi_correspondance || {};
    const parType = {};
    for (const e of rows) {
      const t = mapping[e.type_equipement] || 'Peripheral';
      parType[t] = (parType[t] || 0) + 1;
    }
    return {
      perimetre, libelle: PERIMETRES[perimetre || 'tous'].label, total: rows.length,
      avec_anomalies: rows.filter((e) => e.anomalies.length).length,
      avec_erreurs: rows.filter((e) => e.nb_erreurs > 0).length,
      glpi_par_type: parType,
      sans_type_glpi: rows.filter((e) => !mapping[e.type_equipement]).length,
    };
  }

  function excelValue(kind, v) {
    if (v === null || v === undefined || v === '') return null;
    if (kind === 'date') return isoToUtcDate(v);
    return v;
  }

  async function excel(perimetre, filters) {
    const rows = rowsFor(perimetre, filters);
    const ids = new Set(rows.map((r) => r.id));
    const wb = new ExcelJS.Workbook();
    wb.creator = 'NexIT';
    wb.created = new Date();

    const ws = wb.addWorksheet('Inventaire', { views: [{ state: 'frozen', xSplit: 1, ySplit: 4 }] });
    ws.getCell('A1').value = 'NexIT · Inventaire du parc informatique';
    ws.getCell('A1').font = { bold: true, size: 14 };
    ws.getCell('A2').value = `Export du ${formatFr(todayIso())} — ${PERIMETRES[perimetre || 'tous'].label} : ${rows.length} équipement(s)`;
    ws.getCell('A2').font = { italic: true, color: { argb: 'FF555555' } };
    const header = ws.getRow(4);
    INVENTORY_COLUMNS.forEach((c, i) => {
      const cell = header.getCell(i + 1);
      cell.value = c.header;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c.extra ? 'FF5B6B7F' : 'FF1F4E78' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
      ws.getColumn(i + 1).width = WIDTHS[i] || 16;
    });
    header.height = 32;
    rows.forEach((e, r) => {
      const row = ws.getRow(5 + r);
      INVENTORY_COLUMNS.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        cell.value = excelValue(c.kind, e[c.key]);
        if (c.kind === 'date') cell.numFmt = 'dd/mm/yyyy';
        if (c.kind === 'decimal') cell.numFmt = '0.0';
      });
    });
    ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + Math.max(rows.length, 1), column: INVENTORY_COLUMNS.length } };

    const wm = wb.addWorksheet('Maintenance', { views: [{ state: 'frozen', ySplit: 4 }] });
    wm.getCell('A1').value = 'Journal de maintenance';
    wm.getCell('A1').font = { bold: true, size: 14 };
    const mh = wm.getRow(4);
    MAINTENANCE_COLUMNS.forEach((c, i) => {
      const cell = mh.getCell(i + 1);
      cell.value = c.header;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
      wm.getColumn(i + 1).width = c.width;
    });
    const maints = repos.maintenances.all().filter((m) => ids.has(m.equipement_id));
    maints.forEach((m, r) => {
      const row = wm.getRow(5 + r);
      const data = { ...m, equipement: [m.type_equipement, [m.marque, m.modele].filter(Boolean).join(' ')].filter(Boolean).join(' - ') };
      MAINTENANCE_COLUMNS.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        cell.value = excelValue(c.kind, data[c.key]);
        if (c.kind === 'date') cell.numFmt = 'dd/mm/yyyy';
      });
    });

    return { filename: `inventaire_${perimetre || 'tous'}_${todayIso()}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(await wb.xlsx.writeBuffer()), count: rows.length };
  }

  function csv(perimetre, filters) {
    const rows = rowsFor(perimetre, filters);
    const fmt = (c, v) => (c.kind === 'date' ? formatFr(v) : c.kind === 'decimal' && v !== null && v !== undefined ? String(v).replace('.', ',') : v);
    const content = toCsv(INVENTORY_COLUMNS.map((c) => c.header), rows.map((e) => INVENTORY_COLUMNS.map((c) => fmt(c, e[c.key]))));
    return { filename: `inventaire_${perimetre || 'tous'}_${todayIso()}.csv`, contentType: 'text/csv; charset=utf-8', buffer: Buffer.from(content, 'utf8'), count: rows.length };
  }

  function glpiNotice(mapping, counts, perimetre) {
    const lines = [
      'EXPORT POUR GLPI — NOTICE',
      '==========================',
      '',
      `Date de l'export : ${formatFr(todayIso())}`,
      `Périmètre : ${PERIMETRES[perimetre].label}`,
      '',
      'Contenu de l\'archive',
      '--------------------',
      '- Un fichier CSV par type d\'objet GLPI (séparateur « ; », encodage UTF-8 sans BOM, dates AAAA-MM-JJ).',
      '- glpi_export.json : les mêmes données, structurées par type d\'objet avec les noms de champs GLPI.',
      '',
      'Répartition',
      '-----------',
      ...Object.entries(counts).map(([t, n]) => `- ${t} : ${n} équipement(s)`),
      '',
      "Correspondance Type d'équipement -> objet GLPI (modifiable dans Paramètres)",
      '-----------------------------------------------------------------------',
      ...Object.entries(mapping).map(([k, v]) => `- ${k} -> ${v}`),
      '',
      'Correspondance des colonnes',
      '---------------------------',
      ...GLPI_COLUMNS.map((c) => `- ${c.header} -> ${c.glpi}`),
      '',
      'IMPORTANT — À VÉRIFIER AVANT L\'INTÉGRATION',
      '------------------------------------------',
      "Ces fichiers sont conçus pour faciliter la saisie ou l'importation dans GLPI (par exemple avec le",
      "plugin « Data Injection » / « Injection de données », en définissant un modèle par type d'objet).",
      "Leur compatibilité directe n'est PAS garantie : elle dépend de la version de GLPI, des plugins",
      'installés et du paramétrage (intitulés exacts des lieux, statuts, groupes, fabricants…).',
      '',
      'Points de contrôle recommandés :',
      "1. Vérifier que les Lieux, Statuts, Groupes, Fabricants et Types existent dans GLPI ou que le modèle",
      "   d'injection autorise leur création.",
      "2. Le champ « Usager » correspond au champ texte « contact » de GLPI ; l'association à un compte",
      '   utilisateur GLPI (users_id) nécessite un identifiant de connexion, absent du classeur.',
      "3. Les adresses IP et MAC relèvent des ports réseau dans GLPI : selon la version, elles doivent être",
      '   importées séparément ou saisies manuellement.',
      "4. La date d'achat, la garantie et le N° d'immobilisation se saisissent dans l'onglet Gestion",
      '   (Infocom) de GLPI.',
      '5. Tester l\'import sur quelques lignes dans un environnement de test avant l\'import complet.',
    ];
    return lines.join('\r\n') + '\r\n';
  }

  async function glpi(perimetre = 'prets', filters) {
    const settings = analysis.get().ctx.settings;
    // La colonne « Numéro d'inventaire » de GLPI reçoit le champ NexIT qui lui correspond (réglage GLPI).
    const champInventaire = settings.glpi_colonne_inventaire === 'num_inventaire' ? 'num_inventaire' : 'num_commande';
    const rows = rowsFor(perimetre, filters).map((e) => ({ ...e, glpi_otherserial: e[champInventaire] ?? null }));
    const mapping = settings.glpi_correspondance || {};
    const groups = {};
    for (const e of rows) {
      const t = mapping[e.type_equipement] || 'Peripheral';
      (groups[t] ||= []).push(e);
    }
    const counts = Object.fromEntries(Object.entries(groups).map(([t, list]) => [t, list.length]));
    const json = {
      genere_le: new Date().toISOString(),
      perimetre,
      avertissement: 'Format de préparation : vérifier la compatibilité avec la version de GLPI cible avant import.',
      objets: Object.fromEntries(Object.entries(groups).map(([t, list]) => [t, list.map((e) => ({
        name: e.nom_hote || e.num_inventaire || null,
        otherserial: e.glpi_otherserial,
        serial: e.num_serie,
        type: e.type_equipement,
        manufacturer: e.marque,
        model: e.modele,
        state: e.statut,
        location: e.site,
        group: e.service,
        contact: e.utilisateur,
        operating_system: e.systeme_exploitation,
        network: { ip: e.adresse_ip, mac: e.adresse_mac },
        infocom: { buy_date: e.date_achat, warranty_duration: e.garantie_mois, immo_number: e.num_immobilisation },
        comment: glpiComment(e),
        parc: { id: e.id, glpi_id: e.glpi_id, situation: e.situation, statut_verification: e.statut_verification, anomalies: e.anomalies.map((a) => a.message) },
      }))])),
    };

    const archive = archiver('zip', { zlib: { level: 9 } });
    const out = new PassThrough();
    const chunks = [];
    out.on('data', (c) => chunks.push(c));
    const done = new Promise((resolve, reject) => { out.on('end', resolve); archive.on('error', reject); });
    archive.pipe(out);
    for (const [t, list] of Object.entries(groups)) {
      archive.append(toCsv(GLPI_COLUMNS.map((c) => c.header), list.map((e) => GLPI_COLUMNS.map((c) => c.value(e))), { bom: false }), { name: `glpi_${t}.csv` });
    }
    archive.append(JSON.stringify(json, null, 2), { name: 'glpi_export.json' });
    archive.append(glpiNotice(mapping, counts, perimetre), { name: 'LISEZMOI.txt' });
    await archive.finalize();
    await done;
    return { filename: `export_glpi_${perimetre}_${todayIso()}.zip`, contentType: 'application/zip', buffer: Buffer.concat(chunks), count: rows.length, counts };
  }

  return { excel, csv, glpi, preview, PERIMETRES, GLPI_ITEMTYPES };
}

module.exports = { createExportService, toCsv, INVENTORY_COLUMNS, GLPI_COLUMNS };
