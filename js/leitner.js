// Boîte de Leitner : 5 boîtes. Boîte 0 = jamais vue.
// Délai (en jours) avant qu'une carte redevienne « à revoir », selon sa boîte : J1, J3, J7, J14, J30.
export const INTERVALS = { 0: 0, 1: 1, 2: 2, 3: 4, 4: 7, 5: 16 };
export const MAX_BOX = 5;
export const SAME_DAY_GAP = 5 * 60 * 60 * 1000; // 5 h entre deux montées le même jour (cartes nouvelles)

const DAY = 24 * 60 * 60 * 1000;

export function today(d = new Date()) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), j = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${j}`;
}

export function startOfDay(ts) {
  const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime();
}

/** Date (ms, début de journée) à laquelle la carte redevient à revoir. */
export function dueDate(p) {
  if (!p || !p.box) return 0;
  return startOfDay(p.last) + (INTERVALS[p.box] ?? 0) * DAY;
}

/** Une carte est-elle à revoir aujourd'hui ? (Jamais vue = oui.) */
export function isDue(p, now = Date.now()) {
  if (!p || !p.box) return true;
  return dueDate(p) <= startOfDay(now);
}

/**
 * Nouvel état d'une carte après une réponse (méthode de Leitner, version classique).
 * - Erreur : retour en boîte 1, à revoir le lendemain.
 * - Bonne réponse sur une carte à revoir (ou jamais vue) : elle monte d'une boîte.
 * - Exception : une carte nouvelle passée en boîte 1 aujourd'hui peut monter une 2e fois le même jour,
 *   si au moins 5 h séparent les deux bonnes réponses.
 * - Bonne réponse en avance : simple entraînement, la boîte et la date ne bougent pas.
 * - « Au pif » : la carte reste dans sa boîte (sa date est recalculée si elle était à revoir).
 * Le champ `practice` indique un entraînement sans effet sur la boîte.
 */
export function nextState(p, correct, conf, now = Date.now()) {
  const box = p?.box || 0;
  const base = { seen: (p?.seen || 0) + 1, ok: (p?.ok || 0) + (correct ? 1 : 0), ko: (p?.ko || 0) + (correct ? 0 : 1), vu: now, conf: conf || null };
  if (!correct) return { ...base, box: 1, last: now, up: null, err: true, practice: false };
  const due = isDue(p, now);
  const secondToday = box === 1 && p?.up && startOfDay(p.up) === startOfDay(now) && p?.newUp && now - p.up >= SAME_DAY_GAP;
  if (conf === 'pif') {
    if (box === 0) return { ...base, box: 1, last: now, up: null, err: false, practice: false };
    if (due) return { ...base, box, last: now, up: p?.up || null, err: false, practice: false };
    return { ...base, box, last: p.last, up: p?.up || null, err: false, practice: true };
  }
  if (box === 0) return { ...base, box: 1, last: now, up: now, newUp: true, err: false, practice: false };
  if (due || secondToday) return { ...base, box: Math.min(MAX_BOX, box + 1), last: now, up: now, newUp: false, err: false, practice: false };
  return { ...base, box, last: p.last, up: p?.up || null, newUp: p?.newUp || false, err: false, practice: true };
}

/**
 * Maîtrise d'un élément (0 à 1) : 0 s'il n'a jamais été vu ou si la dernière réponse était fausse,
 * puis 25 % en boîte 1, 50 % en boîte 2, 75 % en boîte 3, 100 % en boîtes 4 et 5.
 */
export function itemMastery(p) {
  if (!p || !p.box || p.err) return 0;
  return Math.min(1, p.box / 4);
}

/**
 * Maîtrise par notion. Chaque question est rattachée à une notion (champ `notion`) ;
 * sans notion, la question compte comme une notion à elle seule.
 * - Une notion jamais abordée vaut 0.
 * - Sinon : moyenne de la maîtrise des questions DÉJÀ VUES de la notion (les autres ne la font pas baisser).
 * - Tant que la notion n'est pas confirmée (2 questions différentes réussies, ou une question en boîte 3 ou plus),
 *   elle est plafonnée à 50 % : une seule bonne réponse peut être un coup de chance.
 * Statut : 'nouvelle' (jamais vue), 'revoir' (dernière réponse fausse sur une de ses questions),
 *          'maitrisee' (confirmée et ≥ 75 %), 'encours' sinon.
 */
export function notionStats(items, prog) {
  const groups = new Map();
  for (const it of items) {
    const id = typeof it === 'string' ? it : it.id;
    const key = typeof it === 'string' || !it.notion ? `#${id}` : `${it.chapitre || ''}|${it.notion}`;
    if (!groups.has(key)) groups.set(key, { nom: typeof it === 'string' ? id : it.notion || id, chapitre: it.chapitre, ids: [] });
    groups.get(key).ids.push(id);
  }
  const notions = [...groups.values()].map((g) => {
    const seen = g.ids.filter((id) => prog[id]?.seen || prog[id]?.box);
    if (!seen.length) return { ...g, vus: 0, score: 0, statut: 'nouvelle' };
    const avg = seen.reduce((a, id) => a + itemMastery(prog[id]), 0) / seen.length;
    const ok = seen.filter((id) => prog[id]?.box && !prog[id]?.err).length;
    const confirmed = ok >= 2 || seen.some((id) => (prog[id]?.box || 0) >= 3 && !prog[id]?.err);
    const score = confirmed ? avg : Math.min(avg, 0.5);
    const statut = seen.some((id) => prog[id]?.err) ? 'revoir' : confirmed && score >= 0.75 ? 'maitrisee' : 'encours';
    return { ...g, vus: seen.length, score, statut };
  });
  const pctAll = notions.length ? Math.round((notions.reduce((a, n) => a + n.score, 0) / notions.length) * 100) : 0;
  return { notions, mastery: pctAll };
}

