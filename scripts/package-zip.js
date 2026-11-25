'use strict';
/**
 * Fabrique l'archive à distribuer : dist/NexIT.zip
 *
 *   NexIT/NexIT.exe        lanceur Windows (launcher/NexIT.exe)
 *   NexIT/LISEZMOI.txt     mode d'emploi (launcher/LISEZMOI.txt)
 *   NexIT/app/             serveur, interface, dépendances de production
 *   NexIT/app/runtime/     node.exe : copie du Node.js qui exécute ce script (Windows x64)
 *
 * Aucune donnée n'est incluse. Usage (sous Windows, après `npm install`) :  npm run package
 */
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const archiver = require('archiver');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const BUILD = path.join(DIST, 'NexIT');
const APP = path.join(BUILD, 'app');

if (process.platform !== 'win32') {
  console.error('Le zip contient le moteur Node.js pour Windows : lancez cette commande sous Windows.');
  process.exit(1);
}

const copy = (from, to) => fs.cpSync(path.join(ROOT, from), to, { recursive: true });

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(APP, 'runtime'), { recursive: true });

// Application (sans données, tests, scripts de dev ni déploiement réseau)
for (const item of ['server', 'public', 'docs', 'package.json', 'package-lock.json', '.env.example', 'README.md', 'Inventaire_Parc_Informatique.xlsx']) {
  copy(item, path.join(APP, item));
}
fs.rmSync(path.join(APP, 'docs', 'captures'), { recursive: true, force: true });

// Dépendances de production uniquement
console.log('Installation des dépendances de production…');
execSync('npm ci --omit=dev --no-audit --no-fund', { cwd: APP, stdio: 'inherit' });

// Moteur Node.js embarqué : celui qui exécute ce script
fs.copyFileSync(process.execPath, path.join(APP, 'runtime', 'node.exe'));
fs.writeFileSync(path.join(APP, 'runtime', 'LISEZMOI.txt'),
  `node.exe : Node.js ${process.version} (${process.arch}), https://nodejs.org\r\n`
  + `Distribué sous licence MIT. Licence complète et composants tiers :\r\n`
  + `https://github.com/nodejs/node/blob/${process.version}/LICENSE\r\n`);

// Lanceur et mode d'emploi
fs.copyFileSync(path.join(ROOT, 'launcher', 'NexIT.exe'), path.join(BUILD, 'NexIT.exe'));
fs.copyFileSync(path.join(ROOT, 'launcher', 'LISEZMOI.txt'), path.join(BUILD, 'LISEZMOI.txt'));

// Archive : chemins avec « / » (lisible par l'Explorateur, 7-Zip, WinRAR…)
const out = path.join(DIST, 'NexIT.zip');
const archive = archiver('zip', { zlib: { level: 9 } });
const stream = fs.createWriteStream(out);
archive.pipe(stream);
archive.directory(BUILD, 'NexIT');
stream.on('close', () => console.log(`Archive prête : ${out} (${(archive.pointer() / 1048576).toFixed(1)} Mo)`));
archive.on('error', (err) => { throw err; });
archive.finalize();
