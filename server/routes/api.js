'use strict';
/**
 * Routes de l'API REST (/api). Les routes ne contiennent pas de logique
 * métier : elles délèguent aux services et mettent en forme les réponses.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const multer = require('multer');
const fields = require('../domain/fields');
const { TECH_FIELDS } = require('../domain/categories');
const { GLPI_OBJECTS } = require('../domain/glpi');
const { badRequest } = require('../errors');

function auteurOf(req) {
  const raw = req.get('X-Auteur');
  if (!raw) return null;
  try {
    return decodeURIComponent(raw).trim().slice(0, 80) || null;
  } catch {
    return null;
  }
}

function sendFile(res, file) {
  res.set('Content-Type', file.contentType);
  res.set('Content-Disposition', `attachment; filename="${file.filename}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  res.set('X-Nombre-Equipements', String(file.count ?? ''));
  res.send(file.buffer);
}

function exportFilters(query) {
  const { perimetre, ...filters } = query;
  return { perimetre: perimetre || undefined, filters };
}

function createApiRouter(services, config) {
  const r = express.Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
      const ok = /\.(xlsx|csv|slk)$/i.test(file.originalname);
      cb(ok ? null : badRequest('Formats acceptés : .xlsx, .csv et .slk (exports GLPI).'), ok);
    },
  });
  const { equipments, duplicates, imports, exports: exp, reference, dashboard, maintenance, history, pannes, analysis, db, upkeep, inventaire } = services;

  // Contrôle réel : requête sur la base, intégrité du fichier, dernière sauvegarde.
  r.get('/sante', (req, res) => {
    const h = upkeep.health();
    // Réseau, sans connexion : seulement l'état (pour un contrôle de santé), aucun détail du serveur.
    if (config.mode === 'reseau' && !req.utilisateur) return res.status(h.ok ? 200 : 503).json({ application: 'NexIT', ok: h.ok });
    // `application` permet au lanceur NexIT.exe de reconnaître un NexIT déjà démarré sur ce port.
    res.status(h.ok ? 200 : 503).json({ application: 'NexIT', pid: process.pid, ...h });
  });

  // Arrêt propre du serveur (bouton « Quitter NexIT », icône de la barre des tâches).
  // L'en-tête exigé empêche une simple page web de déclencher l'arrêt.
  r.post('/arreter', (req, res) => {
    if (req.get('X-NexIT') !== 'arreter') return res.status(403).json({ message: 'Arrêt refusé.' });
    // Serveur partagé : on ne l'arrête pas depuis l'interface (un utilisateur couperait les autres).
    if (config.mode === 'reseau') return res.status(403).json({ message: "En réseau, le serveur ne s'arrête pas depuis l'interface." });
    if (typeof services.shutdown !== 'function') return res.status(501).json({ message: "Arrêt indisponible dans ce mode de lancement." });
    res.status(202).json({ message: "NexIT s'arrête." });
    res.on('finish', () => setImmediate(() => services.shutdown('interface')));
  });

  r.get('/meta', (req, res) => {
    res.json({
      champs: fields.EQUIPMENT_FIELDS,
      champs_calcules: fields.COMPUTED_COLUMNS,
      champs_maintenance: fields.MAINTENANCE_FIELDS,
      statuts_verification: fields.VERIFICATION_STATUSES,
      situations: fields.SITUATIONS,
      groupes_situation: fields.GROUPES_SITUATION,
      issues_panne: Object.fromEntries(Object.entries(pannes.ISSUES).map(([k, v]) => [k, v.label])),
      categories_listes: fields.LIST_CATEGORIES.map(({ valeurs, ...c }) => c),
      types_glpi: fields.GLPI_ITEMTYPES,
      objets_glpi: Object.entries(GLPI_OBJECTS).map(([key, v]) => ({ key, label: v.label })),
      decisions_doublons: duplicates.DECISIONS,
      natures_doublons: duplicates.NATURES,
      familles: reference.context().familles,
      types: reference.context().types,
      champs_techniques: TECH_FIELDS,
      perimetres_export: Object.fromEntries(Object.entries(exp.PERIMETRES).map(([k, v]) => [k, v.label])),
      listes: reference.context().lists,
      parametres: reference.context().settings,
    });
  });

  r.get('/tableau-de-bord', (req, res) => res.json(dashboard.get(req.query)));

  // Pastilles de la navigation
  r.get('/compteurs', (req, res) => {
    const d = dashboard.get();
    res.json({ pannes: d.groupes.en_panne, qualite: d.qualite.doublons_exacts + d.qualite.conflits + d.qualite.avec_erreurs, doublons: d.qualite.doublons_exacts + d.qualite.conflits, alertes: d.a_traiter });
  });

  // Recherche de la barre du haut (toutes les pages, « / » ou Ctrl+K) : identifiants exacts d'abord,
  // dans la campagne ouverte s'il y en a une, sinon dans toute la liste de référence.
  r.get('/recherche', (req, res) => res.json(services.inventaire.rechercheGlobale(String(req.query.q || ''))));

  // --- Équipements -------------------------------------------------------
  r.get('/equipements', (req, res) => {
    const result = equipments.list(req.query);
    res.json(req.query.details ? result : { ...result, items: result.items.map(equipments.slim) });
  });
  r.get('/equipements/archives', (req, res) => res.json(equipments.archived()));
  // Identifiants déjà portés par une autre fiche (contrôle avant enregistrement)
  r.get('/equipements/identifiants', (req, res) => res.json(equipments.checkIdentifiers(req.query)));
  r.get('/equipements/prochain-inventaire', (req, res) => res.json(equipments.nextInventoryNumber()));
  // Parc par famille et par type, avec la situation des équipements
  r.get('/parc/categories', (req, res) => res.json(equipments.categoriesSummary(req.query)));
  r.get('/equipements/valeurs/:champ', (req, res) => res.json(equipments.distinctValues(req.params.champ)));
  r.post('/equipements/statut', (req, res) => {
    const { ids, statut, commentaire } = req.body || {};
    res.json(equipments.setStatus(ids, statut, { auteur: auteurOf(req), commentaire }));
  });
  r.post('/equipements/situation', (req, res) => {
    const { ids, situation, commentaire } = req.body || {};
    res.json(equipments.setSituation(ids, situation, { auteur: auteurOf(req), commentaire }));
  });
  r.post('/equipements', (req, res) => res.status(201).json(equipments.create(req.body || {}, auteurOf(req))));
  r.get('/equipements/:id', (req, res) => res.json(equipments.get(req.params.id)));
  r.put('/equipements/:id', (req, res) => res.json(equipments.update(req.params.id, req.body || {}, auteurOf(req))));
  r.delete('/equipements/:id', (req, res) => res.json(equipments.remove(req.params.id, auteurOf(req))));
  r.post('/equipements/:id/restaurer', (req, res) => res.json(equipments.restore(req.params.id, auteurOf(req))));

  // --- Pannes -----------------------------------------------------------
  r.get('/pannes', (req, res) => res.json(pannes.overview(analysis.get())));
  r.post('/equipements/:id/pannes', (req, res) => res.status(201).json(pannes.declare(req.params.id, req.body, auteurOf(req))));
  r.post('/pannes/:id/cloturer', (req, res) => res.json(pannes.close(req.params.id, req.body, auteurOf(req))));
  r.put('/pannes/:id', (req, res) => res.json(pannes.update(req.params.id, req.body, auteurOf(req))));
  r.delete('/pannes/:id', (req, res) => { pannes.remove(req.params.id, auteurOf(req)); res.status(204).end(); });

  // --- Maintenance -------------------------------------------------------
  r.get('/maintenances', (req, res) => res.json(maintenance.list()));
  r.get('/equipements/:id/maintenances', (req, res) => res.json(maintenance.byEquipment(req.params.id)));
  r.post('/equipements/:id/maintenances', (req, res) => res.status(201).json(maintenance.create(req.params.id, req.body, auteurOf(req))));
  r.put('/maintenances/:id', (req, res) => res.json(maintenance.update(req.params.id, req.body || {}, auteurOf(req))));
  r.delete('/maintenances/:id', (req, res) => { maintenance.remove(req.params.id, auteurOf(req)); res.status(204).end(); });

  // --- Doublons (groupes de fiches partageant un identifiant exact) ------
  r.get('/doublons', (req, res) => res.json(duplicates.list(req.query)));
  r.get('/doublons/groupe', (req, res) => res.json(duplicates.group(String(req.query.cle || ''))));
  r.post('/doublons/fusion', (req, res) => res.json(duplicates.merge({ ...(req.body || {}), auteur: auteurOf(req) })));
  r.post('/doublons/decision', (req, res) => {
    const { cle, decision, commentaire } = req.body || {};
    res.json(duplicates.decide(String(cle || ''), decision, { commentaire, auteur: auteurOf(req) }));
  });
  r.delete('/doublons/decision', (req, res) => { duplicates.cancelDecision(String(req.query.cle || ''), auteurOf(req)); res.status(204).end(); });

  // --- Imports -----------------------------------------------------------
  r.get('/imports', (req, res) => res.json(imports.list()));
  r.post('/imports', upload.single('fichier'), async (req, res) => {
    if (!req.file) throw badRequest('Aucun fichier reçu : sélectionnez un fichier .xlsx, .csv ou .slk.');
    const name = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    res.status(201).json(await imports.analyse(req.file.buffer, name, auteurOf(req), { objet: req.body?.objet || null }));
  });
  r.get('/imports/:id', (req, res) => res.json(imports.get(req.params.id)));
  r.post('/imports/:id/confirmer', (req, res) => res.json(imports.confirm(req.params.id, req.body || {}, auteurOf(req))));
  r.post('/imports/:id/annuler', (req, res) => res.json(imports.cancel(req.params.id)));

  // --- Exports -----------------------------------------------------------
  r.get('/exports/apercu', (req, res) => {
    const { perimetre, filters } = exportFilters(req.query);
    res.json(exp.preview(perimetre || 'tous', filters));
  });
  r.get('/exports/excel', async (req, res) => {
    const { perimetre, filters } = exportFilters(req.query);
    const file = await exp.excel(perimetre || 'tous', filters);
    history.add({ action: 'export', resume: `Export Excel (${file.count} équipement(s))`, auteur: auteurOf(req) });
    sendFile(res, file);
  });
  r.get('/exports/csv', (req, res) => {
    const { perimetre, filters } = exportFilters(req.query);
    const file = exp.csv(perimetre || 'tous', filters);
    history.add({ action: 'export', resume: `Export CSV (${file.count} équipement(s))`, auteur: auteurOf(req) });
    sendFile(res, file);
  });
  r.get('/exports/glpi', async (req, res) => {
    const { perimetre, filters } = exportFilters(req.query);
    const file = await exp.glpi(perimetre || 'prets', filters);
    history.add({ action: 'export', resume: `Export GLPI (${file.count} équipement(s))`, auteur: auteurOf(req) });
    sendFile(res, file);
  });

  // --- Inventaire physique ----------------------------------------------
  const inv = inventaire;
  r.get('/inventaire/campagnes', (req, res) => res.json(inv.campagnes()));
  r.post('/inventaire/campagnes', (req, res) => res.status(201).json(inv.creerCampagne(req.body || {}, auteurOf(req))));
  r.get('/inventaire/campagnes/:id', (req, res) => res.json(inv.detail(req.params.id)));
  // Anomalies d'une campagne (doublons exacts, potentiels, conflits, fiches incomplètes ou incohérentes)
  r.get('/inventaire/campagnes/:id/anomalies', (req, res) => res.json(inv.anomaliesCampagne(req.params.id, req.query.type ? String(req.query.type) : null)));
  // Analyse d'un périmètre avant la création d'une campagne (lecture seule)
  r.post('/inventaire/analyse', (req, res) => res.json(inv.analysePerimetre(req.body?.perimetre || {}, req.body?.type ? String(req.body.type) : null)));
  r.put('/inventaire/campagnes/:id', (req, res) => res.json(inv.modifierCampagne(req.params.id, req.body || {}, auteurOf(req))));
  r.post('/inventaire/campagnes/:id/statut/:action', (req, res) => res.json(inv.changerStatut(req.params.id, req.params.action, auteurOf(req))));
  r.get('/inventaire/campagnes/:id/equipements', (req, res) => res.json(inv.liste(req.params.id, req.query)));
  r.get('/inventaire/campagnes/:id/recherche', (req, res) => res.json(inv.recherche(req.params.id, String(req.query.q || ''))));
  r.get('/inventaire/campagnes/:id/equipements/:eq', (req, res) => res.json(inv.ficheControle(req.params.id, req.params.eq)));
  r.post('/inventaire/campagnes/:id/controles', (req, res) => res.status(201).json(inv.controler(req.params.id, req.body || {}, auteurOf(req))));
  r.post('/inventaire/campagnes/:id/controles-lot', (req, res) => res.json(inv.controlerLot(req.params.id, req.body || {}, auteurOf(req))));
  r.get('/inventaire/campagnes/:id/historique', (req, res) => res.json(inv.historique(req.params.id, req.query.limit)));
  r.get('/inventaire/campagnes/:id/decouvertes', (req, res) => res.json(inv.decouvertes(req.params.id)));
  r.post('/inventaire/campagnes/:id/decouvertes', (req, res) => res.status(201).json(inv.creerDecouverte(req.params.id, req.body || {}, auteurOf(req))));
  r.put('/inventaire/decouvertes/:id', (req, res) => res.json(inv.modifierDecouverte(req.params.id, req.body || {}, auteurOf(req))));
  r.delete('/inventaire/decouvertes/:id', (req, res) => res.json(inv.supprimerDecouverte(req.params.id, auteurOf(req))));
  r.post('/inventaire/decouvertes/:id/fiche', (req, res) => res.status(201).json(inv.creerFiche(req.params.id, auteurOf(req))));
  r.post('/inventaire/controles/:id/ecarts', (req, res) => res.json(inv.deciderEcart(req.params.id, req.body || {}, auteurOf(req))));
  r.post('/inventaire/controles/:id/resoudre', (req, res) => res.json(inv.resoudreEcarts(req.params.id, req.body || {}, auteurOf(req))));
  r.post('/inventaire/controles/:id/annuler', (req, res) => res.json(inv.annulerControle(req.params.id, auteurOf(req))));
  r.post('/inventaire/controles/:id/observation', (req, res) => res.json(inv.observer(req.params.id, req.body || {}, auteurOf(req))));
  r.get('/inventaire/equipements/:id', (req, res) => res.json(inv.historiqueEquipement(req.params.id)));
  r.get('/inventaire/campagnes/:id/export.xlsx', async (req, res) => sendFile(res, await inv.exportExcel(req.params.id)));
  r.get('/inventaire/campagnes/:id/export.csv', (req, res) => sendFile(res, inv.exportCsv(req.params.id, String(req.query.liste || 'bilan'))));

  // --- Listes et paramètres ---------------------------------------------
  r.get('/listes', (req, res) => res.json(reference.getLists()));
  r.post('/listes', (req, res) => res.status(201).json(reference.addListValue(req.body?.categorie, req.body?.valeur)));
  r.put('/listes/ordre/:categorie', (req, res) => { reference.reorderList(req.params.categorie, req.body?.ids || []); res.json(reference.getLists()); });
  r.put('/listes/:id', (req, res) => res.json(reference.renameListValue(Number(req.params.id), req.body?.valeur, { fusion: Boolean(req.body?.fusion) })));
  // Familles et types d'équipement
  r.get('/categories', (req, res) => res.json(reference.getCategories()));
  r.post('/familles', (req, res) => res.status(201).json(reference.addFamily(req.body || {})));
  r.put('/familles-ordre', (req, res) => { reference.reorderFamilies(req.body?.cles); res.json(reference.getCategories()); });
  r.put('/familles/:cle', (req, res) => res.json(reference.updateFamily(req.params.cle, req.body || {})));
  r.post('/types', (req, res) => res.status(201).json(reference.addType(req.body || {})));
  r.put('/types', (req, res) => res.json(reference.updateType(String(req.body?.type || ''), req.body || {})));
  r.delete('/listes/:id', (req, res) => { reference.deleteListValue(Number(req.params.id)); res.status(204).end(); });
  r.get('/parametres', (req, res) => res.json(reference.context().settings));
  r.put('/parametres', (req, res) => res.json(reference.updateSettings(req.body || {})));

  // --- Sauvegarde --------------------------------------------------------
  r.get('/sauvegarde', (req, res) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parc-'));
    const file = path.join(dir, 'parc.db');
    try {
      db.prepare('VACUUM INTO ?').run(file);
      sendFile(res, {
        filename: `NexIT_sauvegarde_${new Date().toISOString().slice(0, 10)}.db`,
        contentType: 'application/octet-stream',
        buffer: fs.readFileSync(file),
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // --- Historique --------------------------------------------------------
  r.get('/historique', (req, res) => {
    res.json(history.list({
      action: req.query.action || undefined,
      equipement_id: req.query.equipement_id ? Number(req.query.equipement_id) : undefined,
      limit: Math.min(Number(req.query.limit) || 100, 500),
      offset: Number(req.query.offset) || 0,
    }));
  });

  r.use((req, res) => res.status(404).json({ message: 'Route API inconnue.' }));
  return r;
}

module.exports = { createApiRouter };
