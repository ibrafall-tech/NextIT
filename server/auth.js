'use strict';
/**
 * Édition réseau : comptes, connexion et protection des requêtes.
 *
 * - Comptes : « nom:motdepasse » séparés par « ; » ou des retours à la ligne. Le mot de passe peut être
 *   écrit en clair ou haché (« scrypt$sel$empreinte », produit par `npm run mot-de-passe`).
 * - Session : cookie signé (HMAC-SHA256), HttpOnly, SameSite=Strict, sans état côté serveur.
 * - Le nom du compte connecté devient l'auteur de chaque action (en-tête X-Auteur imposé par le
 *   serveur) : un utilisateur ne peut pas agir au nom d'un autre.
 * - Les écritures venues d'un autre site sont refusées (Origin, Sec-Fetch-Site), et les échecs de
 *   connexion sont limités par adresse.
 */
const crypto = require('node:crypto');

const COOKIE = 'nexit_session';

function hacher(motDePasse) {
  const sel = crypto.randomBytes(16);
  const empreinte = crypto.scryptSync(String(motDePasse), sel, 32);
  return `scrypt$${sel.toString('base64url')}$${empreinte.toString('base64url')}`;
}

function verifier(stocke, propose) {
  const p = String(propose ?? '');
  if (stocke.startsWith('scrypt$')) {
    const [, sel, empreinte] = stocke.split('$');
    const attendu = Buffer.from(empreinte || '', 'base64url');
    const calcule = crypto.scryptSync(p, Buffer.from(sel || '', 'base64url'), attendu.length || 32);
    return attendu.length > 0 && crypto.timingSafeEqual(attendu, calcule);
  }
  // Mot de passe en clair : comparaison à durée constante sur les empreintes.
  const a = crypto.createHash('sha256').update(stocke).digest();
  const b = crypto.createHash('sha256').update(p).digest();
  return crypto.timingSafeEqual(a, b);
}

/** « alice:secret; bob:scrypt$... » -> Map(nom en minuscules -> { nom, secret }) */
function lireComptes(texte) {
  const comptes = new Map();
  for (const ligne of String(texte || '').split(/[;\r\n]+/)) {
    const l = ligne.trim();
    if (!l || l.startsWith('#')) continue;
    const i = l.indexOf(':');
    if (i <= 0) continue;
    const nom = l.slice(0, i).trim();
    const secret = l.slice(i + 1).trim();
    if (nom && secret) comptes.set(nom.toLowerCase(), { nom, secret });
  }
  return comptes;
}

