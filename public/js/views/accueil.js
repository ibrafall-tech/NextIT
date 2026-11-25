// Accueil : vue générale du parc. Les chiffres d'abord, puis ce qui demande une action, puis la répartition
// et l'évolution (une carte chacune, avec des onglets plutôt qu'une série de petites cartes).
import { api, qs } from '../api.js';
import { esc, icon, fmtNum, fmtDate, fmtDateTime, situ } from '../ui.js';
import { lineChart, barChart, donut, gauge, spark, rank } from '../charts.js';
import { scene } from '../illustrations.js';
import { replaceHash } from '../app.js';

/** Libellé court pour l'axe : « Ressources humaines » devient « RH », « Comptabilité » devient « Compta ». */
const abbreviate = (v) => {
  if (!v) return 'N/R';
  const words = v.split(/\s+/);
  return words.length > 1 ? words.map((w) => w[0]).join('').toUpperCase() : v.slice(0, 4);
};

const parcLink = (params) => `#/parc${qs(params)}`;
const pct = (n, total) => (total ? `${fmtNum(Math.round((n / total) * 100))} %` : '');

function kpi({ cls, ic, n, label, total, trend, href, good, foot }) {
  const color = { 'c-primary': 'var(--primary)', 'c-green': 'var(--green)', 'c-red': 'var(--red)', 'c-orange': 'var(--orange)', 'c-violet': 'var(--violet)', 'c-grey': 'var(--grey)' }[cls];
  const ecart = trend?.ecart;
  const sign = ecart > 0 ? '+' : '';
  const delta = ecart ? `<span style="color:${(ecart > 0) === good ? 'var(--green)' : 'var(--red)'}">${sign}${fmtNum(ecart)}</span>` : '';
  return `<a class="kpi ${cls}" href="${href}"><div class="kpi-main"><span class="kpi-ic">${icon(ic)}</span><div><strong>${fmtNum(n)}</strong><span class="l">${esc(label)}</span></div></div>
    <div class="kpi-foot"><span>${total !== undefined ? pct(n, total) : foot ? `<span class="kpi-note">${esc(foot)}</span>` : ''}${delta ? ` ${delta}` : ''}</span>${spark(trend?.serie, color)}</div></a>`;
}

function startScreen(el) {
  el.innerHTML = `<div class="start-hero">${scene('empty-art')}<h1>Bienvenue dans Nex<span class="accent">IT</span></h1><p class="slogan">La maîtrise de votre parc informatique.</p></div>
    <div class="start-grid">
      <a class="start" href="#/echanges"><i>${icon('echanges')}</i><div><h2>Importer depuis GLPI</h2><span class="muted">Fichier CSV</span></div></a>
      <a class="start" href="#/echanges"><i>${icon('journal')}</i><div><h2>Importer un classeur</h2><span class="muted">Fichier Excel</span></div></a>
      <button class="start" data-new-machine type="button"><i>${icon('plus')}</i><div><h2>Ajouter un équipement</h2><span class="muted">Saisie guidée</span></div></button>
    </div>`;
}

