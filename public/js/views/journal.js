// Journal : tout ce qui a changé dans le parc.
import { api, qs } from '../api.js';
import { esc, fmtDateTime, fmtNum, emptyState } from '../ui.js';
import { actionLabel } from '../machine.js';

const ACTIONS = ['creation', 'modification', 'suppression', 'situation', 'panne', 'maintenance', 'statut', 'doublon', 'fusion', 'import', 'export', 'restauration'];
const LIMIT = 100;

export async function render({ el }) {
  const state = { action: '', offset: 0 };
  el.innerHTML = `<div class="page-head"><h1>Journal</h1></div>
    <div class="toolbar"><label class="field"><span class="sr">Type d'événement</span><select id="action"><option value="">Tous les événements</option>${ACTIONS.map((a) => `<option value="${a}">${esc(actionLabel(a))}</option>`).join('')}</select></label></div>
    <div class="panel" id="list"></div>`;
  const list = el.querySelector('#list');
  async function load() {
    const d = await api.get(`/historique${qs({ action: state.action, limit: LIMIT, offset: state.offset })}`);
    if (!d.items.length) { list.innerHTML = emptyState('Rien à afficher', 'Les changements apparaîtront ici.'); return; }
    list.innerHTML = `<div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>Événement</th><th>Machine</th><th>Détail</th><th>Auteur</th></tr></thead>
      <tbody>${d.items.map((h) => `<tr><td class="nowrap">${esc(fmtDateTime(h.created_at))}</td><td><span class="tag">${esc(actionLabel(h.action))}</span></td>
        <td class="nowrap">${h.equipement_id && h.num_inventaire ? `<a href="#/machine/${h.equipement_id}">${esc(h.num_inventaire)}</a>` : ''}</td>
        <td>${esc(h.resume || '')}${(h.details?.changements || []).map((c) => `<div class="t2">${esc(c.libelle)} : ${esc(c.avant ?? 'vide')} devient ${esc(c.apres ?? 'vide')}</div>`).join('')}</td>
        <td>${esc(h.auteur || '')}</td></tr>`).join('')}</tbody></table></div>
      <div class="pager"><span>${fmtNum(d.total)} événement(s)</span><div class="actions"><button class="btn sm" id="prev" ${state.offset === 0 ? 'disabled' : ''}>Plus récents</button><button class="btn sm" id="next" ${state.offset + LIMIT >= d.total ? 'disabled' : ''}>Plus anciens</button></div></div>`;
    list.querySelector('#prev').addEventListener('click', () => { state.offset = Math.max(0, state.offset - LIMIT); load(); });
    list.querySelector('#next').addEventListener('click', () => { state.offset += LIMIT; load(); });
  }
  el.querySelector('#action').addEventListener('change', (ev) => { state.action = ev.target.value; state.offset = 0; load(); });
  await load();
}
