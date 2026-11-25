'use strict';
/**
 * Accueil : ce qui tourne, ce qui est à l'arrêt, ce qui demande une action.
 * Tout se calcule sur la vue analysée, avec un filtre facultatif par site,
 * service ou type. Le résultat reste en cache tant que les données ne changent pas.
 */
const { SITUATIONS, VERIFICATION_STATUSES } = require('../domain/fields');
const { WARRANTY } = require('../domain/computed');
const { availability } = require('../domain/situation');
const { addMonths, diffDays } = require('../domain/dates');

const SITUATION_KEYS = SITUATIONS.map((s) => s.key);
const SITUATION_CODE = Object.fromEntries(SITUATION_KEYS.map((k, i) => [k, i]));
const AGE_BUCKETS = [
  { label: 'Moins de 1 an', max: 1 }, { label: '1 à 3 ans', max: 3 }, { label: '3 à 5 ans', max: 5 },
  { label: '5 à 7 ans', max: 7 }, { label: 'Plus de 7 ans', max: Infinity },
];
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

/** Douze mois glissants, du plus ancien au mois indiqué (ou vers le futur). */
function monthRange(today, { futur = false } = {}) {
  const start = `${today.slice(0, 7)}-01`;
  return Array.from({ length: 12 }, (_, i) => {
    const iso = addMonths(start, futur ? i : i - 11);
    return { cle: iso.slice(0, 7), label: `${MOIS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(2, 4)}` };
  });
}

function emptySituations() {
  return Object.fromEntries(SITUATION_KEYS.map((k) => [k, 0]));
}

/** Répartition par valeur d'un champ, avec le détail par situation. */
function breakdown(items, field, order = []) {
  const groups = new Map(order.map((v) => [v, { valeur: v, total: 0, ...emptySituations() }]));
  for (const e of items) {
    const v = e[field] || null;
    if (!groups.has(v)) groups.set(v, { valeur: v, total: 0, ...emptySituations() });
    const g = groups.get(v);
    g.total++;
    g[e.situation]++;
  }
  return [...groups.values()].filter((g) => g.total > 0).sort((a, b) => (a.valeur === null) - (b.valeur === null) || b.total - a.total);
}

/** Disponibilité mensuelle : part des jours-machines sans panne sur le parc actif. */
function monthlyAvailability(mois, pannes, actif, today) {
  return mois.map((m) => {
    const debut = `${m.cle}-01`;
    const fin = addMonths(debut, 1) > today ? today : isoDayBefore(addMonths(debut, 1));
    const jours = diffDays(debut, fin) + 1;
    let arret = 0;
    for (const p of pannes) {
      const a = p.date_debut > debut ? p.date_debut : debut;
      const b = (p.date_fin || today) < fin ? (p.date_fin || today) : fin;
      if (a <= b) arret += diffDays(a, b) + 1;
    }
    const taux = actif ? Math.max(0, 100 * (1 - arret / (actif * jours))) : null;
    return { ...m, nombre: taux === null ? null : Math.round(taux * 10) / 10 };
  });
}