/** Maîtrise d'un ensemble de questions (objets avec `notion`, ou simples identifiants), en %. */
export function mastery(items, prog) {
  return notionStats(items, prog).mastery;
}

/** Nombre d'éléments déjà vus au moins une fois. */
export function seenCount(ids, prog) {
  return ids.filter((id) => prog[id]?.seen).length;
}

/**
 * Ordonne les éléments pour une session : d'abord ceux à revoir (boîtes basses en premier),
 * puis les jamais vus, puis le reste. Un peu de hasard à priorité égale.
 */
/** La carte peut-elle monter de boîte aujourd'hui ? (à revoir aujourd'hui, ou 2e montée du jour possible) */
export function canClimb(p, now = Date.now()) {
  if (!p || !p.box) return false;
  if (isDue(p, now)) return true;
  return p.box === 1 && p.newUp && p.up && startOfDay(p.up) === startOfDay(now) && now - p.up >= SAME_DAY_GAP;
}

/**
 * Ordonne les éléments pour une session :
 * 1. ceux qui peuvent monter de boîte aujourd'hui (boîtes basses d'abord),
 * 2. les jamais vus,
 * 3. le reste (déjà vus, qui ne peuvent pas monter aujourd'hui : simple entraînement), les moins sûrs d'abord.
 * Un peu de hasard à priorité égale.
 */
// ---- Priorité des notions : 1 socle, 2 approfondissement, 3 détail (champ `prio` des éléments).
export const PRIO_NOMS = ['', 'Socle', 'Approfondissement', 'Détail'];
export const SEUIL_DEBLOCAGE = 0.75;
/** Une question est acquise quand sa dernière réponse est juste et qu'elle a passé la boîte 1. */
export const acquise = (p) => !!p && !p.err && (p.box || 0) >= 2;
/**
 * Niveaux ouverts dans un chapitre : le socle d'abord ; les approfondissements quand 75 % des questions
 * du socle sont acquises ; les détails quand 75 % des approfondissements le sont aussi.
 */
export function niveauxChapitre(items, prog) {
  const part = (k) => {
    const L = items.filter((it) => (it.prio || 1) === k);
    return L.length ? L.filter((it) => acquise(prog[it.id])).length / L.length : 1;
  };
  const socle = part(1), appro = part(2);
  const max = socle < SEUIL_DEBLOCAGE ? 1 : appro < SEUIL_DEBLOCAGE ? 2 : 3;
  return { max, socle, appro, aAppro: items.some((it) => it.prio === 2), aDetail: items.some((it) => it.prio === 3) };
}
/** Garde les questions ouvertes ; une question déjà vue reste toujours disponible (ses révisions continuent). */
export function filtrerOuvertes(items, prog, toutOuvrir = false, base = items) {
  if (toutOuvrir) return items;
  // Les niveaux se calculent sur tout le chapitre (base), pas seulement sur les types cochés.
  const parChap = {};
  for (const it of base) (parChap[it.chapitre] = parChap[it.chapitre] || []).push(it);
  const max = {};
  for (const [c, L] of Object.entries(parChap)) max[c] = niveauxChapitre(L, prog).max;
  return items.filter((it) => (it.prio || 1) <= (max[it.chapitre] || 3) || prog[it.id]?.seen);
}