function createAuth(options) {
  const comptes = lireComptes(options.comptes);
  if (!comptes.size) {
    throw new Error('Mode réseau : aucun compte défini. Renseignez NEXIT_COMPTES (« nom:motdepasse; autre:motdepasse ») ou NEXIT_COMPTES_FICHIER.');
  }
  const avertissements = [];
  if (!options.secret) avertissements.push('NEXIT_SECRET non défini : une clé temporaire est utilisée, les utilisateurs devront se reconnecter après chaque redémarrage.');
  if (!options.cookieSecure) avertissements.push('NEXIT_COOKIE_SECURE non activé : servez NexIT en HTTPS (proxy) et activez-le, sinon les mots de passe circulent en clair sur le réseau.');
  const enClair = [...comptes.values()].filter((c) => !c.secret.startsWith('scrypt$')).length;
  if (enClair) avertissements.push(`${enClair} compte(s) avec un mot de passe en clair : préférez l'empreinte donnée par « npm run mot-de-passe ».`);

  const cle = options.secret ? crypto.createHash('sha256').update(options.secret).digest() : crypto.randomBytes(32);
  const dureeMs = options.sessionHeures * 3600 * 1000;
  const signer = (s) => crypto.createHmac('sha256', cle).update(s).digest('base64url');

  function jeton(nom) {
    const corps = Buffer.from(JSON.stringify({ n: nom, e: Date.now() + dureeMs })).toString('base64url');
    return `${corps}.${signer(corps)}`;
  }

  function lireSession(req) {
    const brut = String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
    if (!brut) return null;
    const [corps, sig] = brut.slice(COOKIE.length + 1).split('.');
    if (!corps || !sig) return null;
    const attendu = Buffer.from(signer(corps));
    const recu = Buffer.from(sig);
    if (attendu.length !== recu.length || !crypto.timingSafeEqual(attendu, recu)) return null;
    try {
      const s = JSON.parse(Buffer.from(corps, 'base64url').toString('utf8'));
      if (!s.e || s.e < Date.now()) return null;
      // Un compte retiré de la configuration perd l'accès immédiatement.
      const c = comptes.get(String(s.n).toLowerCase());
      return c ? c.nom : null;
    } catch {
      return null;
    }
  }

  const cookie = (valeur, maxAge) => [
    `${COOKIE}=${valeur}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`, options.cookieSecure ? 'Secure' : null,
  ].filter(Boolean).join('; ');

  // Échecs de connexion : 10 au plus par adresse sur 15 minutes.
  const echecs = new Map();
  const FENETRE = 15 * 60 * 1000;
  const adresse = (req) => (options.proxy && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : req.socket.remoteAddress);
  function bloque(ip) {
    const e = echecs.get(ip);
    if (!e || e.debut + FENETRE < Date.now()) return false;
    return e.n >= 10;
  }
  function echec(ip) {
    const e = echecs.get(ip);
    if (!e || e.debut + FENETRE < Date.now()) echecs.set(ip, { n: 1, debut: Date.now() });
    else e.n++;
  }

  // Pages et fichiers accessibles sans être connecté : la page de connexion et ce qu'elle affiche.
  const PUBLIC = [/^\/connexion\.html$/, /^\/css\//, /^\/fonts\//, /^\/logo\.svg$/, /^\/favicon\.ico$/, /^\/icone-256\.png$/, /^\/api\/connexion$/, /^\/api\/session$/, /^\/api\/sante$/];

  /** Même règle qu'en local pour les écritures : refusées si elles viennent d'une page d'un autre site. */
  function memeOrigine(req) {
    if (req.method === 'GET' || req.method === 'HEAD') return true;
    if (req.headers['sec-fetch-site'] === 'cross-site') return false;
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      const o = new URL(origin);
      const hote = String(req.headers['x-forwarded-host'] && options.proxy ? req.headers['x-forwarded-host'] : req.headers.host || '').toLowerCase();
      return o.host.toLowerCase() === hote;
    } catch {
      return false;
    }
  }

  function middleware(req, res, next) {
    if (!memeOrigine(req)) return res.status(403).json({ message: "Requête refusée : elle ne provient pas de l'interface NexIT." });
    const nom = lireSession(req);
    // L'auteur des actions est toujours le compte connecté, jamais une valeur envoyée par le navigateur.
    delete req.headers['x-auteur'];
    if (nom) {
      req.utilisateur = nom;
      req.headers['x-auteur'] = encodeURIComponent(nom);
      return next();
    }
    if (PUBLIC.some((re) => re.test(req.path))) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ message: 'Connexion requise.', connexion: true });
    return res.redirect(302, '/connexion.html');
  }

  function routes(r) {
    r.get('/session', (req, res) => res.json({ mode: 'reseau', utilisateur: req.utilisateur || null }));
    r.post('/connexion', (req, res) => {
      const ip = adresse(req);
      if (bloque(ip)) return res.status(429).json({ message: 'Trop de tentatives : réessayez dans quelques minutes.' });
      const { nom, mot_de_passe: mdp } = req.body || {};
      const c = comptes.get(String(nom || '').trim().toLowerCase());
      // Le mot de passe est vérifié même si le compte n'existe pas : même durée de réponse dans les deux cas.
      const ok = verifier(c ? c.secret : 'scrypt$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', mdp) && Boolean(c);
      if (!ok) {
        echec(ip);
        return res.status(401).json({ message: 'Nom ou mot de passe incorrect.' });
      }
      echecs.delete(ip);
      res.setHeader('Set-Cookie', cookie(jeton(c.nom), Math.floor(dureeMs / 1000)));
      return res.json({ utilisateur: c.nom });
    });
    r.post('/deconnexion', (req, res) => {
      res.setHeader('Set-Cookie', cookie('', 0));
      res.status(204).end();
    });
  }

  return { middleware, routes, avertissements, comptes: comptes.size };
}

module.exports = { createAuth, hacher, verifier, lireComptes };
