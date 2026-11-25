'use strict';
/** Point d'entrée : démarre le serveur HTTP. */
const config = require('./config');
const { createApp } = require('./app');

let created;
try {
  created = createApp({ config });
} catch (err) {
  console.error(`NexIT ne peut pas démarrer : ${err.message}`);
  process.exit(1);
}
const { app, db, services } = created;
// Relevé du parc, contrôle d'intégrité et sauvegarde : au démarrage puis chaque heure.
services.upkeep.start();

for (const w of [...config.warnings, ...(services.auth?.avertissements || [])]) console.warn(`Attention : ${w}`);

// Mode local : toujours 127.0.0.1, aucun autre ordinateur ne peut joindre l'outil.
// Mode réseau : écoute sur HOST, connexion obligatoire.
const server = app.listen(config.port, config.host, () => {
  if (config.mode === 'reseau') console.log(`NexIT (édition réseau) démarré : http://${config.host}:${config.port} · ${services.auth.comptes} compte(s), connexion obligatoire`);
  else console.log(`NexIT démarré : http://localhost:${config.port} (accessible uniquement depuis ce poste)`);
  console.log(`Base de données : ${config.dbPath}`);
  console.log(`Sauvegardes : ${config.backupDir}`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') console.error(`Le port ${config.port} est déjà utilisé par un autre programme : NexIT ne peut pas démarrer.`);
  else console.error(err);
  services.upkeep.stop();
  db.close();
  process.exit(2);
});

/** Arrêt propre : plus de nouvelles requêtes, base refermée (le journal WAL est intégré au fichier). */
let stopping = false;
function shutdown(origine = 'signal') {
  if (stopping) return;
  stopping = true;
  console.log(`Arrêt de NexIT (${origine}).`);
  services.upkeep.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeAllConnections();
  setTimeout(() => process.exit(0), 5000).unref();
}
services.shutdown = shutdown;
process.on('SIGINT', () => shutdown('signal'));
process.on('SIGTERM', () => shutdown('signal'));
