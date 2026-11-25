// Maintenance : journal des interventions, à suivre et réalisées.
import { api } from '../api.js';
import { esc, icon, fmtDate, emptyState, confirmDialog, toast, showError, debounce, materiel, sectionTabs, PARC_TABS } from '../ui.js';
import { maintenanceForm, pickMachine } from '../machine.js';

export async function render({ el, meta }) {
  let items = [];
  let filter = 'toutes';
  let search = '';

  const statusTag = (s) => (s ? `<span class="tag ${s === 'Terminée' ? 'ok' : s === 'En cours' ? 'warn' : ''}">${esc(s)}</span>` : '');

  function rows() {
    const q = search.toLowerCase();
    return items.filter((m) => (filter === 'toutes' || (filter === 'a_suivre' ? m.statut && m.statut !== 'Terminée' : m.statut === 'Terminée'))
      && (!q || [m.num_inventaire, m.marque, m.modele, m.description, m.technicien, m.type_intervention].join(' ').toLowerCase().includes(q)));
  }

  function paintList() {
    const list = rows();
    el.querySelector('#list').innerHTML = list.length ? `<div class="table-wrap"><table class="data">
      <thead><tr><th>Date</th><th>Machine</th><th>Intervention</th><th>Technicien</th><th>Statut</th><th></th></tr></thead>
      <tbody>${list.slice(0, 300).map((m) => `<tr>
        <td class="nowrap">${esc(fmtDate(m.date_intervention))}</td>
        <td><a class="t1" href="#/machine/${m.equipement_id}">${esc(m.num_inventaire || `Fiche ${m.equipement_id}`)}</a><div class="t2">${esc(materiel(m.marque, m.modele))}</div></td>
        <td><div>${esc(m.type_intervention || '')}</div><div class="t2">${esc(m.description || '')}</div></td>
        <td>${esc(m.technicien || '')}</td>
        <td>${statusTag(m.statut)}</td>
        <td class="n nowrap"><button class="btn sm quiet" data-edit="${m.id}">Modifier</button><button class="btn sm quiet danger" data-del="${m.id}">Supprimer</button></td>
      </tr>`).join('')}</tbody></table></div>${list.length > 300 ? '<p class="muted small" style="padding:10px 16px">Les 300 interventions les plus récentes sont affichées. Affinez la recherche pour voir les autres.</p>' : ''}`
      : emptyState(items.length ? 'Aucune intervention ne correspond' : 'Aucune intervention', '');
  }

  function paint() {
    el.innerHTML = `
      <div class="page-head"><h1>Parc</h1>
        <div class="actions"><button class="btn primary" id="add">${icon('plus')}Ajouter une intervention</button></div></div>
      ${sectionTabs(PARC_TABS, 'maintenance', 'Parc')}
      <div class="toolbar">
        <div class="seg" id="seg">${[['toutes', 'Toutes'], ['a_suivre', 'À suivre'], ['terminees', 'Terminées']].map(([k, l]) => `<button data-s="${k}" class="${filter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <input class="search" type="search" id="q" aria-label="Rechercher une intervention" placeholder="Rechercher : machine, technicien, description…" value="${esc(search)}">
      </div>
      <div class="panel" id="list"></div>`;
    paintList();
    el.querySelector('#add').addEventListener('click', () => pickMachine((e) => maintenanceForm({ meta, equipementId: e.id })));
    el.querySelector('#q').addEventListener('input', debounce((ev) => { search = ev.target.value; paintList(); }, 80));
    el.querySelector('#seg').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-s]');
      if (!b) return;
      filter = b.dataset.s;
      el.querySelectorAll('#seg button').forEach((x) => x.classList.toggle('on', x === b));
      paintList();
    });
    el.querySelector('#list').addEventListener('click', async (ev) => {
      const edit = ev.target.closest('[data-edit]');
      const del = ev.target.closest('[data-del]');
      if (edit) {
        const m = items.find((x) => x.id === Number(edit.dataset.edit));
        maintenanceForm({ meta, equipementId: m.equipement_id, existing: m });
      }
      if (del) {
        const ok = await confirmDialog({ title: 'Supprimer cette intervention', message: 'L\'intervention sera définitivement supprimée.', confirmLabel: 'Supprimer l\'intervention', danger: true });
        if (!ok) return;
        try { await api.del(`/maintenances/${del.dataset.del}`); toast('Intervention supprimée.'); } catch (err) { showError(err); }
      }
    });
  }

  const load = async () => { items = await api.get('/maintenances'); paint(); };
  await load();
  const onChange = () => load().catch(() => {});
  document.addEventListener('data-changed', onChange);
  return () => document.removeEventListener('data-changed', onChange);
}
