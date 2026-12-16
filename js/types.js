// Types de questions : libellés, durées et correction.

export const TYPES = [
  { key: 'flashcard', label: 'Flashcards', short: 'Flashcard' },
  { key: 'qcu', label: 'QCU', short: 'QCU' },
  { key: 'qcm', label: 'QCM', short: 'QCM' },
  { key: 'vf', label: 'Vrai / Faux', short: 'Vrai ou faux' },
  { key: 'ordre', label: 'Remise en ordre', short: 'Remise en ordre' },
  { key: 'assoc', label: 'Association', short: 'Association' },
  { key: 'tri', label: 'Tri', short: 'Tri en catégories' },
  { key: 'courte', label: 'Réponse courte', short: 'Réponse courte' },
  { key: 'cas', label: 'Cas pratique', short: 'Cas pratique' },
  { key: 'redaction', label: 'Rédaction', short: 'Rédaction' }
];
export const TYPE_KEYS = TYPES.map((t) => t.key);
export const typeLabel = (k) => (TYPES.find((t) => t.key === k) || {}).short || k;

export const NIVEAUX = { 1: 'Facile', 2: 'Moyen', 3: 'Difficile' };

/** Temps de réponse (secondes) : 20 / 40 / 60 s selon la difficulté, plus du temps
 *  selon la forme (paires, éléments à classer) et la longueur du texte à lire. */
export function timeFor(it) {
  if (it.temps > 0) return it.temps; // temps fixé dans le contenu (ex. calcul de tête)
  const n = it.niveau || 1;
  let t = n >= 3 ? 60 : n === 2 ? 40 : 20;
  const f = formatOf(it);
  if (f === 'assoc') t += 7 * (it.paires?.length || 0);
  else if (f === 'tri') t += 5 * (it.items?.length || 0);
  else if (f === 'ordre') t += 10 * (it.items?.length || 0); // remettre en ordre demande de relire plusieurs fois
  else if (f === 'qcm') t += 10;
  if (it.type === 'cas') t += 10; // lire la situation avant la question
  if (f === 'courte') t += 10; // taper la réponse
  // Lire un tableau ou un graphique prend du temps : ≈ 0,6 s par case, 15 s par graphique.
  const fig = it.figure;
  if (fig) t += fig.type === 'tableau' ? 0.6 * (fig.lignes?.length || 0) * (fig.entetes?.length || 1) : 15;
  const txt = [it.scenario, it.question, it.affirmation, ...(it.choix || []), ...(it.items || []).map((x) => (Array.isArray(x) ? x[0] : x)), ...(it.paires || []).flat()]
    .filter((x) => typeof x === 'string').join(' ');
  t += Math.max(0, txt.length - 100) / 12; // ≈ temps de lecture (≈ 12 caractères/s, sans se presser)
  return Math.min(180, Math.ceil(t / 5) * 5);
}

/** Choisit une formulation au hasard quand un champ en propose plusieurs (tableau de variantes). */
export function resolveVariants(it, forced = null) {
  // Un seul tirage par question : les variantes de même rang vont ensemble
  // (scénario n°2 ↔ choix n°2), ce qui permet de varier la situation ET les réponses.
  const champs = ['question', 'affirmation', 'scenario', 'recto', 'verso', 'explication'];
  const tailles = [...champs.map((k) => it[k]), ...(Array.isArray(it.choix) ? it.choix : [])].filter(Array.isArray).map((v) => v.length);
  const n = tailles.length ? Math.max(...tailles) : 1, idx = Number.isInteger(forced) ? forced % n : Math.floor(Math.random() * n);
  const pick = (v) => (Array.isArray(v) ? v[idx % v.length] : v);
  const out = { ...it };
  for (const k of champs) if (Array.isArray(out[k])) out[k] = pick(out[k]);
  if (Array.isArray(out.choix)) out.choix = out.choix.map(pick);
  return out;
}

/** Format effectif d'une question (un cas pratique emprunte le format de sa question). */
export const formatOf = (it) => (it.type === 'cas' ? it.format || 'qcu' : it.type);

/** Normalise une réponse tapée : minuscules, sans accents, sans ponctuation superflue. */
export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[’'`´]/g, ' ')
    .replace(/[«»"“”.,;:!?()\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Réponse courte : tolère les accents, la casse et une petite faute de frappe. */
const sansArticle = (s) => s.replace(/^(le|la|les|l|un|une|des|du) /, '');

// Nombres : « 15,0 », « 15 points », « 48 % » valent 15 et 48.
const nombre = (s) => { const m = String(s || '').trim().match(/^([+\-−]?\d+(?:[.,]\d+)?)\s*(%|points?|pts?|ans|mois|jours?|semaines?)?\.?$/i); return m ? Number(m[1].replace(',', '.').replace('−', '-')) : null; };

export function checkCourte(input, reponses) {
  const x = sansArticle(normalize(input));
  if (!x) return false;
  const nx = nombre(input);
  return (reponses || []).some((r) => {
    if (nx !== null && nombre(r) !== null) return nx === nombre(r);
    const y = sansArticle(normalize(r));
    if (x === y) return true;
    const tol = y.length >= 12 ? 2 : y.length >= 5 ? 1 : 0;
    return lev(x, y) <= tol;
  });
}

export function sameSet(a, b) {
  const A = new Set(a), B = new Set(b);
  return A.size === B.size && [...A].every((x) => B.has(x));
}

/** Nombre de situations différentes d'une question (variantes alignées). */
export function nbVariantes(it) {
  const champs = ['question', 'affirmation', 'scenario', 'recto', 'verso', 'explication'];
  const t = [...champs.map((k) => it[k]), ...(Array.isArray(it.choix) ? it.choix : [])].filter(Array.isArray).map((v) => v.length);
  return t.length ? Math.max(...t) : 1;
}
