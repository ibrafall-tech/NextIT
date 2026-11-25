'use strict';
/**
 * Édition réseau : produit la ligne d'un compte avec l'empreinte de son mot de passe (scrypt),
 * à placer dans NEXIT_COMPTES ou dans le fichier NEXIT_COMPTES_FICHIER.
 *
 *   npm run mot-de-passe -- awa
 *   (le mot de passe est demandé sans être affiché ; seule la ligne du compte sort sur stdout)
 */
const readline = require('node:readline');
const { hacher } = require('../server/auth');

const nom = (process.argv[2] || '').trim();
if (!nom || nom.includes(':') || nom.includes(';')) {
  console.error('Usage : npm run mot-de-passe -- <nom>   (sans « : » ni « ; » dans le nom)');
  process.exit(1);
}

// L'invite et la saisie passent par la sortie d'erreur, la saisie est masquée sur un terminal.
const rl = readline.createInterface({ input: process.stdin, output: process.stderr, terminal: Boolean(process.stdin.isTTY) });
const PROMPT = 'Mot de passe : ';
rl._writeToOutput = (s) => { if (s === PROMPT || s.includes('\n')) process.stderr.write(s); };
rl.question(PROMPT, (mdp) => {
  rl.close();
  process.stderr.write('\n');
  if (String(mdp).length < 10) {
    console.error('Mot de passe trop court : 10 caractères au moins.');
    process.exit(1);
  }
  process.stdout.write(`${nom}:${hacher(mdp)}\n`);
});
