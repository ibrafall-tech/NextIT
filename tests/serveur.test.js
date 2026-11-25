'use strict';
// API de bout en bout, sur une base en mémoire : mode local et édition réseau.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../server/app');
const { hacher, verifier, lireComptes } = require('../server/auth');

const BASE = { root: path.resolve(__dirname, '..'), port: 0, maxUploadMb: 20, backupKeep: 2, warnings: [] };

async function demarrer(config) {
  const { app, db } = createApp({ dbPath: ':memory:', config: { ...BASE, ...config } });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const url = `http://localhost:${server.address().port}`;
  return { url, fermer: () => { server.close(); db.close(); } };
}

test('mode local : import du fichier de démonstration, recherche par code immo', async () => {
  const s = await demarrer({ mode: 'local' });
  try {
    assert.deepEqual(await (await fetch(`${s.url}/api/session`)).json(), { mode: 'local', utilisateur: null });
    const form = new FormData();
    form.append('objet', 'Computer');
    form.append('fichier', new Blob([fs.readFileSync(path.join(__dirname, '..', 'exemples', 'glpi-demo.csv'))]), 'glpi-demo.csv');
    const an = await (await fetch(`${s.url}/api/imports`, { method: 'POST', body: form, headers: { 'X-Auteur': 'Test' } })).json();
    assert.ok(an.resume.nouveau > 100, 'lignes nouvelles');
    assert.equal(an.feuilles[0].colonnes.reconnues.find((c) => c.entete === 'Usager numéro').champ, 'num_immobilisation');
    const ok = await fetch(`${s.url}/api/imports/${an.id}/confirmer`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Auteur': 'Test' }, body: '{}' });
    assert.equal(ok.status, 200);
    const avecCode = an.lignes.find((l) => l.valeurs.num_immobilisation).valeurs.num_immobilisation;
    const r = await (await fetch(`${s.url}/api/recherche?q=${Number(avecCode)}`)).json();
    assert.ok(r.exacts.some((e) => e.num_immobilisation === avecCode), 'code immo trouvé sans les zéros de tête');
  } finally { s.fermer(); }
});

test('édition réseau : connexion obligatoire, auteur imposé, déconnexion', async () => {
  const comptes = `awa:${hacher('mot-de-passe-awa')}; karim:secret-karim-123`;
  const s = await demarrer({ mode: 'reseau', reseau: { comptes, secret: 'cle-de-test', cookieSecure: false, sessionHeures: 1, proxy: false } });
  try {
    assert.equal((await fetch(`${s.url}/api/inventaire/campagnes`)).status, 401);
    const page = await fetch(`${s.url}/`, { redirect: 'manual' });
    assert.equal(page.status, 302);
    assert.equal(page.headers.get('location'), '/connexion.html');
    assert.equal((await fetch(`${s.url}/connexion.html`)).status, 200);
    const sante = await (await fetch(`${s.url}/api/sante`)).json();
    assert.deepEqual(Object.keys(sante).sort(), ['application', 'ok'], 'aucun détail du serveur sans connexion');

    const mauvais = await fetch(`${s.url}/api/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nom: 'awa', mot_de_passe: 'faux' }) });
    assert.equal(mauvais.status, 401);
    const bon = await fetch(`${s.url}/api/connexion`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nom: 'AWA', mot_de_passe: 'mot-de-passe-awa' }) });
    assert.equal(bon.status, 200);
    const cookie = bon.headers.get('set-cookie').split(';')[0];
    assert.match(bon.headers.get('set-cookie'), /HttpOnly/);
    assert.match(bon.headers.get('set-cookie'), /SameSite=Strict/);

    const h = { cookie, 'Content-Type': 'application/json' };
    assert.deepEqual(await (await fetch(`${s.url}/api/session`, { headers: h })).json(), { mode: 'reseau', utilisateur: 'awa' });
    // L'auteur envoyé par le navigateur est ignoré : c'est le compte connecté qui est enregistré.
    const c = await (await fetch(`${s.url}/api/inventaire/campagnes`, { method: 'POST', headers: { ...h, 'X-Auteur': 'quelqu-un-d-autre' }, body: JSON.stringify({ nom: 'Test réseau' }) })).json();
    assert.equal(c.auteur, 'awa');
    // Écriture depuis une page d'un autre site : refusée.
    const xsite = await fetch(`${s.url}/api/inventaire/campagnes`, { method: 'POST', headers: { ...h, Origin: 'http://pirate.example' }, body: '{}' });
    assert.equal(xsite.status, 403);
    // Le serveur partagé ne s'arrête pas depuis l'interface.
    assert.equal((await fetch(`${s.url}/api/arreter`, { method: 'POST', headers: { ...h, 'X-NexIT': 'arreter' } })).status, 403);
    // Cookie falsifié : refusé.
    assert.equal((await fetch(`${s.url}/api/inventaire/campagnes`, { headers: { cookie: `${cookie}x` } })).status, 401);
    const fin = await fetch(`${s.url}/api/deconnexion`, { method: 'POST', headers: h });
    assert.equal(fin.status, 204);
    assert.match(fin.headers.get('set-cookie'), /Max-Age=0/);
  } finally { s.fermer(); }
});

test('édition réseau : refuse de démarrer sans compte', () => {
  assert.throws(() => createApp({ dbPath: ':memory:', config: { ...BASE, mode: 'reseau', reseau: { comptes: '', secret: 'x', sessionHeures: 1 } } }), /aucun compte/);
});

test('comptes : empreinte scrypt et mot de passe en clair', () => {
  const e = hacher('un-long-mot-de-passe');
  assert.ok(verifier(e, 'un-long-mot-de-passe'));
  assert.ok(!verifier(e, 'autre'));
  assert.ok(verifier('clair-123', 'clair-123'));
  const c = lireComptes('# commentaire\nawa:abc\n karim : def ; bad');
  assert.deepEqual([...c.keys()], ['awa', 'karim']);
});
