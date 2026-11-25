'use strict';
/**
 * Inventaire physique : campagnes de recensement, contrôles sur le terrain, écarts, introuvables,
 * équipements découverts, avancement et bilans.
 *
 * Règles :
 * - le statut d'inventaire ne vient que des contrôles enregistrés explicitement (jamais de la consultation) ;
 * - un contrôle ne modifie jamais la fiche du Parc ; corriger la fiche est une décision distincte, tracée ;
 * - la situation de l'équipement (production, panne…) n'est pas touchée par l'inventaire ;
 * - les doublons et conflits restent des informations de contrôle : rien n'est fusionné ni supprimé ;
 * - chaque campagne garde ses propres contrôles : une nouvelle campagne n'écrase rien.
 */
const ExcelJS = require('exceljs');
const {
  STATUT_LABEL, RESULTATS, RETROUVES, RESTANTS, CAMPAGNE_STATUTS, CONTROL_FIELDS,
  compare, normalizePerimetre, inScope, count, breakdown,
} = require('../domain/inventaire');
const { cleanText, removeAccents, immoKey, termMatches } = require('../domain/normalize');
const { SITUATIONS } = require('../domain/fields');
const { badRequest, notFound, conflict } = require('../errors');
const { transaction } = require('../db/connection');
const { toCsv } = require('./exportService');
const { todayIso } = require('../domain/dates');

const SITUATION_LABEL = Object.fromEntries(SITUATIONS.map((s) => [s.key, s.label]));
/** États opérationnels qu'un technicien peut constater (« Non renseigné » n'en est pas un). */
const ETATS_OPERATIONNELS = new Set(SITUATIONS.map((s) => s.key).filter((k) => k !== 'inconnu'));
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);
const clip = (v, max = 200) => {
  const s = cleanText(v === null || v === undefined ? '' : String(v));
  return s ? s.slice(0, max) : null;
};
const clipMultiline = (v, max = 2000) => {
  const s = String(v ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).join('\n').trim();
  return s ? s.slice(0, max) : null;
};
/** Clé de comparaison exacte d'un identifiant saisi ou scanné : espaces de bord et casse ignorés. */
const idKey = (v) => String(v ?? '').trim().toUpperCase();
/** Texte replié pour la recherche partielle (même règle que la recherche du Parc). */
const fold = (s) => removeAccents(String(s ?? '')).toLowerCase().trim();

const SORTS = {
  nom: (e) => [e.site || '~', e.emplacement || '~', e.nom_hote || e.num_inventaire || e.num_serie || '~'],
  site: (e) => [e.site || '~', e.emplacement || '~', e.nom_hote || '~'],
  type: (e) => [e.type_equipement || '~', e.site || '~', e.nom_hote || '~'],
  modele: (e) => [e.modele || '~', e.nom_hote || '~'],
  utilisateur: (e) => [e.utilisateur || '~', e.nom_hote || '~'],
  designation: (e) => [e.nom_hote || e.num_inventaire || e.num_serie || '~'],
  serie: (e) => [e.num_serie || '~', e.nom_hote || '~'],
};
const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });
const compareKeys = (ka, kb) => { for (let i = 0; i < ka.length; i++) { const d = collator.compare(String(ka[i]), String(kb[i])); if (d) return d; } return 0; };

