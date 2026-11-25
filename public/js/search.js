// Recherche disponible sur toutes les pages : bouton loupe à côté du menu, « / » ou Ctrl+K, ou un scan
// de code-barres tapé hors d'un champ. Identifiants exacts d'abord (N° de série, code immo, nom…) ;
// un seul résultat exact s'ouvre directement à Entrée. Pendant une campagne, la fiche ouverte est la
// fiche de contrôle ; sinon, la fiche complète.
import { api, qs } from './api.js';
import { esc, icon, fmtNum, showError, materiel, zoneLisible } from './ui.js';
import { navigate } from './app.js';
import { st, nameOf, decouverteModal } from './views/inv.js';

let ouvert = null;

const cible = (r, e) => (r?.campagne ? `/inventaire/fiche/${e.id}` : `/machine/${e.id}`);

/** Ouvre la recherche ; `initial` : caractères déjà tapés (lecteur de codes-barres). */
export function ouvrirRecherche(initial = '') {
  if (ouvert) { ouvert.input.focus(); if (initial) { ouvert.input.value += initial; ouvert.lancer(); } return; }
  const prev = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'nx-gs-wrap';
  wrap.innerHTML = `<div class="nx-gs" role="dialog" aria-modal="true" aria-label="Rechercher un équipement">
    <form class="nx-gs-bar" role="search">${icon('search')}<input type="search" autocomplete="off" spellcheck="false" placeholder="N° de série, code immo, nom, utilisateur…" aria-label="Rechercher ou scanner un équipement"><kbd>Échap</kbd></form>
    <div class="nx-gs-res" role="listbox" aria-label="Résultats"></div></div>`;
  document.getElementById('overlay-root').appendChild(wrap);
  const input = wrap.querySelector('input');
  const res = wrap.querySelector('.nx-gs-res');
  let dernier = null;   // dernière réponse { q, r }
  let lignes = [];      // résultats affichés, dans l'ordre
  let sel = -1;
  let ctrl = null;
  let tempo = null;

  const fermer = () => {
    clearTimeout(tempo);
    ctrl?.abort();
    wrap.remove();
    ouvert = null;
    document.removeEventListener('keydown', clavier, true);
    prev?.focus?.();
  };
  const aller = (e) => { const r = dernier?.r; fermer(); navigate(cible(r, e)); };

  function ligne(e, i, exact) {
    const sous = [materiel(e.marque, e.modele) || e.type_equipement, e.utilisateur, [zoneLisible(e.site), e.emplacement].filter(Boolean).join(' › ')].filter(Boolean).join(' · ');
    const ids = [e.num_serie, e.num_immobilisation ? `Immo ${e.num_immobilisation}` : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="nx-gs-row ${i === sel ? 'on' : ''}" role="option" aria-selected="${i === sel}" data-i="${i}">
      <span class="g-main"><b>${esc(nameOf(e))}</b>${exact && e.correspond ? `<span class="nx-pill k-ok">${esc(e.correspond.join(', '))}</span>` : ''}<span class="sub">${esc(sous)}</span></span>
      <span class="g-side"><span class="mono small">${esc(ids)}</span>${e.hors_perimetre ? '<span class="muted small">hors campagne</span>' : e.statut ? st(e.statut) : ''}</span></button>`;
  }

  function peindre() {
    const q = input.value.trim();
    if (!q) {
      res.innerHTML = `<p class="nx-gs-hint">${icon('scan')}Tapez ou scannez un identifiant. <span class="muted">0001234 et 1234 désignent le même code immo.</span></p>`;
      lignes = [];
      return;
    }
    if (!dernier || dernier.q !== q) return;
    const { r } = dernier;
    lignes = [...r.exacts, ...r.partiels];
    if (sel >= lignes.length) sel = lignes.length - 1;
    if (!lignes.length) {
      const peutDeclarer = r.campagne?.statut === 'en_cours';
      res.innerHTML = `<div class="nx-gs-empty">${icon('search')}<b>Aucun équipement ne correspond à « ${esc(q)} »</b>
        ${peutDeclarer ? `<button type="button" class="btn sm" id="gs-dec">${icon('plus')}Le déclarer comme trouvé hors GLPI</button>` : ''}</div>`;
      res.querySelector('#gs-dec')?.addEventListener('click', async () => {
        try {
          const d = await api.get(`/inventaire/campagnes/${r.campagne.id}`);
          fermer();
          decouverteModal(d, { num_serie: q }, () => navigate('/inventaire/liste?decouverts=1'));
        } catch (err) { showError(err); }
      });
      return;
    }
    const n = r.exacts.length;
    res.innerHTML = `${r.campagne ? `<p class="nx-gs-ctx">${icon('calendar')}Campagne « ${esc(r.campagne.nom)} »</p>` : ''}
      ${n ? `<p class="nx-gs-sec">${n > 1 ? `${fmtNum(n)} fiches portent cet identifiant : ouvrez celle de l'équipement devant vous` : 'Identifiant exact'}</p>${r.exacts.map((e, i) => ligne(e, i, true)).join('')}` : ''}
      ${r.partiels.length ? `<p class="nx-gs-sec">${n ? 'Autres résultats' : 'Résultats'}${r.partiels.length >= 30 ? ' (30 premiers, précisez la recherche)' : ''}</p>${r.partiels.map((e, i) => ligne(e, n + i, false)).join('')}` : ''}`;
    res.querySelector('.nx-gs-row.on')?.scrollIntoView({ block: 'nearest' });
  }

  async function chercher(q) {
    ctrl?.abort();
    ctrl = new AbortController();
    const r = await api.get(`/recherche${qs({ q })}`, { signal: ctrl.signal });
    dernier = { q, r };
    sel = r.exacts.length || r.partiels.length ? 0 : -1;
    peindre();
    return r;
  }
  const lancer = () => {
    clearTimeout(tempo);
    peindre();
    const q = input.value.trim();
    if (q) tempo = setTimeout(() => chercher(q).catch((err) => { if (err.name !== 'AbortError') showError(err); }), 160);
  };

  input.addEventListener('input', lancer);
  // Entrée : un scan est souvent validé avant la fin de la recherche ; on attend alors sa réponse.
  wrap.querySelector('form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = input.value.trim();
    if (!q) return;
    let r = dernier?.q === q ? dernier.r : null;
    if (!r) { clearTimeout(tempo); try { r = await chercher(q); } catch (err) { if (err.name !== 'AbortError') showError(err); return; } }
    if (r.exacts.length === 1 && sel <= 0) { aller(r.exacts[0]); return; }
    if (sel >= 0 && lignes[sel]) aller(lignes[sel]);
  });
  res.addEventListener('click', (ev) => { const b = ev.target.closest('[data-i]'); if (b) aller(lignes[Number(b.dataset.i)]); });
  wrap.addEventListener('mousedown', (ev) => { if (ev.target === wrap) fermer(); });
  function clavier(ev) {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); fermer(); return; }
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      if (!lignes.length) return;
      ev.preventDefault();
      sel = (sel + (ev.key === 'ArrowDown' ? 1 : -1) + lignes.length) % lignes.length;
      peindre();
    }
  }
  document.addEventListener('keydown', clavier, true);
  ouvert = { input, lancer };
  input.value = initial;
  input.focus();
  lancer();
}

/** Raccourcis valables partout : « / » ou Ctrl+K ouvrent la recherche ; un scan hors d'un champ aussi. */
export function initRecherche() {
  const btn = document.getElementById('gsearch');
  btn.innerHTML = icon('search');
  btn.addEventListener('click', () => ouvrirRecherche());
  document.addEventListener('keydown', (ev) => {
    if (ouvert) return;
    const champ = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    const fenetre = document.querySelector('.modal-wrap, .nx-fdrawer');
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') { ev.preventDefault(); ouvrirRecherche(); return; }
    // La liste « Inventorier » a sa propre recherche, qui filtre la liste : elle garde la main.
    if (champ || fenetre || ev.ctrlKey || ev.metaKey || ev.altKey || document.querySelector('.nx-searchbox')) return;
    if (ev.key === '/') { ev.preventDefault(); ouvrirRecherche(); return; }
    if (ev.key.length === 1 && /[\w-]/.test(ev.key)) { ev.preventDefault(); ouvrirRecherche(ev.key); }
  });
}
