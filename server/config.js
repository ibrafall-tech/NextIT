'use strict';
/**
 * Configuration de l'application, lue depuis les variables d'environnement
 * (fichier .env facultatif à la racine du projet).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^["']|["']$/g, '');
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}

loadDotEnv(path.join(ROOT, '.env'));

/**
 * Outil strictement local : le serveur n'écoute que sur ce poste (127.0.0.1), quelle que soit la
 * configuration. Il n'existe aucun réglage pour l'ouvrir au réseau.
 */
const LOOPBACK_HOST = '127.0.0.1';

/** Un chemin réseau (\\serveur\partage ou //serveur/partage) est refusé : la base et les sauvegardes restent sur ce poste. */
const isNetworkPath = (p) => /^(\\\\|\/\/)/.test(p);
const warnings = [];
function localPath(value, fallback, label) {
  if (value && isNetworkPath(value)) {
    warnings.push(`${label} « ${value} » est un chemin réseau : ignoré, NexIT garde ses données sur ce poste.`);
    value = null;
  }
  return path.resolve(ROOT, value || fallback);
}

/**
 * Deux modes :
 *  - local (par défaut) : un seul poste, écoute sur 127.0.0.1, sans compte. HOST est ignoré.
 *  - reseau (NEXIT_MODE=reseau) : édition réseau, à activer explicitement. Écoute sur HOST
 *    (0.0.0.0 par défaut) et exige une connexion avec un compte (NEXIT_COMPTES ou
 *    NEXIT_COMPTES_FICHIER). Voir deploiement-reseau/README.md.
 */
const mode = String(process.env.NEXIT_MODE || 'local').toLowerCase() === 'reseau' ? 'reseau' : 'local';

if (mode === 'local' && process.env.HOST && process.env.HOST !== LOOPBACK_HOST && process.env.HOST !== 'localhost') {
  warnings.push(`HOST=${process.env.HOST} ignoré : NexIT n'est accessible que depuis ce poste (127.0.0.1). Pour un usage en réseau : NEXIT_MODE=reseau.`);
}

function lireComptes() {
  if (process.env.NEXIT_COMPTES_FICHIER) {
    return fs.readFileSync(path.resolve(ROOT, process.env.NEXIT_COMPTES_FICHIER), 'utf8');
  }
  return process.env.NEXIT_COMPTES || '';
}

const config = {
  root: ROOT,
  mode,
  // Port peu courant, pour ne pas entrer en conflit avec d'autres logiciels (3000, 8080… sont très utilisés).
  port: Number(process.env.PORT) || 41730,
  host: mode === 'reseau' ? (process.env.HOST || '0.0.0.0') : LOOPBACK_HOST,
  reseau: mode === 'reseau' ? {
    comptes: lireComptes(),
    // Clé de signature des sessions : à fixer pour que les connexions survivent à un redémarrage.
    secret: process.env.NEXIT_SECRET || null,
    // Cookie « Secure » : à activer quand NexIT est servi en HTTPS (derrière un proxy).
    cookieSecure: ['1', 'true', 'oui'].includes(String(process.env.NEXIT_COOKIE_SECURE || '').toLowerCase()),
    sessionHeures: Number(process.env.NEXIT_SESSION_HEURES) || 12,
    // Derrière un proxy (Caddy, Nginx…) : adresse du client lue dans X-Forwarded-For.
    proxy: ['1', 'true', 'oui'].includes(String(process.env.NEXIT_DERRIERE_PROXY || '').toLowerCase()),
  } : null,
  dbPath: localPath(process.env.DB_PATH, 'data/inventaire.db', 'DB_PATH'),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB) || 20,
  backupDir: localPath(process.env.BACKUP_DIR, 'data/sauvegardes', 'BACKUP_DIR'),
  backupKeep: Number(process.env.BACKUP_KEEP) || 14,
  warnings,
};

module.exports = config;
module.exports.isNetworkPath = isNetworkPath;