export function prioritize(items, prog, now = Date.now()) {
  // À revoir aujourd'hui d'abord (le socle avant le reste), puis les nouvelles questions du socle, puis le reste.
  const score = (it) => {
    const p = prog[it.id], k = (it.prio || 1) - 1;
    if (canClimb(p, now)) return p.box / 10 + k * 0.2;
    if (!p || !p.box) return 1 + k * 0.4;
    return 2 + p.box / 10 + (p.err ? -0.05 : 0) + k * 0.2;
  };
  return items
    .map((it) => ({ it, s: score(it) + Math.random() * 0.05 }))
    .sort((a, b) => a.s - b.s)
    .map((x) => x.it);
}

/**
 * Plan d'une session (3.6.0) : un mélange de questions à revoir et de nouvelles, pour ne jamais bloquer la découverte.
 * - Part des nouvelles : 40 % tant qu'il reste des notions jamais vues et que l'examen est à plus de 7 jours,
 *   20 % dans la dernière semaine, 10 % les 2 derniers jours ; 25 % quand toutes les notions ont été vues.
 *   S'il n'y a pas assez de questions à revoir, les nouvelles complètent (et inversement).
 * - Questions à revoir : d'abord les erreurs, puis les boîtes basses, puis les plus en retard.
 * - Nouvelles : d'abord une question de chaque notion jamais vue (le socle avant le reste), en commençant par les
 *   chapitres déjà entamés (les « trous » d'un chapitre appris) puis dans l'ordre du cours ; ensuite les autres.
 * - Les nouvelles sont réparties dans la session, pas toutes à la fin.
 */
export function partNouvelles(jx, notionsNeuves) {
  if (jx != null && jx <= 2) return 0.1;
  if (jx != null && jx <= 7) return 0.2;
  return notionsNeuves ? 0.4 : 0.25;
}
export function planSession(items, prog, n, { jx = null, ordre = {}, now = Date.now(), completer = true } = {}) {
  const rnd = () => Math.random() * 0.01;
  const revoir = items.filter((it) => canClimb(prog[it.id], now))
    .map((it) => { const p = prog[it.id]; return { it, s: (p.err ? 0 : p.box) * 100 - Math.min(99, (startOfDay(now) - dueDate(p)) / DAY) + rnd() }; })
    .sort((a, b) => a.s - b.s).map((x) => x.it);
  const neuves = items.filter((it) => !prog[it.id]?.box);
  // Chapitres entamés et notions déjà vues (sur toutes les questions données, flashcards comprises)
  const vusChap = {}, notionVue = new Set();
  for (const it of items) if (prog[it.id]?.box) { vusChap[it.chapitre] = (vusChap[it.chapitre] || 0) + 1; notionVue.add(`${it.chapitre}|${it.notion || it.id}`); }
  // Mélange avant de choisir « la première » question de chaque notion, pour varier d'un jour à l'autre
  const dejaPris = new Set();
  const rang = shuffle(neuves).map((it) => {
    const key = `${it.chapitre}|${it.notion || it.id}`;
    const premiere = !notionVue.has(key) && !dejaPris.has(key);
    if (premiere) dejaPris.add(key);
    const tri = (premiere ? 0 : 10) + ((it.prio || 1) - 1) * 3 + (vusChap[it.chapitre] ? 0 : 1);
    return { it, s: tri * 1000 + (ordre[it.chapitre] ?? 99) + Math.random() };
  });
  const nouvelles = rang.sort((a, b) => a.s - b.s).map((x) => x.it);
  const notionsNeuves = dejaPris.size > 0;
  const kNew = Math.min(nouvelles.length, Math.max(Math.round(n * partNouvelles(jx, notionsNeuves)), n - revoir.length));
  const kRev = Math.min(revoir.length, n - kNew);
  const A = revoir.slice(0, kRev), B = nouvelles.slice(0, kNew);
  // Répartir les nouvelles régulièrement parmi les révisions
  const out = [];
  let ia = 0, ib = 0;
  const total = A.length + B.length;
  for (let k = 0; k < total; k++) {
    const voulu = Math.round(((k + 1) * B.length) / total);
    if (ib < voulu && ib < B.length) out.push(B[ib++]); else if (ia < A.length) out.push(A[ia++]); else out.push(B[ib++]);
  }
  // Si la session n'est pas pleine : entraînement sur ce qui reste (les moins sûrs d'abord)
  if (completer && out.length < n) {
    const pris = new Set(out.map((it) => it.id));
    out.push(...prioritize(items.filter((it) => !pris.has(it.id)), prog, now).slice(0, n - out.length));
  }
  return out;
}

export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Série de jours consécutifs (aujourd'hui compris s'il est validé, sinon jusqu'à hier). */
export function streak(days) {
  let n = 0;
  const d = new Date();
  if (!days[today(d)]) d.setDate(d.getDate() - 1);
  while (days[today(d)]) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
