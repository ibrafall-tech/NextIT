'use strict';
/**
 * Assemblage de l'application : base de données -> dépôts -> services ->
 * routes API + interface web statique.
 */
const path = require('node:path');
const express = require('express');
const compression = require('compression');
const { openDatabase } = require('./db/connection');
const { createRepositories } = require('./repositories');
const { createReferenceService } = require('./services/referenceService');
const { createAnalysisService } = require('./services/analysisService');
const { createEquipmentService } = require('./services/equipmentService');
const { createDuplicateService } = require('./services/duplicateService');
const { createMaintenanceService } = require('./services/maintenanceService');
const { createPanneService } = require('./services/panneService');
const { createDashboardService } = require('./services/dashboardService');
const { createImportService } = require('./services/importService');
const { createExportService } = require('./services/exportService');
const { createUpkeepService } = require('./services/upkeepService');
const { createInventoryService } = require('./services/inventaireService');
const { createApiRouter } = require('./routes/api');
const defaultConfig = require('./config');
const { createAuth } = require('./auth');

function createServices(db) {
  const repos = createRepositories(db);
  // Toute écriture change `version`, ce qui invalide le cache d'analyse. Les changements de la vie
  // courante (pannes, situation, maintenance) passent par bumpOps : ils ne touchent pas aux
  // identifiants des fiches, donc la détection des doublons n'est pas relancée.
  const state = {
    version: 0,
    identity: 0,
    bump() { this.version++; this.identity++; },
    bumpOps() { this.version++; },
  };
  const deps = { db, repos, state };
  const reference = createReferenceService(deps);
  const analysis = createAnalysisService({ ...deps, reference });
  const pannes = createPanneService(deps);
  const equipments = createEquipmentService({ ...deps, reference, analysis, pannes });
  return {
    db,
    pannes,
    repos,
    reference,
    analysis,
    equipments,
    duplicates: createDuplicateService({ ...deps, analysis, equipments }),
    maintenance: createMaintenanceService({ ...deps, reference }),
    dashboard: createDashboardService({ ...deps, analysis }),
    imports: createImportService({ ...deps, reference, analysis }),
    exports: createExportService({ ...deps, analysis, equipments }),
    inventaire: createInventoryService({ ...deps, reference, analysis, equipments }),
    history: repos.history,
  };
}

function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Requête invalide : le contenu JSON est mal formé.' });
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ message: 'Fichier trop volumineux.' });
  if (err.name === 'MulterError') return res.status(400).json({ message: `Envoi du fichier impossible (${err.message}).` });
  const status = err.status || 500;
  if (status >= 500) {
    console.error(err);
    return res.status(500).json({ message: 'Erreur interne du serveur. Consultez les journaux du serveur pour le détail.' });
  }
  const body = { message: err.message };
  if (err.errors) body.erreurs = err.errors;
  if (err.feuilles) body.feuilles = err.feuilles;
  if (err.existants) body.existants = err.existants;
  return res.status(status).json(body);
}

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Garde-fou « strictement local » : la requête doit venir de ce poste et viser localhost.
 * Le contrôle de l'en-tête Host bloque aussi un site web qui tenterait de joindre l'outil
 * par un nom de domaine pointant vers 127.0.0.1 (DNS rebinding).
 */
function localOnly(req, res, next) {
  const hostname = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  const refuse = () => res.status(403).type('text/plain; charset=utf-8').send("Accès refusé : NexIT ne fonctionne que sur ce poste, à l'adresse http://localhost.");
  if (!LOOPBACK_ADDRESSES.has(req.socket.remoteAddress) || !LOCAL_HOSTNAMES.has(hostname)) return refuse();
  // Une page d'un autre site ouverte dans le navigateur ne peut rien modifier (ni arrêter NexIT).
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (req.headers['sec-fetch-site'] === 'cross-site') return refuse();
    const origin = req.headers.origin;
    if (origin) {
      let originHost = null;
      try { originHost = new URL(origin).hostname.toLowerCase(); } catch { /* origine illisible */ }
      if (!originHost || !LOCAL_HOSTNAMES.has(originHost)) return refuse();
    }
  }
  return next();
}

function createApp({ dbPath, config = defaultConfig } = {}) {
  const file = dbPath || config.dbPath;
  const db = openDatabase(file);
  const services = createServices(db);
  services.upkeep = createUpkeepService({
    db,
    dashboard: services.dashboard,
    dbPath: file,
    backupDir: dbPath ? path.join(path.dirname(file), 'sauvegardes') : config.backupDir,
    backupKeep: config.backupKeep,
  });
  const app = express();
  app.disable('x-powered-by');
  // Mode local : ce poste seulement. Mode réseau : connexion obligatoire (voir server/auth.js).
  const auth = config.mode === 'reseau' ? createAuth(config.reseau) : null;
  services.auth = auth;
  if (auth && config.reseau.proxy) app.set('trust proxy', true);
  app.use(auth ? auth.middleware : localOnly);
  app.use(compression());
  app.use(express.json({ limit: '10mb' }));
  const session = express.Router();
  if (auth) auth.routes(session);
  else session.get('/session', (req, res) => res.json({ mode: 'local', utilisateur: null }));
  app.use('/api', session);
  app.use('/api', createApiRouter(services, config));
  // no-cache : le navigateur revalide les fichiers de l'interface à chaque chargement (ETag).
  app.use(express.static(path.join(config.root, 'public'), { index: 'index.html', setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  app.use(errorHandler);
  return { app, db, services };
}

module.exports = { createApp };
