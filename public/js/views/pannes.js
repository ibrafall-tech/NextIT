// Pannes : ce qui est à l'arrêt, depuis quand, et ce qui a été résolu.
import { api } from '../api.js';
import { esc, icon, fmtDate, fmtNum, plural, emptyState, situ, materiel, sectionTabs, PARC_TABS } from '../ui.js';
import { declarePanne, closePanne, pickMachine } from '../machine.js';

export async function render({ el, meta }) {
  let data;

  function paint() {
    const d = data;
    const nb = d.ouvertes.length + d.sans_declaration.length;
    el.innerHTML = `
      <div class="page-head"><h1>Parc</h1>
        <div class="actions"><span class="muted">${nb ? plural(nb, 'machine à l\'arrêt', 'machines à l\'arrêt') : 'Aucune machine à l\'arrêt'}</span><button class="btn primary" id="declare">${icon('plus')}Déclarer une panne</button></div>
      </div>
      ${sectionTabs(PARC_TABS, 'pannes', 'Parc')}
      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>Pannes en cours</h2></div>
          <div class="panel-body flush">
            ${d.ouvertes.length ? d.ouvertes.map((p) => `<article class="incident">
              <div class="days">${fmtNum(p.duree_jours)}<small>${p.duree_jours > 1 ? 'jours' : 'jour'}</small></div>
              <div><a class="t1" href="#/machine/${p.equipement_id}">${esc(p.num_inventaire || p.nom_hote || `Fiche ${p.equipement_id}`)}</a> <span class="muted">${esc(materiel(p.marque, p.modele))}</span>
                <div>${esc(p.description || '')}</div>
                <div class="t2">Depuis le ${esc(fmtDate(p.date_debut))}${p.site ? `, ${esc(p.site)}` : ''}${p.utilisateur ? `, ${esc(p.utilisateur)}` : ''}${p.technicien ? `. Suivi par ${esc(p.technicien)}` : ''}</div></div>
              <div class="actions"><button class="btn sm primary" data-close="${p.id}">Clôturer</button></div>
            </article>`).join('') : emptyState('Aucune panne en cours', '')}
          </div>
        </section>
        ${d.sans_declaration.length ? `<section class="panel">
          <div class="panel-head"><h2>À l'arrêt sans panne déclarée</h2></div>
          <div class="panel-body flush"><div class="table-wrap"><table class="data"><tbody>${d.sans_declaration.map((e) => `<tr>
            <td>${situ(meta, e.situation)}</td>
            <td><a class="t1" href="#/machine/${e.id}">${esc(e.num_inventaire || `Fiche ${e.id}`)}</a><div class="t2">${esc([e.type_equipement, e.marque, e.modele].filter(Boolean).join(', '))}</div></td>
            <td>${esc(e.site || '')}</td>
            <td class="n"><button class="btn sm" data-declare="${e.id}">Déclarer la panne</button></td></tr>`).join('')}</tbody></table></div></div>
        </section>` : ''}
        <section class="panel">
          <div class="panel-head"><h2>Pannes résolues (${fmtNum(d.total_cloturees)})</h2></div>
          <div class="panel-body flush">${d.recentes.length ? `<div class="table-wrap"><table class="data">
            <thead><tr><th>Machine</th><th>Panne</th><th>Résolution</th><th>Du</th><th>Au</th><th class="n">Durée</th></tr></thead>
            <tbody>${d.recentes.map((p) => `<tr><td><a class="t1" href="#/machine/${p.equipement_id}">${esc(p.num_inventaire || `Fiche ${p.equipement_id}`)}</a><div class="t2">${esc(materiel(p.marque, p.modele))}</div></td>
              <td>${esc(p.description || '')}</td><td>${esc(p.resolution || '')}</td>
              <td class="nowrap">${esc(fmtDate(p.date_debut))}</td><td class="nowrap">${esc(fmtDate(p.date_fin))}</td><td class="n">${plural(p.duree_jours, 'jour', 'jours')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="padding:6px 16px 14px">Aucune panne résolue pour l\'instant.</p>'}</div>
        </section>
      </div>`;
    el.querySelector('#declare').addEventListener('click', () => pickMachine((e) => declarePanne(meta, e), {}));
    el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closePanne(meta, d.ouvertes.find((p) => p.id === Number(b.dataset.close)))));
    el.querySelectorAll('[data-declare]').forEach((b) => b.addEventListener('click', () => declarePanne(meta, d.sans_declaration.find((e) => e.id === Number(b.dataset.declare)))));
  }

  const load = async () => { data = await api.get('/pannes'); paint(); };
  const cached = api.cached('/pannes');
  if (cached) { data = cached; paint(); }
  await load();
  const onChange = () => load().catch(() => {});
  document.addEventListener('data-changed', onChange);
  return () => document.removeEventListener('data-changed', onChange);
}
