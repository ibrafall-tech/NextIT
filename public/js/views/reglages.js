// Paramètres : profil et sauvegarde, champs obligatoires, catégories d'équipements, listes de référence,
// correspondances GLPI. Une section à la fois ; dans chaque section, les groupes sont repliés et les
// actions secondaires (renommer, déplacer, désactiver…) sont rangées dans un menu « ⋯ ».
import { api, auteur } from '../api.js';
import { paintProfile, modeReseau, session } from '../app.js';
import { esc, icon, fmtNum, fmtDateTime, toast, showError, confirmDialog, modal, menu } from '../ui.js';

const TECH_LABELS = { nom_hote: "Nom d'hôte", adresse_ip: 'Adresse IP', adresse_mac: 'Adresse MAC', systeme_exploitation: 'Système', uuid: 'UUID', nb_ports: 'Nombre de ports' };
const ICON_LABELS = { laptop: 'Ordinateur', printer: 'Imprimante', network: 'Réseau', server: 'Serveur', box: 'Boîte', parc: 'Écran', cpu: 'Composant', tag: 'Étiquette' };
const plur = (n, un, plusieurs) => `${fmtNum(n)} ${n > 1 ? plusieurs : un}`;

export async function render(ctx) {
  const { el, reloadMeta } = ctx;
  const [lists, settings, archived, cats, meta] = await Promise.all([api.get('/listes'), api.get('/parametres'), api.get('/equipements/archives'), api.get('/categories'), reloadMeta()]);
  const types = lists.find((l) => l.key === 'type_equipement').valeurs.map((v) => v.valeur);
  const otherLists = lists.filter((l) => l.key !== 'type_equipement');
  const allTypes = cats.familles.flatMap((f) => f.types.map((t) => ({ ...t, famille: f.cle })));
  const typeOf = (name) => allTypes.find((t) => t.type === name);
  const famOf = (cle) => cats.familles.find((f) => f.cle === cle);
  const glpiRetenus = Object.keys(settings.glpi_types || {}).length + Object.keys(settings.glpi_statuts || {}).length;

  const SECTIONS = [
    ['profil', 'Mon profil', 'user'],
    ['controle', 'Champs obligatoires', 'check'],
    ['types', "Types d'équipement", 'layers'],
    ['listes', 'Listes', 'list'],
    ['glpi', 'GLPI', 'echanges'],
    ...(archived.length ? [['ecartees', 'Fiches écartées', 'archive']] : []),
  ];
  const more = (attrs, label) => `<button type="button" class="icon-btn" ${attrs} aria-label="${esc(label)}" data-tip="${esc(label)}">${icon('more')}</button>`;

  const sec = {
    profil: `<div class="nx-tiles">
        <section class="nx-block nx-tile"><span class="nx-tile-ic">${icon('user')}</span><div class="grow"><h2 class="nx-h2">Votre nom</h2><p class="muted small">Enregistré avec chaque contrôle.</p>
          <form class="nx-row" id="f-nom" style="margin-top:12px"><input type="text" id="auteur" maxlength="80" value="${esc(auteur())}" aria-label="Votre nom" style="max-width:280px"><button class="btn primary" type="submit">Enregistrer</button></form></div></section>
        <section class="nx-block nx-tile"><span class="nx-tile-ic">${icon('download')}</span><div class="grow"><h2 class="nx-h2">Sauvegarde</h2><p class="muted small">Une copie de toute la base, à garder sur une clé USB.</p>
          <button class="btn" id="backup" style="margin-top:12px">${icon('download')}Télécharger une sauvegarde</button></div></section></div>`,

    controle: `<section class="nx-block"><div class="nx-block-head"><h2 class="nx-h2">Une fiche est incomplète s'il lui manque :</h2><span class="grow"></span><button class="btn sm primary" id="save-req">Enregistrer</button></div>
        <div class="nx-block-body nx-checkgrid">${meta.champs.map((f) => `<label class="check"><input type="checkbox" data-req="${f.key}" ${settings.champs_obligatoires.includes(f.key) ? 'checked' : ''}> ${esc(f.label)}</label>`).join('')}</div></section>`,

    types: `<div class="nx-stack">${cats.familles.map((f) => `<details class="nx-block nx-fam ${f.actif ? '' : 'off'}">
        <summary><span class="fam-ic">${icon(f.icone || 'box')}</span><b>${esc(f.libelle)}</b><span class="muted small">${plur(f.types.length, 'type', 'types')}${f.actif ? '' : ' · désactivée'}</span><span class="grow"></span>${more(`data-menu-fam="${esc(f.cle)}"`, `Actions sur ${f.libelle}`)}${icon('down')}</summary>
        <table class="nx-table"><tbody>${f.types.map((t) => `<tr class="${t.actif ? '' : 'off'}"><td><b>${esc(t.type)}</b><span class="sub">${t.fiches ? plur(t.fiches, 'équipement', 'équipements') : 'Aucun équipement'}${t.actif ? '' : ' · désactivé'}</span></td>
          <td class="muted small">${t.champs.length ? esc(t.champs.map((k) => TECH_LABELS[k] || k).join(', ')) : 'Aucun champ technique'}</td>
          <td class="r" style="width:48px">${more(`data-menu-type="${esc(t.type)}"`, `Actions sur ${t.type}`)}</td></tr>`).join('')}</tbody></table>
        <form class="nx-addrow" data-add-type="${esc(f.cle)}"><label class="nx-inl grow">Nouveau type<input type="text" maxlength="80"></label><button class="btn sm" type="submit">${icon('plus')}Ajouter</button></form>
      </details>`).join('')}
      <form class="nx-addrow nx-block" id="add-family"><label class="nx-inl grow">Nouvelle famille<input type="text" maxlength="60"></label><button class="btn sm" type="submit">${icon('plus')}Ajouter une famille</button></form></div>`,

    listes: `<div class="nx-stack">${otherLists.map((l) => `<details class="nx-block nx-fam">
        <summary><span class="fam-ic">${icon('list')}</span><b>${esc(l.label.replace(' (fixe)', ''))}</b><span class="muted small">${plur(l.valeurs.length, 'valeur', 'valeurs')}${l.fixe ? ' · fixe' : ''}</span><span class="grow"></span>${icon('down')}</summary>
        <table class="nx-table"><tbody>${l.valeurs.map((v, i) => `<tr><td>${esc(v.valeur)}</td><td class="r" style="width:48px">${l.fixe ? '' : more(`data-menu-val="${v.id}" data-list="${l.key}" data-i="${i}" data-value="${esc(v.valeur)}"`, `Actions sur ${v.valeur}`)}</td></tr>`).join('')}</tbody></table>
        ${l.fixe ? '' : `<form class="nx-addrow" data-add="${l.key}"><label class="nx-inl grow">Nouvelle valeur<input type="text" maxlength="80"></label><button class="btn sm" type="submit">${icon('plus')}Ajouter</button></form>`}
      </details>`).join('')}</div>`,

    glpi: `<div class="nx-stack">
        <section class="nx-block nx-tile"><span class="nx-tile-ic">${icon('hash')}</span><div class="grow"><h2 class="nx-h2">Colonne « Numéro d'inventaire » de GLPI</h2>
          <select id="glpi-col-inv" style="margin-top:10px;max-width:460px"><option value="num_commande" ${settings.glpi_colonne_inventaire !== 'num_inventaire' ? 'selected' : ''}>C'est un N° de commande (commun à un lot)</option><option value="num_inventaire" ${settings.glpi_colonne_inventaire === 'num_inventaire' ? 'selected' : ''}>C'est un vrai N° d'inventaire (un par équipement)</option></select></div></section>
        <details class="nx-block nx-fam"><summary><span class="fam-ic">${icon('pin')}</span><b>Lieux qui ne sont pas des zones</b><span class="muted small">${plur((settings.glpi_lieux_hors_site || []).length, 'lieu', 'lieux')}</span><span class="grow"></span>${icon('down')}</summary>
          <div class="nx-block-body"><div class="chips">${(settings.glpi_lieux_hors_site || []).map((v) => `<span class="chip">${esc(v)}<button data-del-lieu="${esc(v)}" aria-label="Retirer ${esc(v)}">${icon('x')}</button></span>`).join('') || '<span class="muted small">Aucun.</span>'}</div></div>
          <form class="nx-addrow" id="add-lieu"><label class="nx-inl grow">Lieu à ignorer<input type="text" maxlength="60" placeholder="début du libellé, ex. cession"></label><button class="btn sm" type="submit">${icon('plus')}Ajouter</button></form></details>
        <details class="nx-block nx-fam"><summary><span class="fam-ic">${icon('layers')}</span><b>Type d'objet GLPI de chaque type</b><span class="muted small">${plur(types.length, 'type', 'types')}</span><span class="grow"></span>${icon('down')}</summary>
          <div class="nx-block-body nx-checkgrid wide">${types.map((t) => `<label class="field">${esc(t)}<select data-glpi="${esc(t)}">${meta.types_glpi.map((g) => `<option value="${g.key}" ${(settings.glpi_correspondance[t] || 'Peripheral') === g.key ? 'selected' : ''}>${esc(g.label)}</option>`).join('')}</select></label>`).join('')}</div>
          <div class="nx-addrow" style="justify-content:flex-end"><button class="btn sm primary" id="save-glpi">Enregistrer</button></div></details>
        ${glpiRetenus ? `<details class="nx-block nx-fam"><summary><span class="fam-ic">${icon('history')}</span><b>Valeurs GLPI retenues aux imports</b><span class="muted small">${fmtNum(glpiRetenus)}</span><span class="grow"></span>${icon('down')}</summary>
          <table class="nx-table"><tbody>${[...Object.entries(settings.glpi_types || {}).map(([k, v]) => ['glpi_types', k, v]), ...Object.entries(settings.glpi_statuts || {}).map(([k, v]) => ['glpi_statuts', k, `${v.statut}${v.etat ? `, ${v.etat}` : ''}`])]
    .map(([cle, k, v]) => `<tr><td class="mono">${esc(k)}</td><td>${esc(v)}</td><td class="r" style="width:48px"><button class="icon-btn" data-del-map="${cle}|${esc(k)}" aria-label="Retirer" data-tip="Retirer : la question sera reposée au prochain import">${icon('trash')}</button></td></tr>`).join('')}</tbody></table></details>` : ''}
      </div>`,

    ecartees: `<section class="nx-block"><table class="nx-table"><thead><tr><th>Fiche</th><th>Doublon de</th><th>Écartée le</th></tr></thead><tbody>
      ${archived.map((a) => `<tr><td><a class="lnk" href="#/machine/${a.id}">${esc(a.num_inventaire || `Fiche ${a.id}`)}</a></td><td>${a.doublon_de ? `<a class="lnk" href="#/machine/${a.doublon_de}">Fiche ${a.doublon_de}</a>` : ''}</td><td class="muted">${esc(fmtDateTime(a.updated_at))}</td></tr>`).join('')}</tbody></table></section>`,
  };

  let current = 'profil';
  try { current = sessionStorage.getItem('reglages-section') || current; } catch { /* facultatif */ }
  if (!SECTIONS.some(([k]) => k === current)) current = 'profil';

  el.innerHTML = `<div class="nx-head"><div class="grow"><h1 class="nx-title">Paramètres</h1></div></div>
    <div class="nx-set"><nav class="nx-set-nav" aria-label="Sections des paramètres">${SECTIONS.map(([k, l, ic]) => `<a href="#" data-sec="${k}">${icon(ic)}${esc(l)}</a>`).join('')}</nav>
      <div class="nx-set-body">${SECTIONS.map(([k]) => `<div data-panel="${k}">${sec[k]}</div>`).join('')}</div></div>`;

  const show = (k) => {
    current = k;
    el.querySelectorAll('[data-sec]').forEach((a) => { const on = a.dataset.sec === k; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    el.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== k; });
    try { sessionStorage.setItem('reglages-section', k); } catch { /* facultatif */ }
  };
  el.querySelectorAll('[data-sec]').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); show(a.dataset.sec); }));
  show(current);

  // Après une modification : la page se recharge sur la même section, les groupes ouverts restent ouverts.
  const again = () => {
    try { sessionStorage.setItem('reglages-ouverts', JSON.stringify([...el.querySelectorAll('details[open] summary b')].map((b) => b.textContent))); } catch { /* facultatif */ }
    ctx.navigate('/parametres');
  };
  try { const ouverts = JSON.parse(sessionStorage.getItem('reglages-ouverts') || '[]'); el.querySelectorAll('details.nx-fam').forEach((d) => { if (ouverts.includes(d.querySelector('summary b')?.textContent)) d.open = true; }); sessionStorage.removeItem('reglages-ouverts'); } catch { /* facultatif */ }
  const put = async (body, msg) => { try { await api.put('/types', body); toast(msg); again(); } catch (err) { showError(err); } };
  const ask = ({ title, body, ok = 'Enregistrer', onOk }) => {
    const dlg = modal({ title, body, footer: `<button class="btn" data-close>Annuler</button><button class="btn primary" id="ok">${esc(ok)}</button>` });
    dlg.el.querySelector('#ok').addEventListener('click', () => onOk(dlg));
    dlg.el.querySelector('form')?.addEventListener('submit', (ev) => { ev.preventDefault(); onOk(dlg); });
    return dlg;
  };

  // ---------------------------------------------------------------- Profil, sauvegarde, champs obligatoires
  // Édition réseau : le nom est celui du compte connecté (enregistré avec chaque contrôle), non modifiable ici.
  if (modeReseau()) {
    const champ = el.querySelector('#auteur');
    champ.value = session.utilisateur || '';
    champ.disabled = true;
    el.querySelector('#f-nom [type="submit"], #f-nom button')?.setAttribute('hidden', '');
    champ.insertAdjacentHTML('afterend', '<p class="muted small" style="margin-top:6px">Compte connecté : le nom vient de la connexion.</p>');
  }
  el.querySelector('#f-nom').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = el.querySelector('#auteur').value.trim();
    if (!v) { el.querySelector('#auteur').focus(); return; }
    try { localStorage.setItem('auteur', v); } catch { /* stockage indisponible */ }
    paintProfile();
    toast('Nom enregistré.');
  });
  el.querySelector('#backup').addEventListener('click', async () => {
    try { const r = await api.download('/sauvegarde'); toast(`« ${r.name} » téléchargé.`); } catch (err) { showError(err); }
  });
  el.querySelector('#save-req').addEventListener('click', async () => {
    try {
      await api.put('/parametres', { champs_obligatoires: [...el.querySelectorAll('[data-req]:checked')].map((c) => c.dataset.req) });
      await reloadMeta();
      toast('Champs obligatoires enregistrés.');
    } catch (err) { showError(err); }
  });

  // ---------------------------------------------------------------- Familles et types
  el.querySelector('#add-family').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = ev.currentTarget.querySelector('input');
    if (!input.value.trim()) return;
    try { await api.post('/familles', { libelle: input.value }); toast('Famille ajoutée.'); again(); } catch (err) { showError(err); }
  });
  el.querySelectorAll('[data-add-type]').forEach((f) => f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = f.querySelector('input');
    if (!input.value.trim()) return;
    try { await api.post('/types', { type: input.value, famille: f.dataset.addType }); toast('Type ajouté.'); again(); } catch (err) { showError(err); }
  }));
  const famActions = (f) => [
    { label: 'Renommer…', icon: 'edit', action: () => ask({ title: 'Renommer la famille', body: `<form><label class="field">Nom<input type="text" id="rename" maxlength="60" value="${esc(f.libelle)}"></label></form>`, ok: 'Renommer', onOk: async (dlg) => { try { await api.put(`/familles/${encodeURIComponent(f.cle)}`, { libelle: dlg.el.querySelector('#rename').value }); dlg.close(); toast('Famille renommée.'); again(); } catch (err) { showError(err); } } }) },
    { label: "Changer l'icône…", icon: f.icone || 'box', action: () => ask({ title: `Icône de « ${f.libelle} »`, body: `<div class="nx-icopick">${cats.icones.map((i) => `<label><input type="radio" name="ico" value="${i}" ${f.icone === i ? 'checked' : ''}>${icon(i)}<span>${esc(ICON_LABELS[i] || i)}</span></label>`).join('')}</div>`, onOk: async (dlg) => { try { await api.put(`/familles/${encodeURIComponent(f.cle)}`, { icone: dlg.el.querySelector('[name="ico"]:checked')?.value }); dlg.close(); toast('Icône enregistrée.'); again(); } catch (err) { showError(err); } } }) },
    { label: f.actif ? 'Désactiver la famille' : 'Réactiver la famille', icon: f.actif ? 'x' : 'plus', action: async () => { try { await api.put(`/familles/${encodeURIComponent(f.cle)}`, { actif: !f.actif }); toast(f.actif ? 'Famille désactivée : ses fiches restent.' : 'Famille réactivée.'); again(); } catch (err) { showError(err); } } },
  ];
  const typeActions = (t) => [
    { label: 'Champs techniques…', icon: 'cpu', action: () => ask({ title: `Champs techniques : ${t.type}`, body: `<div class="nx-checkgrid">${cats.champs_techniques.map((k) => `<label class="check"><input type="checkbox" data-c="${k}" ${t.champs.includes(k) ? 'checked' : ''}> ${esc(TECH_LABELS[k] || k)}</label>`).join('')}</div>`, onOk: (dlg) => { dlg.close(); put({ type: t.type, champs: [...dlg.el.querySelectorAll('[data-c]:checked')].map((c) => c.dataset.c) }, 'Champs du type enregistrés.'); } }) },
    { label: 'Champs obligatoires…', icon: 'check', action: () => {
      const cur = t.obligatoires || settings.champs_obligatoires;
      const dlg = ask({ title: `Champs obligatoires : ${t.type}`, body: `<label class="check mb"><input type="checkbox" id="general" ${t.obligatoires ? '' : 'checked'}> Comme les autres types</label><div class="nx-checkgrid" id="req-list">${meta.champs.map((f) => `<label class="check"><input type="checkbox" data-r="${f.key}" ${cur.includes(f.key) ? 'checked' : ''}> ${esc(f.label)}</label>`).join('')}</div>`,
        onOk: (d) => { d.close(); put({ type: t.type, obligatoires: d.el.querySelector('#general').checked ? null : [...d.el.querySelectorAll('[data-r]:checked')].map((c) => c.dataset.r) }, 'Champs obligatoires du type enregistrés.'); } });
      const g = dlg.el.querySelector('#general');
      const sync = () => dlg.el.querySelectorAll('[data-r]').forEach((c) => { c.disabled = g.checked; });
      g.addEventListener('change', sync);
      sync();
    } },
    { label: 'Renommer ou fusionner…', icon: 'edit', action: () => {
      const others = types.filter((x) => x !== t.type);
      ask({ title: `Renommer « ${t.type} »`, body: `<form><label class="field">Nouveau nom<input type="text" id="rename" maxlength="80" value="${esc(t.type)}" list="dl-types"></label></form><datalist id="dl-types">${others.map((x) => `<option value="${esc(x)}">`).join('')}</datalist><p class="small muted mt">Le nom d'un type existant fusionne les deux.</p>`, ok: 'Renommer',
        onOk: async (dlg) => {
          const nom = dlg.el.querySelector('#rename').value.trim();
          const fusion = others.includes(nom);
          if (fusion && !(await confirmDialog({ title: 'Fusionner les deux types', message: `Les fiches « ${esc(t.type)} » passent dans « ${esc(nom)} ».`, confirmLabel: 'Fusionner' }))) return;
          dlg.close();
          put({ type: t.type, nom, fusion }, fusion ? 'Types fusionnés.' : 'Type renommé.');
        } });
    } },
    { label: 'Changer de famille…', icon: 'layers', action: () => ask({ title: `Famille de « ${t.type} »`, body: `<label class="field">Famille<select id="fam">${cats.familles.map((f) => `<option value="${esc(f.cle)}" ${f.cle === t.famille ? 'selected' : ''}>${esc(f.libelle)}</option>`).join('')}</select></label>`, ok: 'Déplacer', onOk: (dlg) => { dlg.close(); put({ type: t.type, famille: dlg.el.querySelector('#fam').value }, 'Type déplacé.'); } }) },
    { label: t.actif ? 'Désactiver' : 'Réactiver', icon: t.actif ? 'x' : 'plus', action: () => put({ type: t.type, actif: !t.actif }, t.actif ? 'Type désactivé : ses fiches restent.' : 'Type réactivé.') },
    ...(t.fiches ? [] : [{ label: 'Supprimer', icon: 'trash', action: async () => {
      if (!(await confirmDialog({ title: `Supprimer « ${t.type} »`, message: "Ce type n'a aucun équipement.", confirmLabel: 'Supprimer le type', danger: true }))) return;
      try { await api.del(`/listes/${t.id}`); toast('Type supprimé.'); again(); } catch (err) { showError(err); }
    } }]),
  ];

  // ---------------------------------------------------------------- Listes de référence
  el.querySelectorAll('[data-add]').forEach((f) => f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = f.querySelector('input');
    if (!input.value.trim()) return;
    try { await api.post('/listes', { categorie: f.dataset.add, valeur: input.value }); toast('Valeur ajoutée.'); again(); } catch (err) { showError(err); }
  }));
  const valActions = (b) => {
    const id = b.dataset.menuVal;
    const valeur0 = b.dataset.value;
    const i = Number(b.dataset.i);
    return [
      ...(i > 0 ? [{ label: 'Monter', icon: 'up', action: async () => {
        const ids = lists.find((x) => x.key === b.dataset.list).valeurs.map((v) => v.id);
        [ids[i], ids[i - 1]] = [ids[i - 1], ids[i]];
        try { await api.put(`/listes/ordre/${b.dataset.list}`, { ids }); again(); } catch (err) { showError(err); }
      } }] : []),
      { label: 'Renommer ou fusionner…', icon: 'edit', action: () => ask({ title: 'Renommer la valeur', body: `<form><label class="field">Nouvelle valeur<input type="text" id="rename" maxlength="80" value="${esc(valeur0)}"></label></form><p class="small muted mt">Les fiches sont mises à jour.</p>`, ok: 'Renommer',
        onOk: async (dlg) => {
          const valeur = dlg.el.querySelector('#rename').value;
          try { await api.put(`/listes/${id}`, { valeur }); dlg.close(); toast('Valeur renommée.'); again(); } catch (err) {
            if (err.status === 409 && /existe déjà/.test(err.message)) {
              if (!(await confirmDialog({ title: 'Fusionner les deux valeurs', message: `« ${esc(valeur0)} » sera remplacée par « ${esc(valeur)} » sur toutes les fiches.`, confirmLabel: 'Fusionner' }))) return;
              try { await api.put(`/listes/${id}`, { valeur, fusion: true }); dlg.close(); toast('Valeurs fusionnées.'); again(); } catch (e2) { showError(e2); }
            } else showError(err);
          }
        } }) },
      { label: 'Retirer', icon: 'trash', action: async () => {
        if (!(await confirmDialog({ title: `Retirer « ${valeur0} »`, message: 'Une valeur utilisée par des fiches ne peut pas être retirée : renommez-la ou fusionnez-la.', confirmLabel: 'Retirer la valeur', danger: true }))) return;
        try { await api.del(`/listes/${id}`); toast('Valeur retirée.'); again(); } catch (err) { showError(err); }
      } },
    ];
  };

  // Menus « ⋯ » : un seul écouteur pour toute la page. Le clic ne replie pas le groupe.
  el.querySelector('.nx-set-body').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-menu-fam], [data-menu-type], [data-menu-val]');
    if (!b) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (b.dataset.menuFam) menu(b, famActions(famOf(b.dataset.menuFam)));
    else if (b.dataset.menuType) menu(b, typeActions(typeOf(b.dataset.menuType)));
    else menu(b, valActions(b));
  });

  // ---------------------------------------------------------------- GLPI
  el.querySelector('#save-glpi').addEventListener('click', async () => {
    try {
      await api.put('/parametres', { glpi_correspondance: Object.fromEntries([...el.querySelectorAll('[data-glpi]')].map((s) => [s.dataset.glpi, s.value])) });
      await reloadMeta();
      toast('Correspondance enregistrée.');
    } catch (err) { showError(err); }
  });
  el.querySelectorAll('[data-del-map]').forEach((b) => b.addEventListener('click', async () => {
    const [cle, k] = b.dataset.delMap.split('|');
    const m = { ...settings[cle] };
    delete m[k];
    try { await api.put('/parametres', { [cle]: m }); toast('Valeur retirée.'); again(); } catch (err) { showError(err); }
  }));
  el.querySelectorAll('[data-del-lieu]').forEach((b) => b.addEventListener('click', async () => {
    try { await api.put('/parametres', { glpi_lieux_hors_site: (settings.glpi_lieux_hors_site || []).filter((v) => v !== b.dataset.delLieu) }); again(); } catch (err) { showError(err); }
  }));
  el.querySelector('#glpi-col-inv').addEventListener('change', async (ev) => {
    try { await api.put('/parametres', { glpi_colonne_inventaire: ev.currentTarget.value }); toast('Enregistré : s\'applique aux prochains imports.'); } catch (err) { showError(err); }
  });
  el.querySelector('#add-lieu').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = ev.currentTarget.querySelector('input').value.trim();
    if (!v) return;
    try { await api.put('/parametres', { glpi_lieux_hors_site: [...(settings.glpi_lieux_hors_site || []), v] }); again(); } catch (err) { showError(err); }
  });
}
