'use strict';
/**
 * Données de démonstration, entièrement fictives.
 *
 *   npm run demo                 lance NexIT sur une base de démonstration (data/demo/), prête à explorer :
 *                                parc importé depuis exemples/glpi-demo.csv, campagne en cours avec des
 *                                contrôles, des écarts, des introuvables et des équipements découverts.
 *   npm run demo -- --csv        régénère seulement exemples/glpi-demo.csv (même graine : même fichier).
 *   npm run demo -- --reset      repart d'une base de démonstration neuve.
 *
 * Les noms, numéros de série, codes immo et lieux sont inventés. Le fichier imite un export GLPI
 * d'ordinateurs (colonnes, statuts libres, lieux hiérarchiques, « Usager numéro » = code immo).
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const CSV = path.join(ROOT, 'exemples', 'glpi-demo.csv');
const DEMO_DIR = path.join(ROOT, 'data', 'demo');

// Générateur pseudo-aléatoire à graine fixe : le fichier produit est toujours le même.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r = rng(20261125);
const pick = (arr) => arr[Math.floor(r() * arr.length)];
const weighted = (pairs) => { const tot = pairs.reduce((s, [, w]) => s + w, 0); let x = r() * tot; for (const [v, w] of pairs) { x -= w; if (x < 0) return v; } return pairs[0][0]; };
const pad = (n, w) => String(n).padStart(w, '0');
const alnum = (n, alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789') => Array.from({ length: n }, () => alphabet[Math.floor(r() * alphabet.length)]).join('');

const PRENOMS = ['Awa', 'Karim', 'Fatou', 'Ibou', 'Mariama', 'Cheikh', 'Aminata', 'Pape', 'Khady', 'Ousseynou', 'Ndeye', 'Babacar', 'Coumba', 'Lamine', 'Aïssatou', 'Modou', 'Sokhna', 'Alioune', 'Rokhaya', 'Serigne', 'Adja', 'Mamadou', 'Binta', 'Assane', 'Yacine', 'Omar', 'Astou', 'Malick'];
const NOMS = ['NDIAYE', 'BA', 'DIALLO', 'SECK', 'GUEYE', 'CISSE', 'SY', 'KANE', 'THIAM', 'MBAYE', 'NIANG', 'SOW', 'DIOUF', 'FAYE', 'SARR', 'TOURE', 'CAMARA', 'DIENG', 'LY', 'WADE', 'NDOYE', 'BADJI'];
const LIEUX = [
  ['SIEGE/DIRECTION', 10], ['SIEGE/INFORMATIQUE', 22], ['SIEGE/COMPTABILITE', 14], ['SIEGE/RESSOURCES HUMAINES', 9],
  ['BAT B RDC', 12], ['BAT B 1IER ETAGE/ACHATS', 11], ['ATELIER MECANIQUE', 8], ['MAGASIN CENTRAL', 9],
  ['AGENCE NORD', 13], ['AGENCE SUD', 12], ['SALLE SERVEUR', 6], ['LABORATOIRE', 6],
];
const MODELES = {
  PORTABLE: [['HP EliteBook 840 G9', 'HP', '5CG'], ['HP ProBook 450 G10', 'HP', '5CD'], ['Lenovo ThinkPad T14 Gen 4', 'Lenovo', 'PF'], ['Dell Latitude 5440', 'Dell', ''], ['Microsoft Surface Pro 9', 'Microsoft', '0F']],
  DESKTOP: [['HP ProDesk 400 G7 MT', 'HP', 'CZC'], ['HP Elite Tower 800 G9', 'HP', 'CZC'], ['Dell OptiPlex 7010', 'Dell', ''], ['Lenovo ThinkCentre M70q Gen 4', 'Lenovo', 'MJ']],
  SERVEUR: [['HP ProLiant DL380 Gen10', 'HP', 'CZJ'], ['Dell PowerEdge R650', 'Dell', '']],
  TABLETTE: [['Samsung Galaxy Tab A8', 'Samsung', 'R9'], ['Apple iPad 10', 'Apple', 'DMP']],
};
const OS = { PORTABLE: ['WINDOWS 11 PRO 64 BITS', 'WINDOWS 10 PRO 64 BITS'], DESKTOP: ['WINDOWS 11 PRO 64 BITS', 'WINDOWS 10 PRO 64 BITS'], SERVEUR: ['WINDOWS SERVER 2022', 'UBUNTU SERVER 22.04'], TABLETTE: ['ANDROID 14', 'IPADOS 17'] };
const SIGLE = { 'SIEGE/DIRECTION': 'DIR', 'SIEGE/INFORMATIQUE': 'DSI', 'SIEGE/COMPTABILITE': 'CPT', 'SIEGE/RESSOURCES HUMAINES': 'RH', 'BAT B RDC': 'BBR', 'BAT B 1IER ETAGE/ACHATS': 'ACH', 'ATELIER MECANIQUE': 'ATM', 'MAGASIN CENTRAL': 'MAG', 'AGENCE NORD': 'AGN', 'AGENCE SUD': 'AGS', 'SALLE SERVEUR': 'SRV', LABORATOIRE: 'LAB' };

function serie(prefixe, marque) {
  if (marque === 'Dell') return alnum(7);
  if (marque === 'Apple') return `${prefixe}${alnum(9)}`;
  return `${prefixe}${alnum(10 - prefixe.length)}`;
}

function genererCsv() {
  const cols = ['Nom', "Système d'exploitation - Nom", 'Lieu', 'Statut', 'Utilisateur', 'Usager numéro', "Numéro d'inventaire", 'Numéro de série', 'UUID', 'Modèle', 'Commentaires', 'ID', 'Type', 'Usager', 'Date de création'];
  const lignes = [];
  const series = [];
  let id = 100;
  let immo = 1200;
  const lots = ['BC-2021-0147 / FOURNISSEUR A', 'BC-2022-0311 / FOURNISSEUR B', 'BC-2023-0086 / FOURNISSEUR A', 'BC-2024-0219 / FOURNISSEUR C'];
  for (const [lieu, n] of LIEUX) {
    for (let i = 0; i < n; i++) {
      id++;
      const type = lieu === 'SALLE SERVEUR' ? 'SERVEUR' : weighted([['PORTABLE', 48], ['DESKTOP', 42], ['TABLETTE', 4], ['SERVEUR', 1]]);
      const [modele, marque, prefixe] = pick(MODELES[type]);
      const statut = weighted([['Production', 72], ['Stock - Bon Etat', 9], ['Stock - Nouveau', 3], ['Panne', 7], ['Rebut', 5], ['Cession', 2], ['PERDU', 2]]);
      const personne = `${pick(NOMS)} ${pick(PRENOMS)}`;
      const sortie = ['Rebut', 'Cession', 'PERDU'].includes(statut);
      const utilisateur = sortie ? (r() < 0.6 ? 'Rebut' : '') : statut.startsWith('Stock') ? (r() < 0.25 ? personne : '') : personne;
      const annee = type === 'SERVEUR' ? 2020 + Math.floor(r() * 4) : 2018 + Math.floor(r() * 7);
      const nom = type === 'SERVEUR' ? `SRV-${pick(['FICHIERS', 'AD', 'SAUVEGARDE', 'APPLI', 'BDD'])}-${pad(i + 1, 2)}`
        : `${type === 'PORTABLE' ? 'LW' : type === 'TABLETTE' ? 'TB' : 'DW'}${String(annee).slice(2)}-${SIGLE[lieu]}${pad(Math.floor(r() * 900) + 100, 3)}`;
      const sn = serie(prefixe, marque);
      series.push(sn);
      // Code immo (« Usager numéro ») : présent sur 85 % des machines, sur 7 chiffres avec zéros de tête.
      const code = r() < 0.85 ? pad(immo += 1 + Math.floor(r() * 3), 7) : '';
      const date = r() < 0.5 ? `${pad(1 + Math.floor(r() * 28), 2)}/${pad(1 + Math.floor(r() * 12), 2)}/${annee}` : r() < 0.5 ? `${pad(1 + Math.floor(r() * 12), 2)}/${annee}` : String(annee);
      const commentaire = [`${modele} (CPU : Intel(R) Core i5 # RAM : ${pick(['8', '16', '32'])} Go # DD : ${pick(['256', '512'])} Go)`, code && r() < 0.25 ? `IMMO => ${code}` : ''].filter(Boolean).join('\n');
      lignes.push([nom, OS[type][Math.floor(r() * OS[type].length)], sortie && r() < 0.5 ? statut.toUpperCase() : lieu, statut, utilisateur, code, r() < 0.4 ? pick(lots) : '', sn, date, modele, commentaire, String(id), type, sortie ? 'Rebut' : '', `${annee}-0${1 + Math.floor(r() * 8)}-1${Math.floor(r() * 9)} 09:${pad(Math.floor(r() * 60), 2)}`]);
    }
  }
  // Anomalies volontaires, pour montrer les contrôles de NexIT :
  // une machine enregistrée deux fois dans GLPI (même N° de série, deux ID),
  const double = [...lignes[5]];
  double[10] = 'Doublon créé par erreur';
  double[11] = String(++id);
  lignes.push(double);
  // un N° de série générique,
  lignes[17][7] = 'N/A';
  // un équipement en stock encore affecté à une personne,
  lignes[30][3] = 'Stock - Bon Etat';
  lignes[30][4] = 'KANE Coumba';
  // et une machine sans code immo dans la zone Agence Nord (déjà le cas pour ~15 %).
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const texte = [cols, ...lignes].map((l) => l.map(esc).join(';')).join('\r\n');
  fs.mkdirSync(path.dirname(CSV), { recursive: true });
  fs.writeFileSync(CSV, `﻿${texte}\r\n`, 'utf8');
  return lignes.length;
}

async function preparerBase() {
  const reset = process.argv.includes('--reset');
  if (reset) fs.rmSync(DEMO_DIR, { recursive: true, force: true });
  fs.mkdirSync(DEMO_DIR, { recursive: true });
  // Port à part : la démonstration peut tourner à côté d'un NexIT installé (41730).
  if (!process.env.PORT) process.env.PORT = '41731';
  process.env.DB_PATH = path.join(DEMO_DIR, 'inventaire.db');
  process.env.BACKUP_DIR = path.join(DEMO_DIR, 'sauvegardes');
  const config = require('../server/config');
  const { createApp } = require('../server/app');
  const ctx = createApp({ config });
  const { services } = ctx;
  if (services.repos.equipments.all().length) return ctx; // base déjà préparée

  if (!fs.existsSync(CSV)) genererCsv();
  const auteur = 'Awa Ndiaye';
  const an = await services.imports.analyse(fs.readFileSync(CSV), 'glpi-demo.csv', auteur, { objet: 'Computer' });
  // Les lieux de sortie (REBUT, CESSION, PERDU) ne sont pas des zones ; les autres lieux deviennent des sites.
  services.imports.confirm(an.id, {}, auteur);

  // Une campagne terminée l'an dernier, et la campagne annuelle en cours.
  const ancienne = services.inventaire.creerCampagne({ nom: 'Recensement Agence Sud 2025', date_debut: '2025-11-03', perimetre: { sites: ['AGENCE SUD'] }, demarrer: true }, 'Karim Ba');
  const a = services.analysis.get();
  for (const e of a.items.filter((x) => x.site === 'AGENCE SUD')) {
    services.inventaire.controler(ancienne.id, { equipement_id: e.id, resultat: 'conforme', constate: {} }, 'Karim Ba', { leger: true });
  }
  services.inventaire.changerStatut(ancienne.id, 'terminer', 'Karim Ba');

  const camp = services.inventaire.creerCampagne({ nom: 'Inventaire annuel 2026', date_debut: '2026-11-17', demarrer: true }, auteur);
  const membres = services.inventaire.liste(camp.id, { pageSize: 1000 }).items;
  let i = 0;
  for (const e of membres) {
    i++;
    const tech = i % 3 === 0 ? 'Karim Ba' : auteur;
    if (['SIEGE/INFORMATIQUE', 'SIEGE/DIRECTION', 'SIEGE/COMPTABILITE'].includes(e.site)) {
      if (i % 11 === 0) services.inventaire.controler(camp.id, { equipement_id: e.id, resultat: 'introuvable', motif: 'Bureau vide, utilisateur absent' }, tech, { leger: true });
      else if (i % 7 === 0) services.inventaire.controler(camp.id, { equipement_id: e.id, resultat: 'conforme', constate: { emplacement: `Bureau ${100 + (i % 40)}`, utilisateur: e.utilisateur }, etat_constate: e.situation === 'panne' ? 'production' : undefined }, tech, { leger: true });
      else if (i % 13 === 0) services.inventaire.controler(camp.id, { equipement_id: e.id, resultat: 'reporte', motif: 'Salle fermée' }, tech, { leger: true });
      else services.inventaire.controler(camp.id, { equipement_id: e.id, resultat: 'conforme', constate: {}, etat_constate: e.situation === 'reforme' ? undefined : e.situation }, tech, { leger: true });
    } else if (e.site === 'BAT B RDC' && i % 2 === 0) {
      services.inventaire.controler(camp.id, { equipement_id: e.id, resultat: 'conforme', constate: { utilisateur: i % 4 === 0 ? 'SOW Malick' : e.utilisateur } }, tech, { leger: true });
    }
  }
  // Une différence déjà décidée (la fiche est corrigée), les autres restent à décider.
  const ecart = services.inventaire.liste(camp.id, { statut: 'ecart', pageSize: 5 }).items[0];
  if (ecart?.controle) {
    const det = services.inventaire.ficheControle(camp.id, ecart.id).historique.find((h) => h.actif && h.campagne_id === camp.id);
    if (det?.ecarts?.[0]) services.inventaire.deciderEcart(det.id, { champ: det.ecarts[0].champ, decision: 'corriger' }, auteur);
  }
  // Deux équipements trouvés sur place, absents de GLPI.
  services.inventaire.creerDecouverte(camp.id, { type_equipement: 'Ordinateur portable', marque: 'HP', modele: 'HP ProBook 450 G10', num_serie: '5CDDEMO0001', num_immobilisation: '0009901', site: 'SIEGE/INFORMATIQUE', emplacement: 'Bureau 112', utilisateur: 'NIANG Astou' }, auteur);
  services.inventaire.creerDecouverte(camp.id, { type_equipement: 'Écran', marque: 'Dell', modele: 'Dell P2423', num_serie: 'CNDEMO0002', site: 'SIEGE/DIRECTION', emplacement: 'Salle de réunion' }, 'Karim Ba');
  return ctx;
}

async function main() {
  if (process.argv.includes('--csv')) {
    console.log(`${genererCsv()} lignes écrites dans ${path.relative(ROOT, CSV)} (données fictives).`);
    return;
  }
  const { app, services } = await preparerBase();
  const config = require('../server/config');
  const port = config.port;
  app.listen(port, '127.0.0.1', () => {
    const k = services.inventaire.campagnes();
    console.log(`NexIT (démonstration, données fictives) : http://localhost:${port}`);
    console.log(`Base de démonstration : ${path.relative(ROOT, process.env.DB_PATH)} · ${services.repos.equipments.all().length} équipements · ${k.items.length} campagnes`);
    console.log('Astuce : indiquez « Awa Ndiaye » comme nom de technicien. Ctrl+C pour arrêter.');
  });
}

main().catch((err) => { console.error(err); process.exit(1); });
