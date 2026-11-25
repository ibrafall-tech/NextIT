// Client de l'API : gestion des erreurs, téléchargements et cache des lectures.
// Les écrans s'affichent depuis le cache puis se rafraîchissent en arrière-plan.

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.message || `Erreur ${status}`);
    this.status = status;
    this.errors = body?.erreurs || [];
    this.body = body;
  }
}

const cache = new Map();

export function auteur() {
  try { return localStorage.getItem('auteur') || ''; } catch { return ''; }
}

function headers() {
  const a = auteur();
  return a ? { 'X-Auteur': encodeURIComponent(a) } : {};
}

async function request(method, url, body, signal) {
  const opts = { method, headers: headers(), signal };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`/api${url}`, opts);
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, { message: "Le serveur ne répond pas. Vérifiez que NexIT est bien démarré." });
  }
  if (res.status === 204) return null;
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : await res.text();
  // Édition réseau : session expirée ou absente, retour à la page de connexion.
  if (res.status === 401 && isJson && data?.connexion) { location.href = '/connexion.html'; }
  if (!res.ok) throw new ApiError(res.status, isJson ? data : { message: data });
  return data;
}

async function write(method, url, body) {
  const data = await request(method, url, body);
  cache.clear();
  document.dispatchEvent(new CustomEvent('data-changed'));
  return data;
}

export const api = {
  async get(url, { signal } = {}) {
    const data = await request('GET', url, undefined, signal);
    cache.set(url, data);
    return data;
  },
  /** Dernière réponse connue pour cette adresse, sans appel réseau. */
  cached: (url) => cache.get(url),
  post: (url, body) => write('POST', url, body ?? {}),
  put: (url, body) => write('PUT', url, body ?? {}),
  del: (url) => write('DELETE', url),

  async download(url) {
    const res = await fetch(`/api${url}`, { headers: headers() });
    if (!res.ok) {
      const body = (res.headers.get('content-type') || '').includes('json') ? await res.json() : { message: await res.text() };
      throw new ApiError(res.status, body);
    }
    const blob = await res.blob();
    const cd = res.headers.get('content-disposition') || '';
    const m = cd.match(/filename\*=UTF-8''([^;]+)/) || cd.match(/filename="([^"]+)"/);
    const name = m ? decodeURIComponent(m[1]) : 'export';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return { name, count: Number(res.headers.get('x-nombre-equipements')) };
  },
};

export function qs(params) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v !== undefined && v !== null && v !== '') s.set(k, v);
  }
  const str = s.toString();
  return str ? `?${str}` : '';
}
