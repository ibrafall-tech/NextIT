'use strict';
/**
 * Tâches de fond du serveur : relevé quotidien du parc, sauvegardes automatiques de la base
 * et contrôle de santé. Rien ici ne dépend de l'ouverture de l'interface.
 */
const fs = require('node:fs');
const path = require('node:path');

const HOUR = 60 * 60 * 1000;
const BACKUP_RE = /^parc_(\d{4}-\d{2}-\d{2})\.db$/;

function createUpkeepService({ db, dashboard, dbPath, backupDir, backupKeep = 14, now = () => new Date() }) {
  const persistent = dbPath && dbPath !== ':memory:';
  let integrity = { ok: null, verifie_le: null };
  let lastError = null;
  let timer = null;

  const isoDay = () => {
    const d = now();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  function backups() {
    if (!persistent || !fs.existsSync(backupDir)) return [];
    return fs.readdirSync(backupDir).filter((f) => BACKUP_RE.test(f)).sort();
  }

  /** Une copie par jour (VACUUM INTO : copie cohérente même pendant l'utilisation), les plus anciennes au-delà de `backupKeep` sont supprimées. */
  function backup() {
    if (!persistent) return null;
    fs.mkdirSync(backupDir, { recursive: true });
    const name = `parc_${isoDay()}.db`;
    const file = path.join(backupDir, name);
    if (!fs.existsSync(file)) {
      const tmp = `${file}.tmp`;
      fs.rmSync(tmp, { force: true });
      db.prepare('VACUUM INTO ?').run(tmp);
      fs.renameSync(tmp, file);
    }
    const all = backups();
    for (const old of all.slice(0, Math.max(0, all.length - backupKeep))) fs.rmSync(path.join(backupDir, old), { force: true });
    return name;
  }

  function checkIntegrity() {
    const rows = db.prepare('PRAGMA quick_check').all();
    integrity = { ok: rows.length === 1 && Object.values(rows[0])[0] === 'ok', verifie_le: now().toISOString() };
    return integrity;
  }

  function run() {
    try {
      dashboard.snapshot();
      if (integrity.verifie_le?.slice(0, 10) !== now().toISOString().slice(0, 10)) checkIntegrity();
      if (integrity.ok) backup();
      lastError = null;
    } catch (err) {
      lastError = err.message;
      console.error('Tâche de fond en échec :', err);
    }
  }

  /** Date et heure du dernier fichier de sauvegarde (affichage uniquement). */
  function lastTime(list) {
    try { return list.length ? fs.statSync(path.join(backupDir, list[list.length - 1])).mtime.toISOString() : null; } catch { return null; }
  }

  function health() {
    const started = process.hrtime.bigint();
    let base;
    try {
      const machines = db.prepare('SELECT COUNT(*) AS n FROM equipements').get().n;
      base = { ok: true, machines, ms: Number(process.hrtime.bigint() - started) / 1e6 };
    } catch (err) {
      base = { ok: false, erreur: err.message };
    }
    const list = backups();
    const last = list.length ? list[list.length - 1].match(BACKUP_RE)[1] : null;
    const releve = (() => { try { return db.prepare('SELECT MAX(jour) AS j FROM instantanes').get().j; } catch { return null; } })();
    const ok = base.ok && integrity.ok !== false;
    return {
      ok,
      base,
      integrite: integrity,
      sauvegarde: persistent ? { derniere: last, fait_le: lastTime(list), nombre: list.length, dossier: backupDir } : null,
      releve,
      tache_en_echec: lastError,
    };
  }

  return {
    backup,
    checkIntegrity,
    health,
    run,
    start() { run(); timer = setInterval(run, HOUR); timer.unref(); },
    stop() { clearInterval(timer); },
  };
}

module.exports = { createUpkeepService };
