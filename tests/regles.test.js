'use strict';
// Règles métier pures (sans base ni serveur).
const test = require('node:test');
const assert = require('node:assert/strict');
const { immoKey, termMatches } = require('../server/domain/normalize');
const { compare } = require('../server/domain/inventaire');
const { translateGlpiRow } = require('../server/domain/glpi');
const { exactKey, detectGroups } = require('../server/domain/duplicates');

test('code immo : zéros de tête, espaces, lettre O et valeurs vides', () => {
  assert.equal(immoKey('0001234'), '1234');
  assert.equal(immoKey(' 1234 '), '1234');
  assert.equal(immoKey('OOO1234'), '1234');
  assert.equal(immoKey('000'), null);
  assert.equal(immoKey(''), null);
  assert.equal(immoKey('IMMO-2025-0142'), 'IMMO-2025-0142');
});

test('recherche : un numéro avec ou sans zéros de tête trouve la même fiche', () => {
  assert.ok(termMatches('pc-01 | 0001234', '1234'));
  assert.ok(termMatches('pc-01 | 1234', '0001234'));
  assert.ok(!termMatches('pc-01 | 1235', '0001234'));
});

test('contrôle : « 1234 » constaté face à « 0001234 » enregistré n\'est pas un écart', () => {
  assert.deepEqual(compare({ num_immobilisation: '0001234' }, { num_immobilisation: '1234' }), []);
  assert.equal(compare({ num_immobilisation: '0001234' }, { num_immobilisation: '1235' }).length, 1);
  assert.deepEqual(compare({ site: 'Bureau  A' }, { site: 'bureau a' }), []);
});

test('import GLPI : Usager numéro, date dans le champ UUID, valeurs génériques', () => {
  const t = translateGlpiRow({ num_immobilisation: '0001234', uuid: '12/03/2021', utilisateur: 'Rebut', statut: 'Stock - Nouveau' });
  assert.equal(t.raw.num_immobilisation, '0001234');
  assert.equal(t.raw.date_achat, '2021-03-12');
  assert.equal(t.raw.utilisateur, null);
  assert.equal(t.raw.statut, 'En stock');
  assert.equal(t.raw.etat, 'Neuf');
  assert.equal(translateGlpiRow({ num_immobilisation: 'PAS DE IMMO' }).raw.num_immobilisation, null);
  // Une année seule reste en observation : le jour n'est pas connu, rien n'est inventé.
  const annee = translateGlpiRow({ uuid: '2019' });
  assert.equal(annee.raw.date_achat, undefined);
  assert.match(annee.raw.observations, /Champ UUID : 2019/);
});

test('doublons : correspondances exactes seulement', () => {
  assert.equal(exactKey('N/A'), null);
  assert.notEqual(exactKey('CZC627927G'), exactKey('CZC627927T'));
  const groupes = detectGroups([
    { id: 1, num_serie: 'ABC12345' }, { id: 2, num_serie: ' abc12345 ' }, { id: 3, num_serie: 'ABC12346' },
  ]);
  assert.equal(groupes.length, 1);
  assert.deepEqual(groupes[0].ids, [1, 2]);
  assert.equal(groupes[0].nature, 'exact');
});
