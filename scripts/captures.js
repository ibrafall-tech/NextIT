'use strict';
/**
 * Captures d'écran de la documentation (docs/captures/*.png), prises sur la démonstration.
 *
 *   npm run demo                 (dans un premier terminal : NexIT de démonstration sur le port 41731)
 *   npm run captures             (dans un second : Chrome ou Edge sans fenêtre, 1440 × 900)
 *
 * Pilote le navigateur par le protocole DevTools (WebSocket intégré à Node ≥ 22), sans dépendance.
 * Variables : NEXIT_DEMO (adresse, http://localhost:41731 par défaut), NAVIGATEUR (chemin de chrome/msedge).
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const BASE = process.env.NEXIT_DEMO || 'http://localhost:41731';
const OUT = path.resolve(__dirname, '..', 'docs', 'captures');
const L = 1440;
const H = 900;
const PORT_DEBUG = 9333;

const CANDIDATS = [
  process.env.NAVIGATEUR,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const NAV = CANDIDATS.find((p) => fs.existsSync(p));
if (!NAV) { console.error('Chrome ou Edge introuvable : indiquez son chemin dans NAVIGATEUR.'); process.exit(1); }

const attendre = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (p) => (await fetch(`${BASE}/api${p}`)).json();

async function main() {
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), 'nexit-captures-'));
  const nav = spawn(NAV, ['--headless=new', `--remote-debugging-port=${PORT_DEBUG}`, `--user-data-dir=${profil}`, `--window-size=${L},${H}`, '--hide-scrollbars', '--force-color-profile=srgb', '--lang=fr-FR', 'about:blank'], { stdio: 'ignore' });
  try {
    let cible = null;
    for (let i = 0; i < 50 && !cible; i++) {
      await attendre(200);
      try { cible = (await (await fetch(`http://127.0.0.1:${PORT_DEBUG}/json`)).json()).find((t) => t.type === 'page'); } catch { /* pas encore prêt */ }
    }
    if (!cible) throw new Error('Le navigateur ne répond pas.');
    const ws = new WebSocket(cible.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let n = 0;
    const attente = new Map();
    ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && attente.has(m.id)) { attente.get(m.id)(m); attente.delete(m.id); } };
    const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; attente.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
    const evaluer = async (expr) => (await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const touche = async (key, opts = {}) => {
      await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, ...opts });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, ...opts });
    };

    await cdp('Page.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width: L, height: H, deviceScaleFactor: 1, mobile: false });
    // Le nom du technicien est connu, comme sur un poste en service.
    await cdp('Page.navigate', { url: `${BASE}/` });
    await attendre(1500);
    await evaluer("localStorage.setItem('auteur', 'Awa Ndiaye'); localStorage.setItem('nx-enchainer', '0'); true");

    const ecart = (await api('/inventaire/campagnes?')).items.find((c) => c.statut === 'en_cours');
    const ecarts = (await api(`/inventaire/campagnes/${ecart.id}/equipements?statut=ecart&pageSize=20`)).items;
    const avecEcart = ecarts.find((e) => e.controle && !e.controle.ecarts_resolus) || ecarts[0];
    const doublon = (await api(`/inventaire/campagnes/${ecart.id}/anomalies?type=exact`)).items[0];
    const terminee = (await api('/inventaire/campagnes')).items.find((c) => c.statut === 'terminee');

    const pages = [
      ['01-accueil', '#/inventaire'],
      ['02-inventorier-types', '#/inventaire/liste'],
      ['03-inventorier-zones', '#/inventaire/liste?type=*'],
      ['04-inventorier-liste', '#/inventaire/liste?type=*&lieu=SIEGE%2FINFORMATIQUE'],
      ['05-fiche-de-controle', `#/inventaire/fiche/${avecEcart.id}`],
      ['06-recherche', '#/campagnes', async () => {
        await touche('k', { modifiers: 2, code: 'KeyK', windowsVirtualKeyCode: 75 });
        await attendre(300);
        await cdp('Input.insertText', { text: 'ndiaye' });
        await attendre(900);
      }],
      ['07-a-examiner-doublons', `#/anomalies?campagne=${ecart.id}&type=exact${doublon ? `&cle=${encodeURIComponent(doublon.cle)}` : ''}`],
      ['08-a-examiner-fiches', `#/anomalies?campagne=${ecart.id}&type=incomplet`],
      ['09-bilan', `#/campagnes/${ecart.id}`],
      ['10-campagnes', '#/campagnes'],
      ['11-bilan-termine', `#/campagnes/${terminee?.id || 1}`],
      ['12-preparation', '#/campagnes/nouvelle'],
      ['13-parametres', '#/parametres'],
    ];
    fs.mkdirSync(OUT, { recursive: true });
    for (const [nom, hash, action] of pages) {
      await cdp('Page.navigate', { url: `${BASE}/?c=${Date.now()}${hash}` });
      await attendre(1800);
      if (action) await action();
      // Les notifications passagères n'ont pas leur place sur une capture.
      await evaluer("document.querySelectorAll('#toasts > *').forEach((t) => t.remove()); true");
      const { result } = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      fs.writeFileSync(path.join(OUT, `${nom}.png`), Buffer.from(result.data, 'base64'));
      console.log(`docs/captures/${nom}.png`);
    }
    ws.close();
  } finally {
    nav.kill();
    await attendre(500);
    try { fs.rmSync(profil, { recursive: true, force: true }); } catch { /* profil encore verrouillé */ }
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