export async function render({ el, meta, query }) {
  const filters = { site: query.site || '', service: query.service || '', type_equipement: query.type_equipement || '' };
  let data;
  const url = () => `/tableau-de-bord${qs(filters)}`;
  const slot = document.getElementById('top-slot');

  let repartition = 'famille';
  let evolution = 'pannes';
  try { repartition = localStorage.getItem('accueil-repartition') || repartition; evolution = localStorage.getItem('accueil-evolution') || evolution; } catch { /* facultatif */ }

  function paint() {
    const d = data;
    slot.innerHTML = '';
    if (d.total_parc === 0) { startScreen(el); return; }
    const f = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
    const t = d.tendances || {};
    const shorter = (v) => (v ?? 'Non renseigné').replace('Ordinateur de bureau', 'Bureau').replace('Ordinateur portable', 'Portable');
    const part = (rows, param) => rows.map((r) => ({ label: shorter(r.valeur), value: r.total, href: parcLink({ ...f, [param]: r.valeur ?? '__vide__' }) }));
    const sit = d.situations;
    const famIcon = (cle) => meta.familles.find((x) => x.cle === cle)?.icone || 'box';
    const levels = { critique: 'alert', attention: 'warn', info: '' };
    const sites = d.filtres.sites.filter((x) => x !== null);
    const REP = {
      famille: ['Catégorie', () => donut(d.par_famille.map((x) => ({ label: x.label, value: x.nombre, href: x.cle ? parcLink({ ...f, famille: x.cle }) : parcLink({ ...f, type_equipement: '__vide__' }) })))],
      type: ['Type', () => donut(part(d.par_type, 'type_equipement'))],
      site: ['Site', () => donut(part(d.par_site, 'site'))],
      service: ['Service', () => barChart(d.par_service.slice(0, 8).map((r) => ({ label: abbreviate(r.valeur), nom: r.valeur ?? 'Non renseigné', nombre: r.total })), { labelTop: true })],
    };
    const EVO = {
      pannes: ['Pannes', () => lineChart(d.pannes.par_mois)],
      disponibilite: ['Disponibilité', () => lineChart(d.disponibilite_mois, { color: 'var(--green)', min: Math.max(0, Math.floor(Math.min(...d.disponibilite_mois.map((m) => m.nombre ?? 100)) / 10) * 10 - 10), max: 100, suffix: '%', tip: (v) => fmtNum(v) })],
      interventions: ['Interventions', () => barChart(d.maintenance.par_mois, { color: 'var(--chart-2)', suffix: ' intervention(s)' })],
    };
    if (!REP[repartition]) repartition = 'famille';
    if (!EVO[evolution]) evolution = 'pannes';
    const seg = (id, map, cur) => `<div class="seg small" id="${id}">${Object.entries(map).map(([k, [l]]) => `<button data-k="${k}" class="${k === cur ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
    el.innerHTML = `
      <div class="page-head"><h1>Vue générale</h1>
        <div class="actions">${sites.length ? `<select id="site-filter" aria-label="Site"><option value="">Tous les sites</option>${sites.map((x) => `<option ${filters.site === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>` : ''}</div></div>
      <div class="kpis k6">
        ${kpi({ cls: 'c-primary', ic: 'devices', n: d.total, label: 'Équipements', trend: t.total, good: true, href: parcLink(f), foot: [sites.length ? `${fmtNum(sites.length)} site${sites.length > 1 ? 's' : ''}` : '', `${fmtNum(d.par_famille.filter((x) => x.cle).length)} catégories`].filter(Boolean).join(' · ') })}
        ${kpi({ cls: 'c-green', ic: 'monitorCheck', n: sit.production, label: 'En production', total: d.total, trend: t.production, good: true, href: parcLink({ ...f, situation: 'production' }) })}
        ${kpi({ cls: 'c-red', ic: 'alertCircle', n: sit.panne, label: 'En panne', total: d.total, href: parcLink({ ...f, situation: 'panne' }) })}
        ${kpi({ cls: 'c-orange', ic: 'maintenance', n: sit.reparation, label: 'En réparation', total: d.total, href: parcLink({ ...f, situation: 'reparation' }) })}
        ${kpi({ cls: 'c-violet', ic: 'box', n: sit.stock, label: 'En stock', total: d.total, href: parcLink({ ...f, situation: 'stock' }) })}
        ${kpi({ cls: 'c-grey', ic: 'archive', n: sit.reforme, label: 'Réformés', total: d.total, href: parcLink({ ...f, situation: 'reforme' }) })}
      </div>

      <div class="home-grid">
        <section class="panel"><div class="panel-head"><h2>${icon('bell')}À traiter</h2></div>
          <div class="panel-body" style="padding-top:4px">${d.a_traiter.length ? `<div class="todo-list">${d.a_traiter.slice(0, 6).map((a) => `<a href="#${a.lien}"><b class="${levels[a.niveau]}">${fmtNum(a.nombre)}</b><span>${esc(a.titre)}<small>${esc(a.detail)}</small></span></a>`).join('')}</div>` : '<p class="muted small" style="padding-top:8px">Rien à traiter.</p>'}</div></section>
        <section class="panel home-side">
          <div class="home-gauge"><div><h2>Disponibilité</h2><span class="muted small" data-tip="Équipements en production ÷ équipements actifs, selon les situations et les pannes saisies dans NexIT. Ce n'est pas une supervision réseau.">Selon les pannes déclarées</span></div>${d.disponibilite !== null ? gauge(d.disponibilite) : '<span class="muted">Aucun équipement actif</span>'}</div>
          <div class="panel-head sep"><h2>${icon('calendar')}Garanties à venir</h2><a class="link small" href="${parcLink({ ...f, statut_garantie: 'Expire bientôt' })}">Voir tout</a></div>
          <div class="panel-body" style="padding-top:4px">${d.garanties.prochaines.length ? `<div class="list-mini">${d.garanties.prochaines.slice(0, 3).map((w) => `<a href="#/machine/${w.id}"><i>${icon('qualite')}</i><span title="${esc(w.label)}">${esc(w.label)}</span><time>${esc(fmtDate(w.fin))}</time></a>`).join('')}</div>` : '<p class="muted small">Aucune garantie à venir.</p>'}</div>
          <div class="panel-head sep"><h2>${icon('panne')}Modèles les plus en panne</h2></div>
          <div class="panel-body" style="padding-top:6px">${d.pannes.modeles.length ? rank(d.pannes.modeles.slice(0, 3)) : '<p class="muted small">Aucune panne déclarée.</p>'}</div>
        </section>
      </div>

      <div class="home-grid even">
        <section class="panel home-chart"><div class="panel-head"><h2>Répartition</h2>${seg('rep', REP, repartition)}</div><div class="panel-body" id="rep-body">${REP[repartition][1]()}</div></section>
        <section class="panel home-chart"><div class="panel-head"><h2>Évolution sur 12 mois</h2>${seg('evo', EVO, evolution)}</div><div class="panel-body" id="evo-body">${EVO[evolution][1]()}</div></section>
      </div>

      <section class="panel"><div class="panel-head"><h2>${icon('plus')}Récemment ajoutés</h2><a class="link small" href="${parcLink({ ...f, sort: 'created_at', dir: 'desc' })}">Voir tout</a></div>
        <div class="panel-body">${d.recents.length ? `<div class="recent-strip">${d.recents.slice(0, 5).map((m) => `<a href="#/machine/${m.id}"><i>${icon(famIcon(m.famille))}</i><span><b title="${esc(m.label)}">${esc(m.label)}</b><small title="${esc(m.materiel || m.type || '')}">${esc(m.type || m.materiel || '')}</small><time>${esc(fmtDate((m.created_at || '').slice(0, 10)))}</time></span></a>`).join('')}</div>` : '<p class="muted small">Aucun équipement.</p>'}</div></section>
      </div>`;
    el.querySelector('#site-filter')?.addEventListener('change', (ev) => { filters.site = ev.target.value; load(); });
    const wireSeg = (id, map, set, body) => el.querySelector(`#${id}`).addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-k]');
      if (!b) return;
      set(b.dataset.k);
      el.querySelectorAll(`#${id} [data-k]`).forEach((x) => x.classList.toggle('on', x === b));
      el.querySelector(`#${body}`).innerHTML = map[b.dataset.k][1]();
    });
    wireSeg('rep', REP, (k) => { repartition = k; try { localStorage.setItem('accueil-repartition', k); } catch { /* facultatif */ } }, 'rep-body');
    wireSeg('evo', EVO, (k) => { evolution = k; try { localStorage.setItem('accueil-evolution', k); } catch { /* facultatif */ } }, 'evo-body');
  }

  async function load() {
    replaceHash(`/accueil${qs(filters)}`);
    const cached = api.cached(url());
    if (cached) { data = cached; paint(); }
    data = await api.get(url());
    paint();
  }

  const onChange = () => { api.get(url()).then((d) => { data = d; paint(); }).catch(() => {}); };
  document.addEventListener('data-changed', onChange);
  await load();
  return () => document.removeEventListener('data-changed', onChange);
}