function createInventoryService({ db, repos, reference, analysis, equipments }) {
  const inv = repos.inventaire;

  // ------------------------------------------------------------------ Campagnes
  function campagneOr404(id) {
    const c = inv.campagne(Number(id));
    if (!c) throw notFound('Campagne');
    return c;
  }
  /** Campagne ouverte (en cours ou en pause) : il n'y en a qu'une à la fois. */
  const ouverte = () => inv.campagnes().find((c) => c.statut === 'en_cours' || c.statut === 'en_pause') || null;

  function validateCampagne(input, current = null) {
    const nom = clip(input.nom ?? current?.nom, 120);
    if (!nom) throw badRequest('Donnez un nom à la campagne.', { errors: [{ field: 'nom', message: 'Nom obligatoire.' }] });
    const debut = clip(input.date_debut ?? current?.date_debut ?? today(), 10);
    if (!ISO_DAY.test(debut)) throw badRequest('Date de début invalide.', { errors: [{ field: 'date_debut', message: 'Date invalide.' }] });
    const fin = 'date_fin' in input ? clip(input.date_fin, 10) : current?.date_fin ?? null;
    if (fin && (!ISO_DAY.test(fin) || fin < debut)) throw badRequest('La date de fin doit suivre la date de début.', { errors: [{ field: 'date_fin', message: 'Date de fin invalide.' }] });
    const perimetre = normalizePerimetre(input.perimetre ?? current?.perimetre ?? {});
    const observations = 'observations' in input ? clipMultiline(input.observations, 1000) : current?.observations ?? null;
    return { nom, date_debut: debut, date_fin: fin, perimetre, observations };
  }

  function creerCampagne(input = {}, auteur = null) {
    const values = validateCampagne(input);
    const c = transaction(db, () => {
      const created = inv.createCampagne({ ...values, auteur });
      inv.operation({ campagne_id: created.id, action: 'creation', resume: `Campagne « ${created.nom} » créée`, details: { perimetre: values.perimetre }, auteur });
      return created;
    });
    if (input.demarrer) return changerStatut(c.id, 'demarrer', auteur);
    return detail(c.id);
  }

  function modifierCampagne(id, input = {}, auteur = null) {
    const c = campagneOr404(id);
    if (c.statut === 'terminee') throw conflict('Une campagne terminée ne se modifie plus : ses résultats sont conservés tels quels.');
    const values = validateCampagne(input, c);
    transaction(db, () => {
      inv.updateCampagne(c.id, values);
      inv.operation({ campagne_id: c.id, action: 'modification', resume: 'Campagne modifiée (nom, dates ou périmètre)', details: values, auteur });
    });
    return detail(c.id);
  }

  const TRANSITIONS = {
    demarrer: { from: ['preparation'], label: 'démarrée' },
    pause: { from: ['en_cours'], to: 'en_pause', label: 'mise en pause' },
    reprendre: { from: ['en_pause'], to: 'en_cours', label: 'reprise' },
    terminer: { from: ['en_cours', 'en_pause'], label: 'terminée' },
  };

  function changerStatut(id, action, auteur = null) {
    const t = TRANSITIONS[action];
    if (!t) throw badRequest('Action inconnue.');
    const c = campagneOr404(id);
    if (!t.from.includes(c.statut)) throw conflict(`Cette campagne est ${CAMPAGNE_STATUTS[c.statut].toLowerCase()} : elle ne peut pas être ${t.label}.`);
    if (action === 'demarrer') {
      const autre = ouverte();
      if (autre && autre.id !== c.id) throw conflict(`La campagne « ${autre.nom} » est déjà ouverte : terminez-la avant d'en démarrer une autre.`);
    }
    transaction(db, () => {
      if (action === 'demarrer') inv.demarrer(c.id);
      else if (action === 'terminer') inv.terminer(c.id, bilanCampagne(c));
      else inv.setStatut(c.id, t.to);
      inv.operation({ campagne_id: c.id, action, resume: `Campagne ${t.label}`, auteur });
    });
    return detail(c.id);
  }

  // ------------------------------------------------------------------ État d'une campagne
  /**
   * Équipements de la campagne avec leur statut. Membres : les fiches du périmètre, plus toute fiche
   * contrôlée dans la campagne (trouvée hors de son site attendu, par exemple). Une campagne terminée
   * garde les membres figés à sa clôture.
   */
  function etat(camp) {
    const a = analysis.get();
    const controls = inv.actifs(camp.id);
    const fige = camp.statut === 'terminee' && Array.isArray(camp.bilan?.membres) ? new Set(camp.bilan.membres) : null;
    const p = normalizePerimetre(camp.perimetre);
    const members = [];
    for (const e of a.items) {
      const c = controls.get(e.id) || null;
      const membre = c || (fige ? fige.has(e.id) : inScope(e, p));
      if (membre) members.push({ e, c, statut: c ? c.resultat : 'a_inventorier' });
    }
    return { a, members, controls };
  }

  function bilanCampagne(camp) {
    const { members } = etat(camp);
    return {
      compteurs: count(members),
      decouverts: inv.decouvertes(camp.id).length,
      ecarts_a_traiter: members.filter((m) => m.statut === 'ecart' && !m.c.ecarts_resolus).length,
      etats: etatsCompare(members),
      qualite: qualite(members),
      membres: members.map((m) => m.e.id),
      fige_le: new Date().toISOString(),
    };
  }

  const famLabel = () => {
    const map = new Map(reference.context().familles.map((f) => [f.cle, f.libelle]));
    return (k) => map.get(k) || k;
  };

  function controlSummary(c) {
    if (!c) return null;
    return {
      id: c.id, resultat: c.resultat, libelle: STATUT_LABEL[c.resultat], created_at: c.created_at, technicien: c.technicien,
      motif: c.motif, observations: c.observations, nb_ecarts: c.ecarts.length, ecarts_resolus: c.ecarts_resolus,
      ecarts_a_traiter: c.ecarts.filter((x) => !x.decision).length,
    };
  }

  function row(m, label = famLabel()) {
    const e = m.e;
    return {
      id: e.id, num_inventaire: e.num_inventaire, num_immobilisation: e.num_immobilisation, num_commande: e.num_commande, num_serie: e.num_serie, nom_hote: e.nom_hote,
      type_equipement: e.type_equipement, famille: e.famille, famille_libelle: e.famille ? label(e.famille) : null,
      marque: e.marque, modele: e.modele, site: e.site, emplacement: e.emplacement, service: e.service, utilisateur: e.utilisateur,
      situation: e.situation, glpi_id: e.glpi_id, doublons: e.doublons || { exacts: 0, potentiels: 0, conflits: 0 },
      etat_constate: m.c?.constate?.etat_operationnel || null,
      statut: m.statut, statut_libelle: STATUT_LABEL[m.statut], controle: controlSummary(m.c),
    };
  }

  /** Contrôles enregistrés aujourd'hui (jour de ce poste), au total et par technicien. */
  function jourDe(controles) {
    const auj = todayIso();
    const parTechnicien = {};
    let n = 0;
    for (const m of controles) {
      const t = new Date(m.c.created_at);
      if (todayIso(t) !== auj) continue;
      n++;
      const qui = m.c.technicien || 'Sans nom';
      parTechnicien[qui] = (parTechnicien[qui] || 0) + 1;
    }
    return { date: auj, controles: n, par_technicien: parTechnicien };
  }

  function summaryCampagne(c, members = null) {
    const ms = members || etat(c).members;
    let dernier = null;
    for (const m of ms) if (m.c && (!dernier || m.c.created_at > dernier.created_at)) dernier = m.c;
    return {
      id: c.id, nom: c.nom, statut: c.statut, statut_libelle: CAMPAGNE_STATUTS[c.statut], date_debut: c.date_debut, date_fin: c.date_fin,
      perimetre: normalizePerimetre(c.perimetre), observations: c.observations, created_at: c.created_at, demarree_le: c.demarree_le, terminee_le: c.terminee_le,
      auteur: c.auteur, compteurs: count(ms), decouverts: inv.decouvertes(c.id).length,
      ecarts_a_traiter: ms.filter((m) => m.statut === 'ecart' && !m.c.ecarts_resolus).length,
      dernier_controle: dernier ? { created_at: dernier.created_at, technicien: dernier.technicien } : null,
    };
  }

  function campagnes() {
    const list = inv.campagnes();
    const courante = ouverte() || list[0] || null;
    return { courante: courante ? courante.id : null, items: list.map((c) => summaryCampagne(c)) };
  }

  /** Tableau de bord d'une campagne : compteurs, avancement par axe, derniers contrôles, travail restant. */
  function detail(id) {
    const camp = campagneOr404(id);
    const { a, members } = etat(camp);
    const label = famLabel();
    const s = summaryCampagne(camp, members);
    const byDate = (x, y) => (y.c.created_at < x.c.created_at ? -1 : 1);
    const controles = members.filter((m) => m.c);
    const decouvertes = inv.decouvertes(camp.id);
    const groupesExacts = new Set();
    let fichesExactes = 0;
    let fichesConflits = 0;
    for (const m of members) {
      const gs = a.groupsById.get(m.e.id) || [];
      if (gs.some((g) => g.nature === 'exact')) fichesExactes++;
      if (gs.some((g) => g.nature === 'conflit')) fichesConflits++;
      gs.filter((g) => g.nature === 'exact').forEach((g) => groupesExacts.add(g.cle));
    }
    const c = s.compteurs;
    const lien = (statut, extra = '') => `/inventaire/travail?statut=${statut}${extra}`;
    return {
      ...s,
      par_site: breakdown(members, (m) => m.e.site),
      par_famille: breakdown(members, (m) => m.e.famille, label),
      par_type: breakdown(members, (m) => m.e.type_equipement),
      par_service: breakdown(members, (m) => m.e.service),
      derniers: controles.filter((m) => RETROUVES.has(m.statut)).sort(byDate).slice(0, 8).map((m) => row(m, label)),
      // Accueil : les derniers contrôles, quel que soit le résultat (pour les voir et les annuler).
      recents: [...controles].sort(byDate).slice(0, 8).map((m) => row(m, label)),
      jour: jourDe(controles),
      anomalies: controles.filter((m) => m.statut === 'ecart' || m.statut === 'introuvable').sort(byDate).slice(0, 8).map((m) => row(m, label)),
      doublons: { fiches_exactes: fichesExactes, groupes_exacts: groupesExacts.size, fiches_conflits: fichesConflits },
      etats: etatsCompare(members),
      qualite: qualite(members),
      a_faire: [
        { cle: 'a_inventorier', libelle: 'à inventorier', n: c.a_inventorier, lien: lien('a_inventorier') },
        { cle: 'reporte', libelle: 'contrôles reportés', n: c.reporte, lien: lien('reporte') },
        { cle: 'non_accessible', libelle: 'non accessibles', n: c.non_accessible, lien: lien('non_accessible') },
        { cle: 'ecarts', libelle: 'écarts à traiter', n: s.ecarts_a_traiter, lien: '/inventaire/ecarts' },
        { cle: 'introuvable', libelle: 'introuvables à rechercher', n: c.introuvable, lien: '/inventaire/introuvables' },
        { cle: 'decouvertes', libelle: 'découvertes sans fiche dans le Parc', n: decouvertes.filter((d) => !d.equipement_id).length, lien: '/inventaire/decouverts' },
      ].filter((x) => x.n > 0),
    };
  }

  // ------------------------------------------------------------------ États et qualité des données
  /** État opérationnel constaté sur le terrain, comparé à la situation de référence (GLPI) au moment du contrôle. */
  function etatsCompare(members) {
    const out = Object.fromEntries([...ETATS_OPERATIONNELS].map((k) => [k, { constate: 0, glpi: 0 }]));
    let differents = 0;
    let renseignes = 0;
    for (const m of members) {
      if (!m.c || !RETROUVES.has(m.statut)) continue;
      const glpi = m.c.attendu?.situation ?? m.e.situation;
      const vu = m.c.constate?.etat_operationnel || null;
      if (glpi && out[glpi]) out[glpi].glpi++;
      if (vu) {
        renseignes++;
        out[vu].constate++;
        if (vu !== glpi) differents++;
      }
    }
    return { par_etat: out, renseignes, differents };
  }

  /**
   * Qualité des données sur un ensemble de fiches : groupes de doublons (exacts, potentiels, conflits)
   * qui touchent ces fiches, avec les décisions prises, et fiches incomplètes ou incohérentes.
   */
  function qualite(members) {
    const a = analysis.get();
    const ids = new Set(members.map((m) => m.e.id));
    const groupes = a.groups.filter((g) => g.ids.some((id) => ids.has(id)));
    const decision = (g) => (g.decision && !g.decision.perimee ? g.decision.decision : null);
    const ouverts = groupes.filter((g) => !g.resolu);
    const n = (arr, nature) => arr.filter((g) => g.nature === nature).length;
    return {
      exacts: n(ouverts, 'exact'), potentiels: n(ouverts, 'potentiel'), conflits: n(ouverts, 'conflit'),
      confirmes: groupes.filter((g) => decision(g) === 'confirme').length,
      faux_positifs: groupes.filter((g) => decision(g) === 'distincts').length,
      resolus: groupes.filter((g) => decision(g) === 'resolu').length,
      reportes: groupes.filter((g) => decision(g) === 'reporte').length,
      a_verifier: groupes.filter((g) => decision(g) === 'verification_manuelle').length,
      sans_decision: ouverts.filter((g) => !decision(g)).length,
      incompletes: members.filter((m) => m.e.incomplet).length,
      incoherences: members.filter((m) => m.e.incoherent).length,
    };
  }

  /** Fiches d'un périmètre (avant la création d'une campagne). */
  function membresPerimetre(perimetre) {
    const p = normalizePerimetre(perimetre || {});
    return analysis.get().items.filter((e) => inScope(e, p)).map((e) => ({ e, c: null, statut: 'a_inventorier' }));
  }

  /**
   * Anomalies d'un ensemble de fiches, par type : groupes de doublons (exact, potentiel, conflit)
   * ou fiches (incomplet, incoherent). Lecture seule : rien n'est corrigé ici.
   */
  function anomaliesDe(members, type = null) {
    const a = analysis.get();
    const label = famLabel();
    const ids = new Set(members.map((m) => m.e.id));
    const resume = qualite(members);
    if (!type) return { resume, total: members.length, items: [] };
    if (['exact', 'potentiel', 'conflit'].includes(type)) {
      const items = a.groups.filter((g) => g.nature === type && !g.resolu && g.ids.some((id) => ids.has(id))).map((g) => ({
        cle: g.cle, nature: g.nature, partages: g.partages, contradictions: g.contradictions,
        decision: g.decision && !g.decision.perimee ? g.decision : null,
        fiches: g.ids.map((id) => a.byId.get(id)).filter(Boolean).map((e) => ({ id: e.id, nom_hote: e.nom_hote, num_inventaire: e.num_inventaire, num_immobilisation: e.num_immobilisation, num_serie: e.num_serie, modele: e.modele, site: e.site, utilisateur: e.utilisateur })),
      }));
      return { resume, total: members.length, type, items };
    }
    if (type === 'incomplet' || type === 'incoherent') {
      const items = members.filter((m) => (type === 'incomplet' ? m.e.incomplet : m.e.incoherent)).map((m) => ({
        ...row(m, label),
        anomalies: m.e.anomalies.filter((x) => (type === 'incomplet' ? x.code === 'champ_obligatoire' : x.nature === 'incoherent')).map((x) => x.message),
      }));
      return { resume, total: members.length, type, items };
    }
    throw badRequest("Type d'anomalie inconnu.");
  }

  /** Analyse d'un périmètre avant création ; sans type : résumé et nombre de fiches par site (réformés exclus). */
  function analysePerimetre(perimetre, type) {
    const out = anomaliesDe(membresPerimetre(perimetre), type);
    if (!type) out.sites = breakdown(membresPerimetre({ reformes: Boolean(perimetre?.reformes) }), (m) => m.e.site).map(({ cle, libelle, total }) => ({ cle, libelle, total }));
    return out;
  }
  const anomaliesCampagne = (id, type) => anomaliesDe(etat(campagneOr404(id)).members, type);

  // ------------------------------------------------------------------ Listes de travail
  const GROUPES_STATUT = {
    a_faire: RESTANTS,
    inventories: RETROUVES,
    traites: new Set(['conforme', 'ecart', 'introuvable']),
  };

  function filterMembers(members, q = {}) {
    let rows = members;
    if (q.statut && q.statut !== 'tous') {
      const set = GROUPES_STATUT[q.statut] || new Set(String(q.statut).split(','));
      rows = rows.filter((m) => set.has(m.statut));
    }
    const eqf = (key, val) => {
      if (val === undefined || val === '' || val === null) return;
      rows = rows.filter((m) => (val === '__vide__' ? !m.e[key] : m.e[key] === val));
    };
    eqf('site', q.site);
    eqf('famille', q.famille);
    eqf('type_equipement', q.type_equipement);
    // Type choisi dans Inventorier (« Autre » regroupe aussi les fiches sans type, « * » : tous).
    if (q.type && q.type !== '*') rows = rows.filter((m) => (m.e.type_equipement || 'Autre') === q.type);
    eqf('service', q.service);
    eqf('situation', q.situation);
    if (q.utilisateur) {
      const u = fold(q.utilisateur);
      rows = rows.filter((m) => fold(m.e.utilisateur).includes(u));
    }
    if (q.ecarts === 'a_traiter') rows = rows.filter((m) => m.c && m.statut === 'ecart' && !m.c.ecarts_resolus);
    if (q.ecarts === 'resolus') rows = rows.filter((m) => m.c && m.statut === 'ecart' && m.c.ecarts_resolus);
    if (q.du) rows = rows.filter((m) => m.c && m.c.created_at.slice(0, 10) >= q.du);
    if (q.au) rows = rows.filter((m) => m.c && m.c.created_at.slice(0, 10) <= q.au);
    if (q.q) {
      const hay = analysis.get().haystacks;
      const terms = fold(q.q).split(/\s+/).filter(Boolean);
      rows = rows.filter((m) => { const h = hay.get(m.e.id) || ''; return terms.every((t) => termMatches(h, t)); });
    }
    return rows;
  }

  function sortMembers(rows, sort = 'nom', dir = 'asc') {
    const sorted = [...rows];
    if (sort === 'date') sorted.sort((x, y) => String(y.c?.created_at || '').localeCompare(String(x.c?.created_at || '')));
    else {
      const key = SORTS[sort] || SORTS.nom;
      sorted.sort((x, y) => compareKeys(key(x.e), key(y.e)) || x.e.id - y.e.id);
    }
    if (dir === 'desc') sorted.reverse();
    return sorted;
  }

  function liste(id, q = {}) {
    const camp = campagneOr404(id);
    const { members } = etat(camp);
    const rows = sortMembers(filterMembers(members, q), q.sort, q.dir);
    const pageSize = Math.min(Math.max(Number(q.pageSize) || 100, 1), 1000);
    const pages = Math.max(1, Math.ceil(rows.length / pageSize));
    const page = Math.min(Math.max(Number(q.page) || 1, 1), pages);
    const label = famLabel();
    return {
      total: rows.length, page, pages, pageSize,
      compteurs: count(filterMembers(members, { ...q, statut: undefined })),
      items: rows.slice((page - 1) * pageSize, page * pageSize).map((m) => row(m, label)),
    };
  }

  /** Prochain équipement jamais contrôlé de la zone, après l'équipement courant dans l'ordre de la liste. */
  function suivant(camp, zone = {}, apresId = null) {
    const { members } = etat(camp);
    const ordre = sortMembers(filterMembers(members, { ...zone, statut: undefined }), zone.sort, zone.dir);
    const i = ordre.findIndex((m) => m.e.id === Number(apresId));
    const tour = i >= 0 ? [...ordre.slice(i + 1), ...ordre.slice(0, i)] : ordre;
    const next = tour.find((m) => m.statut === 'a_inventorier');
    return next ? row(next) : null;
  }

  /**
   * Recherche pour le terrain (saisie ou lecteur de codes-barres). Les correspondances exactes
   * d'identifiant sont séparées des résultats partiels ; rien n'est associé automatiquement.
   */
  const recherche = (id, q = '') => chercher(campagneOr404(id), q);

  /**
   * Recherche de la barre du haut, sur toutes les pages : dans la campagne ouverte s'il y en a une
   * (avec le statut d'inventaire de chaque fiche), sinon dans toute la liste de référence.
   */
  function rechercheGlobale(q = '') {
    const camp = ouverte();
    return { campagne: camp ? { id: camp.id, nom: camp.nom, statut: camp.statut } : null, ...chercher(camp, q) };
  }

  function chercher(camp, q = '') {
    const text = String(q || '').trim();
    if (!text) return { exacts: [], partiels: [] };
    const { a, members } = camp ? etat(camp) : { a: analysis.get(), members: null };
    const byMember = new Map((members || []).map((m) => [m.e.id, m]));
    const key = idKey(text);
    const label = famLabel();
    const asRow = (e) => {
      const m = byMember.get(e.id);
      if (!members) return { ...row({ e, c: null, statut: null }, label), hors_perimetre: false };
      return { ...row(m || { e, c: null, statut: 'a_inventorier' }, label), hors_perimetre: !m };
    };
    const exacts = [];
    const exactIds = new Set();
    for (const e of a.items) {
      const champs = [];
      for (const [k, l] of [['num_inventaire', "N° d'inventaire"], ['num_serie', 'N° de série'], ['nom_hote', "Nom d'hôte"], ['num_commande', 'N° de commande'], ['uuid', 'UUID'], ['adresse_mac', 'Adresse MAC']]) {
        if (e[k] && idKey(e[k]) === key) champs.push(l);
      }
      if (e.num_immobilisation && immoKey(e.num_immobilisation) === immoKey(text)) champs.push('Code immo');
      if (e.glpi_id && String(e.glpi_id) === text) champs.push('ID GLPI');
      if (champs.length) { exacts.push({ ...asRow(e), correspond: champs }); exactIds.add(e.id); }
    }
    const terms = fold(text).split(/\s+/).filter(Boolean);
    const partiels = [];
    for (const e of a.items) {
      if (exactIds.has(e.id)) continue;
      const h = a.haystacks.get(e.id) || '';
      if (terms.every((t) => termMatches(h, t))) partiels.push(asRow(e));
      if (partiels.length >= 30) break;
    }
    return { exacts: exacts.slice(0, 50), partiels };
  }

  // ------------------------------------------------------------------ Contrôles
  function ficheOr404(equipementId) {
    const id = Number(equipementId);
    const e = analysis.get().byId.get(id);
    if (e) return e;
    const raw = repos.equipments.get(id);
    if (!raw) throw notFound('Équipement');
    if (raw.archive) throw conflict('Cette fiche a été écartée comme doublon : contrôlez la fiche conservée.');
    return analysis.enrichOne(raw);
  }

  function requireTechnicien(auteur) {
    if (!auteur) throw badRequest('Renseignez votre nom dans Réglages : il est enregistré comme technicien du contrôle.');
  }

  function cleanConstate(input = {}) {
    const out = {};
    for (const k of CONTROL_FIELDS) if (k in input) out[k] = clip(input[k], 200);
    return out;
  }

  /**
   * Enregistre le résultat d'un contrôle physique. La fiche du Parc n'est jamais modifiée ici.
   * Résultat « conforme » demandé mais des écarts constatés : il est enregistré « avec écart ».
   */
  function controler(campagneId, input = {}, auteur = null, { leger = false } = {}) {
    const camp = campagneOr404(campagneId);
    if (camp.statut !== 'en_cours') {
      throw conflict(camp.statut === 'en_pause' ? 'La campagne est en pause : reprenez-la pour enregistrer des contrôles.' : `La campagne est ${CAMPAGNE_STATUTS[camp.statut].toLowerCase()} : aucun contrôle ne peut être enregistré.`);
    }
    requireTechnicien(auteur);
    const fiche = ficheOr404(input.equipement_id);
    let resultat = input.resultat;
    if (!RESULTATS.includes(resultat)) throw badRequest('Résultat de contrôle inconnu.');
    const etatConstate = input.etat_constate == null || input.etat_constate === '' ? null : String(input.etat_constate);
    if (etatConstate && !ETATS_OPERATIONNELS.has(etatConstate)) throw badRequest('État opérationnel inconnu.');
    const observations = clipMultiline(input.observations, 2000);
    // Valeurs de référence au moment du contrôle (dont la situation GLPI), conservées telles quelles.
    const attendu = { ...Object.fromEntries(CONTROL_FIELDS.map((k) => [k, fiche[k] ?? null])), situation: fiche.situation ?? null };
    let constate = null;
    let ecarts = [];
    let motif = null;
    if (RETROUVES.has(resultat)) {
      constate = cleanConstate(input.constate || {});
      ecarts = compare(fiche, constate);
      // L'état opérationnel est un constat à part : il n'entre jamais dans les écarts d'inventaire.
      if (etatConstate) constate.etat_operationnel = etatConstate;
      if (ecarts.length) resultat = 'ecart';
      else if (resultat === 'ecart') {
        if (!observations) throw badRequest("Décrivez l'écart constaté dans le commentaire.", { errors: [{ field: 'observations', message: 'Écart à décrire.' }] });
        ecarts = [{ champ: 'observations', libelle: 'Constat du technicien', attendu: null, constate: observations, decision: null }];
      }
    } else {
      motif = clip(input.motif, 300);
    }
    const c = transaction(db, () => {
      const created = inv.addControle({ campagne_id: camp.id, equipement_id: fiche.id, resultat, attendu, constate, ecarts, motif, observations, technicien: auteur });
      inv.operation({
        campagne_id: camp.id, equipement_id: fiche.id, action: 'controle',
        resume: `${fiche.nom_hote || fiche.num_inventaire || fiche.num_serie || `Fiche ${fiche.id}`} : ${STATUT_LABEL[resultat]}${ecarts.length ? ` (${ecarts.length} écart${ecarts.length > 1 ? 's' : ''})` : ''}`,
        details: { controle_id: created.id, resultat }, auteur,
      });
      return created;
    });
    if (leger) return { controle: c, statut: resultat };
    const zone = input.zone && typeof input.zone === 'object' ? input.zone : {};
    return {
      controle: c,
      statut: resultat,
      statut_libelle: STATUT_LABEL[resultat],
      compteurs: count(etat(camp).members),
      suivant: suivant(camp, zone, fiche.id),
    };
  }

  /** Reporter ou déclarer non accessibles plusieurs équipements d'un coup (aucune validation en lot). */
  function controlerLot(campagneId, { ids = [], resultat, motif } = {}, auteur = null) {
    if (!['reporte', 'non_accessible'].includes(resultat)) throw badRequest('En lot, seuls « Reporté » et « Non accessible » sont possibles : un inventaire se confirme équipement par équipement.');
    if (!Array.isArray(ids) || !ids.length) throw badRequest('Aucun équipement sélectionné.');
    let n = 0;
    for (const id of ids.slice(0, 500)) { controler(campagneId, { equipement_id: id, resultat, motif }, auteur, { leger: true }); n++; }
    return { traites: n, compteurs: count(etat(campagneOr404(campagneId)).members) };
  }

  /** Fiche de contrôle : informations enregistrées, groupes de doublons, contrôles précédents. */
  function ficheControle(campagneId, equipementId) {
    const camp = campagneOr404(campagneId);
    const fiche = ficheOr404(equipementId);
    const a = analysis.get();
    const controls = inv.actifs(camp.id);
    const p = normalizePerimetre(camp.perimetre);
    const c = controls.get(fiche.id) || null;
    const groupes = (a.groupsById.get(fiche.id) || []).map((g) => ({
      cle: g.cle, nature: g.nature, partages: g.partages, contradictions: g.contradictions,
      autres: g.ids.filter((x) => x !== fiche.id).map((x) => {
        const o = a.byId.get(x);
        return o ? { id: o.id, num_inventaire: o.num_inventaire, nom_hote: o.nom_hote, num_serie: o.num_serie, modele: o.modele, utilisateur: o.utilisateur, site: o.site, statut: controls.get(o.id)?.resultat || 'a_inventorier' } : { id: x };
      }),
    }));
    return {
      campagne: { id: camp.id, nom: camp.nom, statut: camp.statut },
      fiche: { ...row({ e: fiche, c, statut: c ? c.resultat : 'a_inventorier' }), adresse_ip: fiche.adresse_ip, adresse_mac: fiche.adresse_mac, statut_parc: fiche.statut, etat: fiche.etat, systeme_exploitation: fiche.systeme_exploitation },
      hors_perimetre: !c && !inScope(fiche, p),
      champs: CONTROL_FIELDS,
      groupes,
      historique: inv.parEquipement(fiche.id),
    };
  }

  /**
   * Annuler le dernier contrôle d'un équipement (erreur de saisie, mauvais bouton). Le contrôle reste
   * en base, inactif, avec une trace dans le journal ; le contrôle précédent redevient actif, sinon
   * l'équipement redevient « à inventorier ». Refusé si un écart de ce contrôle a déjà été décidé.
   */
  function annulerControle(controleId, auteur = null) {
    requireTechnicien(auteur);
    const c = controleActifOr404(controleId);
    const camp = campagneOr404(c.campagne_id);
    if (camp.statut !== 'en_cours') throw conflict(`La campagne est ${CAMPAGNE_STATUTS[camp.statut].toLowerCase()} : le contrôle ne peut plus être annulé.`);
    if (c.ecarts.some((x) => x.decision)) throw conflict('Un écart de ce contrôle a déjà été décidé : le contrôle ne peut plus être annulé.');
    const fiche = ficheOr404(c.equipement_id);
    const prev = transaction(db, () => {
      const p = inv.annulerControle(c);
      inv.operation({
        campagne_id: c.campagne_id, equipement_id: c.equipement_id, action: 'annulation',
        resume: `${fiche.nom_hote || fiche.num_inventaire || fiche.num_serie || `Fiche ${fiche.id}`} : contrôle « ${STATUT_LABEL[c.resultat]} » annulé`,
        details: { controle_id: c.id, retour: p ? p.id : null }, auteur,
      });
      return p;
    });
    return { statut: prev ? prev.resultat : 'a_inventorier', compteurs: count(etat(camp).members) };
  }

  // ------------------------------------------------------------------ Écarts
  function controleActifOr404(id) {
    const c = inv.controle(Number(id));
    if (!c) throw notFound('Contrôle');
    if (!c.actif) throw conflict('Un contrôle plus récent existe pour cet équipement : traitez les écarts du dernier contrôle.');
    return c;
  }

  const stamp = (auteur) => `[${new Date().toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}${auteur ? ` · ${auteur}` : ''}]`;

  /**
   * Décision sur un écart : « corriger » reporte la valeur constatée dans la fiche du Parc (action
   * explicite, tracée dans l'historique de la fiche) ; « maintenir » garde l'information existante.
   */
  function deciderEcart(controleId, { champ, decision, observation } = {}, auteur = null) {
    requireTechnicien(auteur);
    const c = controleActifOr404(controleId);
    const ecart = c.ecarts.find((x) => x.champ === champ);
    if (!ecart) throw notFound('Écart');
    if (!['corriger', 'maintenir', null].includes(decision ?? null)) throw badRequest('Décision inconnue.');
    if (decision === 'corriger') {
      if (!CONTROL_FIELDS.includes(champ)) throw badRequest("Ce constat ne correspond pas à un champ de la fiche : maintenez l'information ou marquez l'écart comme résolu.");
      if (ecart.decision === 'corriger') throw conflict('Cette correction a déjà été reportée dans la fiche.');
      equipments.update(c.equipement_id, { [champ]: ecart.constate }, auteur);
    }
    const ecarts = c.ecarts.map((x) => (x.champ === champ ? { ...x, decision: decision ?? null, decide_le: decision ? new Date().toISOString() : null, decide_par: decision ? auteur : null } : x));
    const resolus = ecarts.every((x) => x.decision);
    const obs = observation ? [c.observations, `${stamp(auteur)} ${clipMultiline(observation, 1000)}`].filter(Boolean).join('\n') : c.observations;
    transaction(db, () => {
      inv.majEcarts(c.id, ecarts, resolus, obs);
      inv.operation({
        campagne_id: c.campagne_id, equipement_id: c.equipement_id, action: 'ecart',
        resume: `${ecart.libelle} : ${decision === 'corriger' ? `fiche corrigée (« ${ecart.constate ?? 'vide'} »)` : decision === 'maintenir' ? 'information existante maintenue' : 'décision annulée'}`,
        details: { controle_id: c.id, champ, decision }, auteur,
      });
    });
    return inv.controle(c.id);
  }

  function resoudreEcarts(controleId, { observation, resolu = true } = {}, auteur = null) {
    requireTechnicien(auteur);
    const c = controleActifOr404(controleId);
    if (c.resultat !== 'ecart') throw badRequest("Ce contrôle n'a pas d'écart.");
    const obs = observation ? [c.observations, `${stamp(auteur)} ${clipMultiline(observation, 1000)}`].filter(Boolean).join('\n') : c.observations;
    transaction(db, () => {
      inv.majEcarts(c.id, c.ecarts, Boolean(resolu), obs);
      inv.operation({ campagne_id: c.campagne_id, equipement_id: c.equipement_id, action: 'ecart', resume: resolu ? 'Écarts marqués comme résolus' : 'Écarts rouverts', details: { controle_id: c.id }, auteur });
    });
    return inv.controle(c.id);
  }

  function observer(controleId, { observation } = {}, auteur = null) {
    requireTechnicien(auteur);
    const c = controleActifOr404(controleId);
    const texte = clipMultiline(observation, 1000);
    if (!texte) throw badRequest('Observation vide.');
    transaction(db, () => {
      inv.majEcarts(c.id, c.ecarts, c.ecarts_resolus, [c.observations, `${stamp(auteur)} ${texte}`].filter(Boolean).join('\n'));
      inv.operation({ campagne_id: c.campagne_id, equipement_id: c.equipement_id, action: 'observation', resume: texte.slice(0, 140), details: { controle_id: c.id }, auteur });
    });
    return inv.controle(c.id);
  }

  // ------------------------------------------------------------------ Découvertes (non référencés)
  function validateDecouverte(input = {}, partial = false) {
    const ctx = reference.context();
    const out = {};
    for (const k of inv.DECOUVERTE_COLS) {
      if (!(k in input)) continue;
      out[k] = k === 'observations' ? clipMultiline(input[k], 2000) : clip(input[k], 120);
    }
    if (!partial || 'type_equipement' in out) {
      if (!out.type_equipement) throw badRequest("Choisissez le type d'équipement.", { errors: [{ field: 'type_equipement', message: 'Type obligatoire.' }] });
      if (!(ctx.lists.type_equipement || []).includes(out.type_equipement)) throw badRequest('Type inconnu : ajoutez-le dans Réglages.', { errors: [{ field: 'type_equipement', message: 'Type inconnu.' }] });
    }
    if (!partial && !out.decouvert_le) out.decouvert_le = today();
    if (out.decouvert_le && !ISO_DAY.test(out.decouvert_le)) throw badRequest('Date de découverte invalide.', { errors: [{ field: 'decouvert_le', message: 'Date invalide.' }] });
    return out;
  }

  /** Correspondances exactes avec le Parc ou une autre découverte : l'équipement est peut-être déjà connu. */
  function existants(camp, values, exclure = null) {
    const parc = equipments.checkIdentifiers({ num_serie: values.num_serie, num_inventaire: values.num_inventaire, num_immobilisation: values.num_immobilisation });
    const autres = inv.decouvertes(camp.id).filter((d) => d.id !== exclure && ((values.num_serie && idKey(d.num_serie) === idKey(values.num_serie)) || (values.num_inventaire && idKey(d.num_inventaire) === idKey(values.num_inventaire))
      || (values.num_immobilisation && immoKey(d.num_immobilisation) === immoKey(values.num_immobilisation))));
    return { parc, decouvertes: autres };
  }

  function decouvertes(campagneId) {
    const camp = campagneOr404(campagneId);
    return inv.decouvertes(camp.id);
  }

  function creerDecouverte(campagneId, input = {}, auteur = null) {
    const camp = campagneOr404(campagneId);
    if (camp.statut !== 'en_cours') throw conflict('La campagne doit être en cours pour enregistrer une découverte.');
    requireTechnicien(auteur);
    const values = validateDecouverte(input);
    const deja = existants(camp, values);
    if (!input.forcer && (deja.parc.length || deja.decouvertes.length)) {
      throw conflict(deja.parc.length
        ? 'Cet identifiant existe déjà dans le Parc : inventoriez la fiche existante plutôt que de déclarer une découverte.'
        : 'Cet identifiant a déjà été déclaré comme découverte dans cette campagne.', { existants: deja });
    }
    return transaction(db, () => {
      const d = inv.createDecouverte(camp.id, values, auteur);
      inv.operation({ campagne_id: camp.id, decouverte_id: d.id, action: 'decouverte', resume: `Équipement non référencé découvert : ${[d.type_equipement, d.marque, d.modele, d.num_serie].filter(Boolean).join(' · ')}`, auteur });
      return d;
    });
  }

  function modifierDecouverte(id, input = {}, auteur = null) {
    const d = inv.decouverte(Number(id));
    if (!d) throw notFound('Découverte');
    if (d.equipement_id) throw conflict('La fiche de cet équipement a déjà été créée dans le Parc : modifiez-la depuis le Parc.');
    const values = validateDecouverte(input, true);
    const updated = transaction(db, () => {
      const u = inv.updateDecouverte(d.id, values);
      inv.operation({ campagne_id: d.campagne_id, decouverte_id: d.id, action: 'decouverte', resume: 'Découverte modifiée', auteur });
      return u;
    });
    return updated;
  }

  function supprimerDecouverte(id, auteur = null) {
    const d = inv.decouverte(Number(id));
    if (!d) throw notFound('Découverte');
    if (d.equipement_id) throw conflict('La fiche de cet équipement a déjà été créée dans le Parc : la découverte est conservée.');
    transaction(db, () => {
      inv.supprimerDecouverte(d.id);
      inv.operation({ campagne_id: d.campagne_id, decouverte_id: d.id, action: 'decouverte', resume: `Découverte retirée : ${[d.type_equipement, d.marque, d.modele, d.num_serie].filter(Boolean).join(' · ')}`, auteur });
    });
    return { supprime: true };
  }

  /**
   * Création explicite de la fiche dans le Parc (sans identifiant GLPI), puis contrôle « conforme »
   * dans la campagne : l'équipement a bien été vu sur le terrain.
   */
  function creerFiche(id, auteur = null) {
    requireTechnicien(auteur);
    const d = inv.decouverte(Number(id));
    if (!d) throw notFound('Découverte');
    if (d.equipement_id) throw conflict('La fiche a déjà été créée dans le Parc.');
    const camp = campagneOr404(d.campagne_id);
    const deja = existants(camp, d, d.id);
    if (deja.parc.length) throw conflict('Cet identifiant existe déjà dans le Parc : aucune fiche en double n\'est créée.', { existants: deja });
    const values = Object.fromEntries(['type_equipement', 'marque', 'modele', 'num_serie', 'num_inventaire', 'num_immobilisation', 'nom_hote', 'site', 'emplacement', 'service', 'utilisateur'].filter((k) => d[k]).map((k) => [k, d[k]]));
    values.observations = [d.observations, `[Inventaire] Découvert le ${d.decouvert_le} (campagne « ${camp.nom} »${d.technicien ? `, ${d.technicien}` : ''}).`].filter(Boolean).join('\n');
    const fiche = equipments.create(values, auteur, { source: 'inventaire', resume: `Création depuis l'inventaire physique « ${camp.nom} » (équipement découvert)` });
    transaction(db, () => {
      inv.lierDecouverte(d.id, fiche.id);
      const attendu = Object.fromEntries(CONTROL_FIELDS.map((k) => [k, fiche[k] ?? null]));
      inv.addControle({ campagne_id: camp.id, equipement_id: fiche.id, resultat: 'conforme', attendu, constate: attendu, ecarts: [], observations: 'Équipement découvert sur le terrain, fiche créée.', technicien: d.technicien || auteur });
      inv.operation({ campagne_id: camp.id, equipement_id: fiche.id, decouverte_id: d.id, action: 'creation_fiche', resume: `Fiche créée dans le Parc pour la découverte n° ${d.id}`, auteur });
    });
    return { decouverte: inv.decouverte(d.id), fiche };
  }

  // ------------------------------------------------------------------ Historique
  function historique(campagneId, limit = 300) {
    campagneOr404(campagneId);
    return inv.operations(Number(campagneId), Math.min(Number(limit) || 300, 2000));
  }

  function historiqueEquipement(equipementId) {
    const id = Number(equipementId);
    const o = ouverte();
    const c = o ? inv.actifs(o.id).get(id) : null;
    return {
      campagne_ouverte: o ? { id: o.id, nom: o.nom, statut: o.statut, statut_equipement: c ? c.resultat : null } : null,
      controles: inv.parEquipement(id),
    };
  }

  // ------------------------------------------------------------------ Exports
  const EQ_COLUMNS = [
    ["N° d'inventaire", (r) => r.num_inventaire], ['Code immo', (r) => r.num_immobilisation], ['N° de commande', (r) => r.num_commande], ['N° de série', (r) => r.num_serie],
    ['Désignation', (r) => r.nom_hote], ['Catégorie', (r) => r.famille_libelle], ['Type', (r) => r.type_equipement],
    ['Marque', (r) => r.marque], ['Modèle', (r) => r.modele], ['Site', (r) => r.site], ['Emplacement', (r) => r.emplacement],
    ['Service', (r) => r.service], ['Utilisateur', (r) => r.utilisateur], ['Situation', (r) => SITUATION_LABEL[r.situation] || ''],
    ["Statut d'inventaire", (r) => r.statut_libelle], ['Date du contrôle', (r) => (r.controle ? r.controle.created_at.slice(0, 16).replace('T', ' ') : '')],
    ['Technicien', (r) => r.controle?.technicien], ['Motif', (r) => r.controle?.motif], ['Observations', (r) => r.controle?.observations],
    ['ID GLPI', (r) => r.glpi_id],
  ];
  const AXE_COLUMNS = [
    ['Valeur', (r) => r.libelle], ['Total', (r) => r.total], ['Inventoriés', (r) => r.inventories], ['Conformes', (r) => r.conforme], ['Avec écart', (r) => r.ecart],
    ['Introuvables', (r) => r.introuvable], ['Non accessibles', (r) => r.non_accessible], ['Reportés', (r) => r.reporte], ['Restants', (r) => r.restants], ['Avancement (%)', (r) => r.progression],
  ];
  const ECART_COLUMNS = [
    ["N° d'inventaire", (x) => x.r.num_inventaire], ['Code immo', (x) => x.r.num_immobilisation], ['N° de série', (x) => x.r.num_serie], ['Désignation', (x) => x.r.nom_hote], ['Type', (x) => x.r.type_equipement],
    ['Site', (x) => x.r.site], ['Champ', (x) => x.e.libelle], ['Enregistré', (x) => x.e.attendu], ['Constaté', (x) => x.e.constate],
    ['Décision', (x) => ({ corriger: 'Fiche corrigée', maintenir: 'Information maintenue' }[x.e.decision] || 'À traiter')],
    ['Date du contrôle', (x) => x.c.created_at.slice(0, 16).replace('T', ' ')], ['Technicien', (x) => x.c.technicien], ['ID GLPI', (x) => x.r.glpi_id],
  ];
  /** Colonnes proches de celles de GLPI, pour faciliter l'ajout des équipements découverts. */
  /** Export « Corrections GLPI » : une ligne par valeur à corriger, valeur GLPI d'origine et valeur constatée. */
const CORRECTION_COLUMNS = [
  ['ID GLPI', (x) => x.r.glpi_id], ["Nom d'hôte", (x) => x.r.nom_hote], ['N° de série', (x) => x.r.num_serie], ["N° d'inventaire", (x) => x.r.num_inventaire], ['Code immo', (x) => x.r.num_immobilisation],
  ['Champ', (x) => x.champ], ['Valeur GLPI', (x) => x.glpi], ['Valeur constatée', (x) => x.constate],
  ['Décision', (x) => (x.decision === 'corriger' ? 'Fiche NexIT corrigée' : x.decision === 'maintenir' ? 'Information maintenue' : x.decision ? x.decision : 'À décider')],
  ['Technicien', (x) => x.c.technicien], ['Contrôlé le', (x) => String(x.c.created_at || '').slice(0, 16).replace('T', ' ')],
];

const DECOUVERTE_COLUMNS = [
    ['Nom', (d) => d.nom_hote], ['Type', (d) => d.type_equipement], ['Fabricant', (d) => d.marque], ['Modèle', (d) => d.modele],
    ['Numéro de série', (d) => d.num_serie], ["Numéro d'inventaire", (d) => d.num_inventaire], ['Usager numéro (code immo)', (d) => d.num_immobilisation], ['Lieu', (d) => d.site], ['Emplacement', (d) => d.emplacement],
    ['Groupe', (d) => d.service], ['Utilisateur', (d) => d.utilisateur], ['Commentaires', (d) => d.observations], ['Découvert le', (d) => d.decouvert_le],
    ['Technicien', (d) => d.technicien], ['Fiche NexIT', (d) => (d.equipement_id ? `Créée (n° ${d.equipement_id})` : 'À créer')],
  ];

  function donneesExport(id) {
    const camp = campagneOr404(id);
    const d = detail(camp.id);
    const { members } = etat(camp);
    const label = famLabel();
    const rows = sortMembers(members).map((m) => ({ m, r: row(m, label) }));
    const ecarts = [];
    for (const { m, r } of rows) if (m.statut === 'ecart') for (const e of m.c.ecarts) ecarts.push({ r, c: m.c, e });
    // Corrections à préparer dans GLPI : écarts d'identification et état opérationnel différent du constat.
    // Les valeurs GLPI d'origine sont reprises telles qu'enregistrées au moment du contrôle.
    const corrections = [];
    for (const { m, r } of rows) {
      if (!m.c || !RETROUVES.has(m.statut)) continue;
      for (const e of m.c.ecarts) if (e.champ !== 'observations') corrections.push({ r, c: m.c, champ: e.libelle, glpi: e.attendu, constate: e.constate, decision: e.decision });
      const vu = m.c.constate?.etat_operationnel;
      const glpi = m.c.attendu?.situation ?? m.e.situation;
      if (vu && vu !== glpi) corrections.push({ r, c: m.c, champ: 'État opérationnel', glpi: SITUATION_LABEL[glpi] || glpi || '', constate: SITUATION_LABEL[vu] || vu, decision: null });
    }
    const q = d.qualite;
    const et = d.etats;
    const c = d.compteurs;
    const bilan = [
      ['Campagne', camp.nom], ['Statut', CAMPAGNE_STATUTS[camp.statut]], ['Début', camp.date_debut], ['Fin prévue', camp.date_fin || ''],
      ['Clôture', camp.terminee_le ? camp.terminee_le.slice(0, 10) : ''],
      ['Périmètre', describePerimetre(d.perimetre, label)],
      ['Équipements à inventorier (total)', c.total], ['Inventoriés', c.inventories], ['dont conformes', c.conforme], ['dont avec écart', c.ecart],
      ['Introuvables', c.introuvable], ['Non accessibles', c.non_accessible], ['Reportés', c.reporte], ['Jamais contrôlés', c.a_inventorier],
      ['Restants', c.restants], ['Avancement (%)', c.progression], ['Écarts à traiter', d.ecarts_a_traiter], ['Nouveaux équipements découverts', d.decouverts],
      ['Fiches en doublon exact (à vérifier sur place)', d.doublons.fiches_exactes], ['Fiches en conflit d\'identifiants', d.doublons.fiches_conflits],
      ...[...ETATS_OPERATIONNELS].map((k) => [`État constaté : ${SITUATION_LABEL[k]} (GLPI)`, `${et.par_etat[k].constate} (${et.par_etat[k].glpi})`]),
      ['États constatés différents de GLPI', et.differents],
      ['Doublons exacts à examiner', q.exacts], ['Doublons potentiels (MAC, UUID) à examiner', q.potentiels], ["Conflits d'identifiants à examiner", q.conflits],
      ['Doublons confirmés', q.confirmes], ['Faux positifs', q.faux_positifs], ['Anomalies résolues', q.resolus], ['Anomalies reportées', q.reportes],
      ['Fiches incomplètes', q.incompletes], ['Fiches incohérentes', q.incoherences],
      ['Édité le', new Date().toLocaleString('fr-FR')],
    ];
    return {
      camp, d, bilan,
      inventories: rows.filter(({ m }) => RETROUVES.has(m.statut)).map(({ r }) => r),
      restants: rows.filter(({ m }) => RESTANTS.has(m.statut)).map(({ r }) => r),
      introuvables: rows.filter(({ m }) => m.statut === 'introuvable').map(({ r }) => r),
      ecarts,
      corrections,
      decouvertes: inv.decouvertes(camp.id),
    };
  }

  function describePerimetre(p, label = famLabel()) {
    const parts = [];
    parts.push(p.sites.length ? `Sites : ${p.sites.join(', ')}` : 'Tous les sites');
    if (p.familles.length) parts.push(`Catégories : ${p.familles.map(label).join(', ')}`);
    if (p.types.length) parts.push(`Types : ${p.types.join(', ')}`);
    parts.push(p.reformes ? 'réformés inclus' : 'réformés exclus');
    return parts.join(' ; ');
  }

  const fileBase = (camp) => `inventaire_${String(camp.nom).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 50) || camp.id}_${today()}`;

  async function exportExcel(id) {
    const x = donneesExport(id);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'NexIT';
    const sheet = (name, columns, data, widths) => {
      const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.addRow(columns.map(([h]) => h));
      for (const d of data) ws.addRow(columns.map(([, f]) => f(d) ?? ''));
      ws.getRow(1).font = { bold: true };
      ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2EAE6' } };
      ws.columns.forEach((col, i) => { col.width = widths?.[i] || Math.min(40, Math.max(12, String(columns[i][0]).length + 4)); });
      if (data.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
      return ws;
    };
    const b = wb.addWorksheet('Bilan');
    b.addRow(['Bilan de campagne', '']).font = { bold: true, size: 14 };
    for (const [k, v] of x.bilan) b.addRow([k, v]);
    b.getColumn(1).width = 46;
    b.getColumn(2).width = 60;
    sheet('Par site', AXE_COLUMNS, x.d.par_site, [34]);
    sheet('Par catégorie', AXE_COLUMNS, x.d.par_famille, [34]);
    sheet('Par type', AXE_COLUMNS, x.d.par_type, [34]);
    sheet('Par service', AXE_COLUMNS, x.d.par_service, [34]);
    sheet('Inventoriés', EQ_COLUMNS, x.inventories);
    sheet('Restants', EQ_COLUMNS, x.restants);
    sheet('Introuvables', EQ_COLUMNS, x.introuvables);
    sheet('Écarts', ECART_COLUMNS, x.ecarts);
    sheet('Corrections GLPI', CORRECTION_COLUMNS, x.corrections);
    sheet('Découverts', DECOUVERTE_COLUMNS, x.decouvertes);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return { buffer, filename: `${fileBase(x.camp)}.xlsx`, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', count: x.d.compteurs.total };
  }

  const LISTES_CSV = {
    bilan: (x) => [['Indicateur', 'Valeur'], x.bilan],
    inventories: (x) => [EQ_COLUMNS.map(([h]) => h), x.inventories.map((r) => EQ_COLUMNS.map(([, f]) => f(r)))],
    restants: (x) => [EQ_COLUMNS.map(([h]) => h), x.restants.map((r) => EQ_COLUMNS.map(([, f]) => f(r)))],
    introuvables: (x) => [EQ_COLUMNS.map(([h]) => h), x.introuvables.map((r) => EQ_COLUMNS.map(([, f]) => f(r)))],
    ecarts: (x) => [ECART_COLUMNS.map(([h]) => h), x.ecarts.map((e) => ECART_COLUMNS.map(([, f]) => f(e)))],
    corrections: (x) => [CORRECTION_COLUMNS.map(([h]) => h), x.corrections.map((e) => CORRECTION_COLUMNS.map(([, f]) => f(e)))],
    decouverts: (x) => [DECOUVERTE_COLUMNS.map(([h]) => h), x.decouvertes.map((d) => DECOUVERTE_COLUMNS.map(([, f]) => f(d)))],
    sites: (x) => [AXE_COLUMNS.map(([h]) => h), x.d.par_site.map((r) => AXE_COLUMNS.map(([, f]) => f(r)))],
    categories: (x) => [AXE_COLUMNS.map(([h]) => h), x.d.par_famille.map((r) => AXE_COLUMNS.map(([, f]) => f(r)))],
    types: (x) => [AXE_COLUMNS.map(([h]) => h), x.d.par_type.map((r) => AXE_COLUMNS.map(([, f]) => f(r)))],
  };

  function exportCsv(id, liste = 'bilan') {
    const build = LISTES_CSV[liste];
    if (!build) throw badRequest('Liste à exporter inconnue.');
    const x = donneesExport(id);
    const [headers, rows] = build(x);
    return { buffer: Buffer.from(toCsv(headers, rows), 'utf8'), filename: `${fileBase(x.camp)}_${liste}.csv`, contentType: 'text/csv; charset=utf-8', count: rows.length };
  }

  return {
    campagnes, detail, creerCampagne, modifierCampagne, changerStatut, liste, recherche, rechercheGlobale, ficheControle, controler, controlerLot, annulerControle,
    deciderEcart, resoudreEcarts, observer, decouvertes, creerDecouverte, modifierDecouverte, supprimerDecouverte, creerFiche,
    historique, historiqueEquipement, exportExcel, exportCsv, describePerimetre: (p) => describePerimetre(normalizePerimetre(p)),
    analysePerimetre, anomaliesCampagne,
  };
}

module.exports = { createInventoryService };