function isoDayBefore(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Évolution d'un indicateur sur les instantanés quotidiens : rien tant qu'il n'y a pas d'historique. */
function trend(series, key) {
  const values = series.map((s) => s[key]);
  if (values.length < 2) return null;
  return { serie: values, ecart: values[values.length - 1] - values[0] };
}

/** « Marque Modèle » sans répéter la marque quand le modèle la contient déjà. */
const materiel = (e) => (!e.marque ? e.modele || '' : !e.modele ? e.marque : e.modele.toLowerCase().startsWith(e.marque.toLowerCase()) ? e.modele : `${e.marque} ${e.modele}`);

function createDashboardService({ repos, analysis, state }) {
  const cache = new Map();
  let cacheKey = null;

  function compute(filters) {
    const a = analysis.get();
    const { today, ctx, groups } = a;
    const items = a.items.filter((e) => (!filters.site || (e.site || '') === filters.site)
      && (!filters.service || (e.service || '') === filters.service)
      && (!filters.famille || e.famille === filters.famille)
      && (!filters.type_equipement || (e.type_equipement || '') === filters.type_equipement));
    const ids = new Set(items.map((e) => e.id));

    const situations = emptySituations();
    for (const e of items) situations[e.situation]++;

    // Vue machine par machine : une entrée compacte par machine.
    const dict = (field) => [...new Set(a.items.map((e) => e[field] || null))].sort((x, y) => (x === null) - (y === null) || String(x).localeCompare(String(y), 'fr'));
    const sites = dict('site');
    const types = dict('type_equipement');
    const services = dict('service');
    const pos = (list) => new Map(list.map((v, i) => [v, i]));
    const siteIdx = pos(sites);
    const typeIdx = pos(types);
    const serviceIdx = pos(services);
    const mur = items.map((e) => [e.id, SITUATION_CODE[e.situation], siteIdx.get(e.site || null), typeIdx.get(e.type_equipement || null), serviceIdx.get(e.service || null), e.num_inventaire || e.nom_hote || `#${e.id}`]);

    // Pannes
    const toutesPannes = repos.pannes.all().filter((p) => ids.has(p.equipement_id));
    const ouvertes = toutesPannes.filter((p) => !p.date_fin);
    const mois = monthRange(today);
    const parMois = new Map(mois.map((m) => [m.cle, 0]));
    const modeles = new Map();
    const debutAnnee = `${mois[0].cle}-01`;
    for (const p of toutesPannes) {
      const k = p.date_debut.slice(0, 7);
      if (parMois.has(k)) parMois.set(k, parMois.get(k) + 1);
      if (p.date_debut >= debutAnnee) {
        const nom = [p.marque, p.modele].filter(Boolean).join(' ') || 'Modèle non renseigné';
        modeles.set(nom, (modeles.get(nom) || 0) + 1);
      }
    }
    const closes = toutesPannes.filter((p) => p.date_fin);
    const dureeMoyenne = closes.length ? Math.round((closes.reduce((s, p) => s + diffDays(p.date_debut, p.date_fin), 0) / closes.length) * 10) / 10 : null;

    // Garanties : échéances des douze prochains mois
    const futur = monthRange(today, { futur: true });
    const echeances = new Map(futur.map((m) => [m.cle, 0]));
    const garanties = { expirees: 0, bientot: 0, sous_garantie: 0, inconnues: 0 };
    const age = AGE_BUCKETS.map((b) => ({ label: b.label, nombre: 0 }));
    let ageInconnu = 0;
    for (const e of items) {
      if (e.statut_garantie === WARRANTY.EXPIRED) garanties.expirees++;
      else if (e.statut_garantie === WARRANTY.SOON) garanties.bientot++;
      else if (e.statut_garantie === WARRANTY.OK) garanties.sous_garantie++;
      else garanties.inconnues++;
      if (e.fin_garantie && e.situation !== 'reforme') {
        const k = e.fin_garantie.slice(0, 7);
        if (echeances.has(k) && e.fin_garantie >= today) echeances.set(k, echeances.get(k) + 1);
      }
      if (e.age_annees === null) ageInconnu++;
      else age[AGE_BUCKETS.findIndex((b) => e.age_annees < b.max)].nombre++;
    }

    // Maintenance
    const interParMois = new Map(mois.map((m) => [m.cle, 0]));
    const maint = repos.maintenances.all().filter((m) => ids.has(m.equipement_id));
    let aVenir = 0;
    for (const m of maint) {
      if (m.statut && m.statut !== 'Terminée') aVenir++;
      const k = (m.date_intervention || '').slice(0, 7);
      if (interParMois.has(k)) interParMois.set(k, interParMois.get(k) + 1);
    }

    // Qualité des fiches : groupes de doublons exacts et conflits d'identifiants
    const ouverts = groups.filter((g) => !g.resolu && g.ids.some((id) => ids.has(id)));
    const exacts = ouverts.filter((g) => g.nature === 'exact').length;
    const conflits = ouverts.length - exacts;
    const conformes = items.filter((e) => e.nb_erreurs === 0 && e.doublons.exacts === 0 && e.doublons.conflits === 0).length;
    const verification = Object.fromEntries(VERIFICATION_STATUSES.map((s) => [s.key, 0]));
    for (const e of items) verification[e.statut_verification]++;

    // Actions prioritaires
    const aTraiter = [];
    const sansDeclaration = items.filter((e) => (e.situation === 'panne' || e.situation === 'reparation') && !e.panne_id).length;
    const nbArret = situations.panne + situations.reparation;
    if (nbArret) aTraiter.push({ niveau: 'critique', nombre: nbArret, titre: nbArret > 1 ? 'équipements à l\'arrêt' : 'équipement à l\'arrêt', detail: sansDeclaration ? `dont ${sansDeclaration} sans panne déclarée` : 'à remettre en production', lien: '/pannes' });
    if (exacts) aTraiter.push({ niveau: 'critique', nombre: exacts, titre: exacts > 1 ? 'doublons exacts' : 'doublon exact', detail: 'un même identifiant sur plusieurs fiches', lien: '/qualite/doublons' });
    if (conflits) aTraiter.push({ niveau: 'attention', nombre: conflits, titre: conflits > 1 ? "conflits d'identifiants" : "conflit d'identifiants", detail: 'un identifiant partagé par des équipements différents', lien: '/qualite/conflits' });
    if (garanties.bientot) aTraiter.push({ niveau: 'attention', nombre: garanties.bientot, titre: garanties.bientot > 1 ? 'garanties bientôt échues' : 'garantie bientôt échue', detail: `dans les ${ctx.seuilJours} prochains jours`, lien: '/parc?statut_garantie=Expire%20bient%C3%B4t' });
    if (aVenir) aTraiter.push({ niveau: 'attention', nombre: aVenir, titre: aVenir > 1 ? 'interventions à suivre' : 'intervention à suivre', detail: 'planifiées ou en cours', lien: '/maintenance' });
    const avecErreurs = items.filter((e) => e.nb_erreurs > 0).length;
    const incompletes = items.filter((e) => e.incomplet).length;
    if (incompletes) aTraiter.push({ niveau: 'attention', nombre: incompletes, titre: incompletes > 1 ? 'fiches à compléter' : 'fiche à compléter', detail: 'informations obligatoires manquantes', lien: '/qualite' });
    const sansType = items.filter((e) => !e.type_equipement).length;
    if (sansType) aTraiter.push({ niveau: 'info', nombre: sansType, titre: sansType > 1 ? 'équipements sans type' : 'équipement sans type', detail: 'à classer dans une catégorie', lien: '/parc?type_equipement=__vide__' });
    const reformesAffectes = items.filter((e) => e.anomalies.some((x) => x.code === 'reforme_affecte')).length;
    if (reformesAffectes) aTraiter.push({ niveau: 'info', nombre: reformesAffectes, titre: reformesAffectes > 1 ? 'équipements réformés encore affectés' : 'équipement réformé encore affecté', detail: 'à récupérer auprès de l\'utilisateur', lien: '/parc?situation=reforme&anomalie_code=reforme_affecte' });

    const prochaines = items.filter((e) => e.fin_garantie && e.fin_garantie >= today && e.situation !== 'reforme')
      .sort((x, y) => x.fin_garantie.localeCompare(y.fin_garantie)).slice(0, 4)
      .map((e) => ({ id: e.id, label: materiel(e) || e.num_inventaire || `#${e.id}`, type: e.type_equipement, fin: e.fin_garantie, statut: e.statut_garantie }));

    // Aperçu : les machines à l'arrêt d'abord, puis les dernières mises à jour.
    const apercu = [...items].sort((x, y) => (y.groupe === 'en_panne') - (x.groupe === 'en_panne') || String(y.updated_at).localeCompare(String(x.updated_at))).slice(0, 12)
      .map((e) => ({ id: e.id, label: e.num_inventaire || e.nom_hote || `#${e.id}`, materiel: materiel(e), type: e.type_equipement, site: e.site, situation: e.situation }));

    // Historique quotidien : enregistré pour le parc complet uniquement.
    const complet = !filters.site && !filters.service && !filters.type_equipement && !filters.famille;
    let tendances = null;
    if (complet) {
      saveSnapshot(today, situations, items.length);
      const serie = repos.snapshots.since(addMonths(today, -1));
      tendances = { total: trend(serie, 'total'), production: trend(serie, 'production'), arret: trend(serie, 'arret'), hors: trend(serie, 'hors') };
    }

    // Détail des fiches à compléter (champ manquant) et des incohérences (code)
    const manquants = {};
    const incoherences = {};
    for (const e of items) {
      for (const x of e.anomalies) {
        if (x.code === 'champ_obligatoire') manquants[x.field] = (manquants[x.field] || 0) + 1;
        else if (x.nature !== 'incomplet') incoherences[x.code] = (incoherences[x.code] || 0) + 1;
      }
    }

    // Répartition par famille (les équipements sans type sont comptés à part)
    const parFamille = ctx.familles.map((f) => ({ cle: f.cle, label: f.libelle, nombre: 0 }));
    const famIdx = new Map(parFamille.map((f) => [f.cle, f]));
    let horsFamille = 0;
    for (const e of items) {
      const f = e.type_equipement ? famIdx.get(e.famille) : null;
      if (f) f.nombre++;
      else horsFamille++;
    }
    if (horsFamille) parFamille.push({ cle: null, label: 'Sans type', nombre: horsFamille });

    // Ajouts récents (création de la fiche dans NexIT)
    const recents = [...items].sort((x, y) => String(y.created_at).localeCompare(String(x.created_at)) || y.id - x.id).slice(0, 6)
      .map((e) => ({ id: e.id, label: e.num_inventaire || e.nom_hote || `#${e.id}`, materiel: materiel(e), type: e.type_equipement, famille: e.famille, situation: e.situation, created_at: e.created_at, source: e.source }));

    const liees = items.filter((e) => e.glpi_id).length;
    const dates = items.map((e) => e.glpi_sync_at).filter(Boolean).sort();

    return {
      total: items.length,
      total_parc: a.items.length,
      situations,
      groupes: {
        en_production: situations.production,
        en_panne: situations.panne + situations.reparation,
        hors_production: situations.stock + situations.reforme,
        inconnu: situations.inconnu,
      },
      disponibilite: availability(situations),
      disponibilite_mois: monthlyAvailability(mois, toutesPannes, situations.production + situations.panne + situations.reparation, today),
      tendances,
      apercu,
      filtres: { sites, services, types },
      mur,
      arrets: items.filter((e) => e.situation === 'panne' || e.situation === 'reparation')
        .map((e) => ({ id: e.id, label: e.num_inventaire || e.nom_hote || `#${e.id}`, materiel: materiel(e), site: e.site, situation: e.situation, depuis: e.panne_depuis, jours: e.panne_depuis ? diffDays(e.panne_depuis, today) : null }))
        .sort((x, y) => (y.jours ?? -1) - (x.jours ?? -1)).slice(0, 6),
      a_traiter: aTraiter,
      par_site: breakdown(items, 'site'),
      par_famille: parFamille.filter((f) => f.nombre > 0),
      recents,
      par_type: breakdown(items, 'type_equipement'),
      par_service: breakdown(items, 'service'),
      pannes: {
        en_cours: ouvertes.length,
        duree_moyenne: dureeMoyenne,
        par_mois: mois.map((m) => ({ ...m, nombre: parMois.get(m.cle) })),
        modeles: [...modeles.entries()].map(([nom, nombre]) => ({ nom, nombre })).sort((x, y) => y.nombre - x.nombre).slice(0, 5),
      },
      garanties: { ...garanties, prochaines, seuil_jours: ctx.seuilJours, echeances: futur.map((m) => ({ ...m, nombre: echeances.get(m.cle) })) },
      age: { tranches: age, inconnu: ageInconnu },
      maintenance: { interventions: maint.length, a_venir: aVenir, par_mois: mois.map((m) => ({ ...m, nombre: interParMois.get(m.cle) })) },
      qualite: {
        score: items.length ? Math.round((conformes / items.length) * 100) : null,
        incompletes,
        incoherentes: items.filter((e) => e.incoherent).length,
        avec_erreurs: avecErreurs,
        doublons_exacts: exacts,
        conflits,
        sans_inventaire: items.filter((e) => !e.num_inventaire).length,
        sans_type: sansType,
        manquants,
        incoherences,
        verification,
      },
      glpi: { liees, non_liees: items.length - liees, derniere_synchro: dates.length ? dates[dates.length - 1] : null },
    };
  }

  function saveSnapshot(jour, situations, total) {
    repos.snapshots.save({ jour, total, production: situations.production, arret: situations.panne + situations.reparation, hors: situations.stock + situations.reforme });
  }

  return {
    /** Relevé du jour, pris par le serveur lui-même (au démarrage puis chaque heure). */
    snapshot() {
      const a = analysis.get();
      const situations = emptySituations();
      for (const e of a.items) situations[e.situation]++;
      saveSnapshot(a.today, situations, a.items.length);
      return a.today;
    },
    get(filters = {}) {
      const a = analysis.get();
      const version = `${state.version}|${a.today}`;
      if (cacheKey !== version) { cache.clear(); cacheKey = version; }
      const key = JSON.stringify([filters.site || '', filters.service || '', filters.type_equipement || '', filters.famille || '']);
      if (!cache.has(key)) cache.set(key, compute(filters));
      return cache.get(key);
    },
  };
}

module.exports = { createDashboardService };
