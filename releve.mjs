// Relevé ModHub : lit ton espace moddeur (lecture seule) et enregistre des chiffres chiffrés.
// Rien de personnel n'est affiché dans les journaux : ils sont visibles par tout le monde.
import { chromium } from 'playwright-core';
import { webcrypto as wc, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const env = k => (process.env[k] || '').trim();
const SITE = env('MODHUB_SITE') || 'https://modhub.giants-software.com';
const EMAIL = env('MODHUB_EMAIL'), PASS = process.env.MODHUB_PASSWORD || '', CODE = env('APP_CODE');
const TOPIC = env('NTFY_TOPIC'), FILE = env('DATA_FILE') || 'donnees/data.enc', NTFY = env('NTFY_URL') || 'https://ntfy.sh';
const PUBLIC = env('PUBLIC_SITE') || 'https://www.farming-simulator.com', ORG = env('MODHUB_ORG') || '246223', IMG = env('IMG_DIR') || 'nouvelles';
const PUSH = env('EVENEMENT') !== 'test';
const stop = m => { console.error('ERREUR : ' + m); process.exit(1); };

for (const [k, v] of Object.entries({ MODHUB_EMAIL: EMAIL, MODHUB_PASSWORD: PASS, APP_CODE: CODE })) if (!v) stop(`le secret ${k} est vide ou manquant.`);
if (CODE.length < 12) stop('APP_CODE doit faire au moins 12 caractères.');

// ---------- Chiffrement (AES-GCM, clé dérivée de APP_CODE) ----------
const b64 = b => Buffer.from(b).toString('base64'), un64 = s => new Uint8Array(Buffer.from(s, 'base64')), IT = 600000;
const key = async salt => wc.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: IT },
  await wc.subtle.importKey('raw', new TextEncoder().encode(CODE), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
let salt = wc.getRandomValues(new Uint8Array(16));
async function load() {
  if (!existsSync(FILE)) return null;
  let e; try { e = JSON.parse(readFileSync(FILE, 'utf8')); salt = un64(e.salt); un64(e.data); }
  catch { if (parfois()) await notify('Historique illisible', "Rien n'a été effacé. Il faut remettre une sauvegarde.", 'high'); stop("le fichier d'historique est abîmé. Rien n'a été écrasé. Lance une restauration : restaurer AAAA-MM-JJ"); }
  try { return JSON.parse(new TextDecoder().decode(await wc.subtle.decrypt({ name: 'AES-GCM', iv: un64(e.iv) }, await key(salt), un64(e.data)))); }
  catch { stop("APP_CODE ne correspond pas aux données déjà enregistrées. Remets l'ancien code. Rien n'a été effacé."); }
}
const parfois = () => { const n = paris(); return [9, 13, 18].includes(n.hour) && +n.at.slice(14, 16) < 15; };   // panne grave : pas plus de 3 messages par jour
let avant = { days: [], reads: 0 };                         // ce qu'il y avait avant : un enregistrement ne peut jamais en contenir moins
async function save(d) {
  if (avant.days.some(x => !d.days[x]) || d.reads.length < avant.reads) { if (parfois()) await notify('Enregistrement bloqué', "Des jours d'historique manquaient. Rien n'a été écrasé.", 'high'); stop("des jours d'historique manquent. Rien n'a été écrasé."); }
  const iv = wc.getRandomValues(new Uint8Array(12));
  const data = await wc.subtle.encrypt({ name: 'AES-GCM', iv }, await key(salt), new TextEncoder().encode(JSON.stringify(d)));
  writeFileSync(FILE, JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), it: IT, data: b64(data) }));
  avant = { days: Object.keys(d.days), reads: d.reads.length };
}

// ---------- Heure de Paris ----------
function paris(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`, hm = `${p.hour}:${p.minute}`;
  const o = Math.round((Date.parse(`${date}T${hm}:00Z`) - Math.floor(d / 6e4) * 6e4) / 36e5);
  return { date, hour: +p.hour, at: `${date}T${hm}:00${o < 0 ? '-' : '+'}${String(Math.abs(o)).padStart(2, '0')}:00` };
}

// ---------- Étapes de test ----------
const bare = s => s.replace(/\s*\(?\d+\s*d(ays?)?\)?/i, '').trim();
const phase = (s, old) => /console/i.test(s) || (/completed/i.test(s) && old === 'console') ? 'console' : '';
const step = m => /completed/i.test(m.state) && m.phase === 'console' ? 'Testing Completed (console)' : bare(m.state);
function fr(s) {
  const c = /console/i.test(s);
  if (/completed/i.test(s)) return c ? 'test console en jeu' : 'test en jeu PC';
  if (/testing/i.test(s)) return c ? 'test console' : 'test PC';
  if (/review/i.test(s)) return 'refusé';
  if (/pending\s*release/i.test(s)) return 'validé, en attente de sortie';
  if (/^pending$/i.test(s)) return 'en attente';
  return /^live$/i.test(s) ? 'en ligne' : s;
}
const Fr = s => { const t = fr(s); return t[0].toUpperCase() + t.slice(1); };
const N1 = n => Number(n).toFixed(1).replace('.', ',');
const AWN = { 'Console (Red)': 'Console (rouge)', Silver: 'Argent', Gold: 'Or' }, AWS = { 'In shipping': "En cours d'envoi", Shipped: 'Envoyée', Delivered: 'Livrée', Reached: 'Atteinte' };
const F = n => Math.round(n).toLocaleString('fr-FR').replace(/\s/g, ' ');
const num = s => Number(String(s).replace(/[^\d.-]/g, ''));

const PRIO = { default: 3, high: 4, max: 5 };
async function notify(title, body, prio = 'default', tag = 'warning', id = '') {
  if (!TOPIC || !PUSH) return;
  try {
    const r = await fetch(NTFY, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ topic: TOPIC, title, message: body, priority: PRIO[prio], tags: [tag], ...(env('APP_URL') ? { click: env('APP_URL') + (id ? (id[0] === '#' ? id : '#mod-' + id) : '') } : {}) }) });
    if (!r.ok) console.log('Notification non envoyée (' + r.status + ').');
  } catch { console.log('Notification non envoyée.'); }
}

// ---------- Lecture du site ----------
const rowsOf = async page => (await Promise.all(page.frames().map(f => f.evaluate(() => [...document.querySelectorAll('table')].map(t => [...t.rows].map(r => ({ c: [...r.cells].map(x => x.innerText.replace(/\s+/g, ' ').trim()), h: [...r.querySelectorAll('a[href]')].map(a => a.getAttribute('href')) })))).catch(() => [])))).flat();
// Coupe un tableau à sa ligne d'en-tête, même si un titre est écrit au-dessus
const cut = (t, re) => { const i = t.findIndex(r => r.c.length > 1 && r.c.some(x => x.length < 60 && re.test(x))); return i < 0 ? null : t.slice(i); };
const pick = (ts, re) => { for (const t of ts || []) { const c = cut(t, re); if (c) return c; } return null; };
// En cas d'échec : décrit la forme de la page, jamais son contenu (journaux publics)
const shape = async page => { try { const t = await rowsOf(page), x = (await Promise.all(page.frames().map(f => f.evaluate(() => document.body?.innerText || '').catch(() => '')))).join(' '), oui = re => re.test(x) ? 'oui' : 'non'; return ` [${new URL(page.url()).pathname}, cadres ${page.frames().length}, tableaux ${t.map(a => a.length + 'x' + Math.max(0, ...a.map(r => r.c.length))).join(' ') || 'aucun'}, last month ${oui(/last\s+month/i)}, current month ${oui(/current\s+month/i)}, euro ${oui(/€|EUR/)}, award ${oui(/award/i)}, subject ${oui(/subject/i)}, connexion ${await page.locator('input[type=password]').count() ? 'perdue' : 'ok'}]`; } catch { return ''; } };
async function tableWith(page, url, test) {
  for (let i = 0; i < 2; i++) {
    await page.goto(SITE + url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    for (let j = 0; j < 15; j++) { await page.waitForTimeout(2000); const t = await rowsOf(page); if (t.some(test)) return t; }
  }
  return null;
}
async function login(page) {
  await page.goto(SITE + '/main.php', { waitUntil: 'domcontentloaded', timeout: 60000 });
  const pw = page.locator('input[type=password]').first();
  await pw.waitFor({ timeout: 30000 });
  const mail = pw.locator('xpath=preceding::input[not(@type) or @type="text" or @type="email"][1]');
  await mail.fill(EMAIL); await pw.fill(PASS);
  await Promise.all([page.waitForLoadState('domcontentloaded').catch(() => {}), pw.press('Enter')]);
  for (let i = 0; i < 15; i++) {
    await page.waitForTimeout(1500);
    if (await page.locator('a[href*="logout"]').count()) return 'ok';
    if (/incorrect|invalid|wrong/i.test(await page.locator('body').innerText().catch(() => ''))) return 'refus';
  }
  return 'inconnu';
}
async function report(page, id) {
  await page.goto(`${SITE}/mod.php?modId=${id}`, { waitUntil: 'domcontentloaded', timeout: 60000 }); await page.waitForTimeout(3000);
  const t = await page.evaluate(() => { const s = [...document.querySelectorAll('strong')].find(x => /certification report/i.test(x.textContent)); return s?.parentElement?.nextElementSibling?.innerText || ''; });
  return t.split('\n').map(x => x.trim()).filter(Boolean).slice(0, 80).map(x => x.slice(0, 400));
}

// Mods mis en avant : GIANTS écrit toute la ligne en bleu (le mot « Pending », lui, est toujours bleu)
const blueRows = page => page.evaluate(() => {
  const out = [], tint = c => { let e = c; while (e.children.length && e.children[0].textContent.trim()) e = e.children[0]; const [r, g, b] = getComputedStyle(e).color.match(/[\d.]+/g).map(Number); return b > 110 && b > r * 1.5 && b > g * 1.3; };
  for (const t of document.querySelectorAll('table')) {
    const D = [...(t.rows[0]?.cells || [])].findIndex(c => /^downloads/i.test(c.innerText.trim())); if (D < 0) continue;
    const l = [...t.rows].map(r => ({ id: r.querySelector('a[href*="modId="]')?.getAttribute('href').match(/modId=(\d+)/)?.[1], r })).filter(x => x.id);
    const b = l.filter(x => tint(x.r.cells[0]) && tint(x.r.cells[D])); if (b.length <= l.length / 2) out.push(...b.map(x => x.id));
  }
  return out;
}).catch(() => null);

// ---------- Pages publiques des mods (sans connexion) : avis, fiche en français, images ----------
const PLAT = { 'PC/MAC': 'PC, Mac', XBS: 'Xbox Series', XB1: 'Xbox One', S2: 'Switch 2', NSW: 'Switch' };
async function pubPage(ctx) {
  const page = await ctx.newPage(), img = new Map();
  page.on('response', r => { if (r.request().resourceType() === 'image' && r.ok()) img.set(r.url(), r.body().catch(() => null)); });
  return { page, img };
}
async function shrink(ctx, buf, w, h) {   // réduit une image déjà affichée par la page
  const p = await ctx.newPage();
  try {
    const mime = buf[0] === 0x89 ? 'png' : buf[0] === 0x52 ? 'webp' : 'jpeg';
    await p.setContent(`<body style="margin:0;background:#2b2b2b"><img id="i" style="display:block;width:${w}px;${h ? `height:${h}px;object-fit:cover` : ''}" src="data:image/${mime};base64,${buf.toString('base64')}">`);
    await p.waitForFunction(() => document.getElementById('i').naturalWidth > 0, null, { timeout: 10000 });
    return await p.locator('#i').screenshot({ type: 'jpeg', quality: 74 });
  } finally { await p.close(); }
}
const settled = p => p.waitForFunction(() => [...document.images].every(i => i.complete), null, { timeout: 15000 }).catch(() => {});
async function publicList(pub, game) {    // note, tranche d'avis et vignette de chaque mod en ligne
  const all = {};
  for (let n = 0; n < 6; n++) {
    await pub.page.goto(`${PUBLIC}/mods.php?title=${game}&filter=org&org_id=${ORG}&page=${n}&lang=fr&country=fr`, { waitUntil: 'domcontentloaded', timeout: 45000 }); await settled(pub.page);
    const l = await pub.page.evaluate(() => {
      const o = {}, idOf = a => a.getAttribute('href').match(/mod_id=(\d+)/)?.[1];
      for (const a of document.querySelectorAll('a[href*="mod_id="]')) {
        const id = idOf(a); if (!id || o[id]?.avis) continue;
        for (let e = a.parentElement; e && e !== document.body; e = e.parentElement) {
          if (new Set([...e.querySelectorAll('a[href*="mod_id="]')].map(idOf)).size > 1) break;
          const m = e.innerText.replace(/\u00a0/g, ' ').match(/\d(?:[.,]\d)?\s*\(([^)]{1,12})\)/);
          if (m) { o[id] = { avis: m[1].trim(), src: [...e.querySelectorAll('img')].find(i => i.naturalWidth > 60)?.currentSrc || '' }; break; }
        }
      }
      return o;
    });
    const neuf = Object.keys(l).filter(i => !all[i]); if (!neuf.length) break; for (const i of neuf) all[i] = l[i]; if (neuf.length < 12) break;
  }
  return all;
}
async function publicMod(ctx, pub, m, icon, old) {
  await pub.page.goto(`${PUBLIC}/mod.php?mod_id=${m.id}&title=${m.game === 'FS22' ? 'fs2022' : 'fs2025'}&lang=fr&country=fr`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await pub.page.locator('.table-game-info').first().waitFor({ timeout: 20000 }); await settled(pub.page);
  const p = await pub.page.evaluate(() => {
    const c = [...document.querySelectorAll('.table-game-info .table-row')].map(r => r.lastElementChild), t = c.map(x => x.innerText.trim()), one = re => t.find(x => re.test(x)) || '', link = f => c.find(x => x.querySelector(`a[href*="${f}"]`))?.innerText.trim() || '';
    return { version: one(/^\d+(\.\d+){3}$/), rel: one(/^\d\d\.\d\d\.\d{4}$/), size: one(/^[\d.,]+\s*[KMG]B$/i), file: one(/\.zip$/i), platform: one(/^PC/), author: link('org_id='), category: c.find(x => x.querySelector('a[href*="filter="]:not([href*="org_id="])'))?.innerText.trim() || '',
      desc: document.querySelector('.box-mods-item-info .top-line')?.innerText.trim() || '', src: [...document.querySelectorAll('.gallery-cell img')].map(i => i.currentSrc || i.src) };
  });
  if (!p.version || !p.rel) throw new Error('fiche');
  const day = p.rel.split('.').reverse().join('-'), f = { ...old, version: p.version, released: day, updated: day, size: p.size.replace('.', ',').replace(/B$/i, 'o'), file: p.file, author: p.author.replace(/,(?=\S)/g, ', '), category: p.category.split(' - ').pop(), platform: p.platform.split(/,\s*/).map(x => PLAT[x] || x).join(', '), desc: p.desc.slice(0, 8000), lu: Date.now() };
  const dir = `${IMG}/${m.id}`, tag = day.replace(/-/g, '') + p.version.replace(/\./g, ''), put = (n, b) => { mkdirSync(dir, { recursive: true }); writeFileSync(`${dir}/${n}.jpg`, b); return `${m.id}/${n}.jpg?${tag}`; };
  if (old?.version !== p.version || !old?.shots?.length || !old?.icon) {
    const shots = [];
    for (const [n, u] of p.src.slice(0, 8).entries()) { const b = await pub.img.get(u); if (b?.length) try { shots.push(put(n, await shrink(ctx, b, 960))); } catch {} }
    if (shots.length) f.shots = shots;
    if (icon?.length) try { f.icon = put('i', await shrink(ctx, icon, 340, 340)); } catch {}
  }
  return f;
}

const isMods = t => t.some(r => /^Total\s+\d+\s+Mods/i.test(r.c[0] || ''));
function parseMods(tables, old) {
  const t = tables.find(isMods), tot = t.find(r => /^Total\s+\d+\s+Mods/i.test(r.c[0])), head = t[0].c, col = n => head.findIndex(h => h.toLowerCase().startsWith(n));
  const [S, G, D, R, U] = ['state', 'game', 'downloads', 'rat', 'update'].map(col);
  if ([S, G, D, R, U].includes(-1)) throw new Error('colonnes');
  const mods = t.filter(r => r.h.some(h => /modId=\d+/.test(h))).map(r => {
    const id = r.h.join(' ').match(/modId=(\d+)/)[1], state = r.c[S].replace(/\s+/g, ' ');
    return { id, name: r.c[0].replace(/\s*\((Is|Has) Update\)/i, '').trim(), isUpdate: /\(Is Update\)/i.test(r.c[0]), state, phase: phase(state, old[id]?.phase), game: r.c[G], downloads: num(r.c[D]), rating: num(r.c[R]), upd: r.c[U].slice(0, 10) };
  });
  const total = num(tot.c[D]), n = num(tot.c[0].match(/\d+/)[0]);
  if (mods.length !== n || mods.reduce((a, m) => a + m.downloads, 0) !== total) throw new Error('total');
  return { mods, total };
}
const eur = s => Number((s.match(/(-?\d[\d.,]*)\s*(?:€|EUR)/)?.[1] || s.match(/(?:€|EUR)\s*(-?\d[\d.,]*)/)?.[1] || '0').replace(',', ''));
function parseMoney(tables, now, old) {
  const live = pick(tables, /last\s*month/i), pay = tables.map(t => cut(t, /^month$/i)).find(t => t && t[0].c.some(x => /amount/i.test(x)));
  if (!live) return null;
  const L = live[0].c.findIndex(h => /last\s*month/i.test(h)), W = live[0].c.length, per = {};
  for (const r of live) { const id = r.h.join(' ').match(/modId=(\d+)/)?.[1], q = r.c.length === W ? L : r.c.length - 3; if (id && r.c.length > 3) per[id] = { last: eur(r.c[q]), cur: eur(r.c[q + 1]), total: eur(r.c[q + 2]) }; }
  const T = live.find(r => /^total\b/i.test(r.c[0] || '') && r.c.length > 2); if (!T || !Object.keys(per).length) return null;
  const k = T.c.length - 3, out = { at: now.at, month: now.date.slice(0, 7), last: eur(T.c[k]), cur: eur(T.c[k + 1]), total: eur(T.c[k + 2]), per };
  if (Math.abs(Object.values(per).reduce((a, x) => a + x.total, 0) - out.total) > 0.02 + 0.01 * Object.keys(per).length) return null;   // chaque mod est arrondi au centime
  const mo = Object.fromEntries((old?.months || []).map(x => [x.m, x.v]));
  if (pay) { const A = pay[0].c.findIndex(h => /amount/i.test(h)), Q = pay[0].c.findIndex(h => /^month$/i.test(h)); for (const r of pay) { const m = (r.c[Q] || '').match(/^(\d{1,2})\/(\d{4})$/); if (m) mo[`${m[2]}-${m[1].padStart(2, '0')}`] = eur(r.c[A]); } }
  out.months = Object.entries(mo).map(([m, v]) => ({ m, v })).sort((a, b) => a.m < b.m ? 1 : -1);
  return out;
}

// ---------- Dépôt privé des notes : réglages, calendrier et sauvegardes ----------
const SYNC = env('SYNC_TOKEN'), SREPO = env('SYNC_REPO') || `${env('GITHUB_REPOSITORY_OWNER')}/mes-mods-notes`, API = env('SYNC_API') || 'https://api.github.com';
const gh = (p, o = {}) => fetch(`${API}/repos/${SREPO}${p}`, { ...o, headers: { Authorization: 'Bearer ' + SYNC, Accept: o.brut ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'User-Agent': 'releve', ...(o.body ? { 'Content-Type': 'application/json' } : {}) } }).catch(() => ({ status: 0, ok: false }));
async function depose(nom, octets) {                       // crée ou remplace un fichier, avec nouvel essai si quelqu'un écrit en même temps
  for (let i = 0; i < 4; i++) {
    const a = await gh('/contents/' + nom), sha = a.ok ? (await a.json()).sha : undefined;
    const q = await gh('/contents/' + nom, { method: 'PUT', body: JSON.stringify({ message: 'Sauvegarde', content: Buffer.from(octets).toString('base64'), ...(sha ? { sha } : {}) }) });
    if (q.ok) return true; if (![409, 422].includes(q.status)) return false;
    await new Promise(z => setTimeout(z, 600 + i * 700));
  }
  return false;
}
const lire = async nom => { const q = await gh('/contents/' + nom, { brut: 1 }); return q.ok ? Buffer.from(await q.arrayBuffer()) : null; };
const liste = async () => { const q = await gh('/contents/sauvegardes'); return q.ok ? (await q.json()).filter(f => /^\d{4}-\d{2}-\d{2}(-notes)?\.enc$/.test(f.name)) : q.status === 404 ? [] : null; };
const ordre = (() => { try { return JSON.parse(readFileSync(env('GITHUB_EVENT_PATH'), 'utf8')).inputs?.auto || ''; } catch { return ''; } })();
const rest = /^\s*restaurer\b/i.test(ordre);
if (rest) {                                                // « restaurer 2027-01-15 » dans la case de Run workflow
  const f = ordre.match(/(\d{4})-(\d{2})-(\d{2})/), g = ordre.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/), j = f ? f[0] : g ? `${g[3]}-${g[2].padStart(2, '0')}-${g[1].padStart(2, '0')}` : '';
  const annule = /annuler/i.test(ordre), q = annule && SYNC && await gh('/contents/sauvegardes'), der = q && q.ok ? (await q.json()).map(x => x.name).filter(x => /^avant-restauration-/.test(x)).sort().at(-1) : '';
  if (!SYNC || (!j && !der)) stop(annule ? 'aucune restauration à annuler.' : 'écris par exemple : restaurer 2027-01-15');
  const copie = await lire(`sauvegardes/${annule ? der : j + '.enc'}`);
  if (!copie) stop(`aucune sauvegarde du ${j}. Dates disponibles : ${((await liste()) || []).filter(x => !/notes/.test(x.name)).map(x => x.name.slice(0, 10)).sort().join(', ') || 'aucune'}`);
  if (existsSync(FILE) && !await depose(`sauvegardes/avant-restauration-${Date.now()}.enc`, readFileSync(FILE))) stop("l'état actuel n'a pas pu être mis de côté. Rien n'a été changé.");
  mkdirSync(FILE.replace(/[^/]*$/, '') || '.', { recursive: true }); writeFileSync(FILE, copie);
  if (/notes/i.test(ordre)) { const n = await lire(`sauvegardes/${j}-notes.enc`); if (!n || !await depose('notes.enc', n)) stop('les notes de cette date ne peuvent pas être remises.'); }
  console.log(annule ? 'Restauration annulée.' : `Sauvegarde du ${j} remise en place.`);
} else if (SYNC && !existsSync(FILE) && (await liste())?.length) stop("l'historique a disparu alors que des sauvegardes existent. Rien n'a été créé. Lance une restauration : restaurer AAAA-MM-JJ");

// ---------- Abonnés : Discord et YouTube par leur accès officiel, KingMods par le profil public. Une fois par heure. ----------
const ABO = { dis: ['Discord', 'membres'], km: ['KingMods', 'abonnés'], yt: ['YouTube', 'abonnés'] };
const nb = async (u) => { const q = await fetch(u, { signal: AbortSignal.timeout(20000) }); if (!q.ok) throw new Error('code ' + q.status); return q.json(); };
async function abonnes(ctx, now, alerts) {
  const a = db.extras.abo ??= { n: {}, j: {}, top: {} }, lus = [], pas = v => v < 1000 ? 100 : v < 1e4 ? 500 : v < 1e5 ? 5000 : 5e4;
  const SRC = {
    dis: async () => (await nb(`${env('DISCORD_API') || 'https://discord.com/api/v10'}/invites/F6nHU3AnK2?with_counts=true`)).approximate_member_count,
    km: async () => { const p = await ctx.newPage(); try { await p.goto(`${env('KINGMODS') || 'https://www.kingmods.net'}/fr/profil/kaymara`, { waitUntil: 'domcontentloaded', timeout: 45000 }); return num(await p.getByText(/^\s*\d[\d\s]*\s+abonnés?\s*$/).first().innerText({ timeout: 15000 })); } finally { await p.close(); } },
    ...(reg.yk ? { yt: async () => num((await nb(`${env('YT_API') || 'https://www.googleapis.com/youtube/v3'}/channels?part=statistics&forHandle=Kaymara&key=${encodeURIComponent(reg.yk)}`)).items?.[0]?.statistics?.subscriberCount ?? '') } : {}),
  };
  if (!reg.yk) delete a.n.yt;
  for (const [k, f] of Object.entries(SRC)) try {
    const v = await f(); if (!Number.isInteger(v) || v <= 0) throw new Error('vide');
    const old = a.n[k]?.v; if (old > 50 && v < old / 2) throw new Error('chiffre anormal');
    a.n[k] = { v, at: now.at }; (a.j[now.date] ??= {})[k] = v; lus.push(ABO[k][0]);
    const s = pas(v), p = Math.floor(v / s) * s; if (a.top[k] && p > a.top[k]) alerts.push([`${F(p)} ${ABO[k][1]} sur ${ABO[k][0]}`, `Tu en as maintenant ${F(v)}.`, 'default', 'tada', '#abonnes', 'ab']); a.top[k] = Math.max(a.top[k] || 0, p);
  } catch (e) { console.log(`Abonnés ${ABO[k][0]} : pas lus cette fois (${/^(code \d+|vide|chiffre anormal)$/.test(e.message) ? e.message : e.name}).`); }
  console.log('Abonnés lus : ' + (lus.join(', ') || 'aucun') + '.');
}
// ---------- Programme ----------
const db = await load() || { state: null, days: {}, reads: [], events: [], reports: {}, extras: {} };
db.steps ??= {}; db.feat ??= {}; db.attente ??= []; db.rappels ??= {}; db.extras.delais ??= [];
avant = { days: Object.keys(db.days), reads: db.reads.length };
if (env('DEPART')) {                       // anciens relevés : complète les jours absents, n'écrase rien
  let s; try { const b = Buffer.from(env('DEPART'), 'base64'); s = JSON.parse((b[0] === 0x1f ? gunzipSync(b) : b).toString('utf8')); } catch { stop('le secret DEPART est incomplet. Recopie tout le fichier DEPART.txt.'); }
  for (const [d, v] of Object.entries(s.days || {})) if (!db.days[d]) db.days[d] = v;
  if (!db.state) { db.state = s.state; db.reads = s.reads || []; db.reports = s.reports || {}; db.extras = s.extras || {}; db.events = s.events || []; db.steps = s.steps || {}; db.feat = s.feat || {}; }
}
// Notes partagées entre appareils : la clé du dépôt de notes voyage chiffrée avec les chiffres
if (SYNC) {
  const k = await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('modhub-notes'), iterations: IT }, await wc.subtle.importKey('raw', new TextEncoder().encode(CODE), 'PBKDF2', false, ['deriveBits']), 256);
  db.sync = { t: SYNC, r: SREPO, k: b64(k), ...(env('SYNC_API') ? { api: API } : {}) };
  const q = (await gh('')).status;
  console.log(q === 200 ? 'Notes partagées : prêtes.' : q ? `::warning title=Notes non partagées::La clé SYNC_TOKEN n'ouvre pas le dépôt mes-mods-notes (code ${q}).` : 'Notes partagées : GitHub ne répond pas.');
  const n = q === 200 && await lire('notes.enc');
  if (n) try {
    const e = JSON.parse(n.toString('utf8')), K = await wc.subtle.importKey('raw', k, 'AES-GCM', false, ['decrypt']);
    const kv = JSON.parse(new TextDecoder().decode(await wc.subtle.decrypt({ name: 'AES-GCM', iv: un64(e.iv) }, K, un64(e.data)))).kv || {};
    db.reg = kv.reg?.v || {}; db.cal = Object.entries(kv).filter(([c, x]) => c.startsWith('ev:') && x.v).map(([c, x]) => ({ id: c.slice(3), ...x.v }));
    console.log('Réglages et calendrier : lus.');
  } catch { console.log('Réglages et calendrier : illisibles cette fois, les derniers connus sont gardés.'); }
} else delete db.sync;
// Réglages choisis sur le site (ou valeurs habituelles)
const ent = (v, d, a, b) => Number.isFinite(+v) && +v >= a && +v <= b ? +v : d, reg = { n: {}, mute: [], ...(db.reg || {}) };
const PM = ent(reg.pm, 5e4, 1e3, 1e7), PT = ent(reg.pt, 5e5, 1e4, 1e8), PE = ent(reg.pe, 50, 1, 1e5), BH = ent(reg.bh, 20, 0, 23), Q1 = ent(reg.q1, 22, 0, 23), Q2 = ent(reg.q2, 8, 0, 23);
const calme = () => { const h = paris().hour; return !!+reg.q && Q1 !== Q2 && (Q1 < Q2 ? h >= Q1 && h < Q2 : h >= Q1 || h < Q2); };
// Alerte : [titre, texte, priorité, icône, mod, type]. Rend celles à envoyer, garde les autres pour le matin.
function trie(l) {
  l = l.filter(a => reg.n[a[5]] !== 0 && !(reg.mute || []).includes(a[4]));
  if (!PUSH) return [];
  if (calme()) { db.attente = [...db.attente, ...l].slice(-40); return []; }
  const o = [...db.attente, ...l]; db.attente = []; return o;
}
// Rappels du calendrier : toujours à l'heure choisie, même pendant les heures calmes
const instant = (j, h) => { const u = Date.parse(`${j}T${h}:00Z`), p = paris(new Date(u)); return u - (Date.parse(p.at.slice(0, 19) + 'Z') - u); };
if (reg.n.cal !== 0) for (const e of db.cal || []) {
  if (!e.r || !/^\d{4}-\d{2}-\d{2}$/.test(e.j)) continue;
  const veille = new Date(Date.parse(e.j + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10), h = /^\d{2}:\d{2}$/.test(e.h) ? e.h : '';
  const t = e.r === 'j' ? instant(veille, '18:00') : !h ? instant(e.j, '08:00') : instant(e.j, h) - (e.r === '60' ? 36e5 : 0), c = [e.id, e.j, h, e.r].join('|');
  if (!(t <= Date.now() && Date.now() - t < 12 * 36e5) || db.rappels[c]) continue;
  db.rappels[c] = Date.now();
  const q = new Date(e.j + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }) + (h ? ' à ' + h.replace(':', ' h ').replace(/ 00$/, '').replace(/^0/, '') : '');
  await notify(`${e.r === 'j' ? 'Demain' : e.r === '60' ? 'Bientôt' : "Aujourd'hui"} : ${String(e.t).slice(0, 80)}`, q + (e.d ? '\n' + String(e.d).slice(0, 300) : ''), 'high', { v: 'movie_camera', m: 'tractor' }[e.c] || 'calendar', '#calendrier');
}
for (const [c, t] of Object.entries(db.rappels)) if (Date.now() - t > 60 * 864e5) delete db.rappels[c];
const id = createHash('sha256').update([EMAIL, PASS, CODE].join('\n')).digest('hex'), manual = env('EVENEMENT') === 'workflow_dispatch';
// Relevé rapide toutes les 15 min (téléchargements, étapes, notes, mises en avant) ; messages et pages publiques une fois par heure
const complet = manual || !(db.complet > Date.now() - 52 * 6e4);
if (db.refus === id && !manual) { console.log('Identifiants déjà refusés par le ModHub : aucun nouvel essai, pour protéger ton compte.'); await save(db); process.exit(0); }

const fail = async (msg) => {
  const already = db.state?.problem === msg;
  db.state = { ...(db.state || { mods: [], total: 0, at: paris().at }), problem: msg };
  const o = trie(already ? [] : [['Relevé ModHub impossible', msg, 'high', 'warning', '', 'pa']]);
  await save(db); for (const a of o) await notify(...a);
  console.log('::error title=Relevé impossible::' + msg); process.exit(0);
};
const browser = await chromium.launch(env('CHROME') ? { executablePath: env('CHROME') } : { channel: 'chrome' });
let problem = '', alerts = [];
try {
  const page = await (await browser.newContext({ locale: 'en-US', viewport: { width: 1280, height: 900 } })).newPage();
  const l = await login(page);
  if (l === 'refus') { db.refus = id; problem = 'Le ModHub a refusé ton mail ou ton mot de passe. Corrige les secrets sur GitHub, puis relance le relevé à la main.'; }
  else if (l !== 'ok') problem = "La connexion au ModHub n'a pas abouti. Nouvel essai au prochain relevé.";
  else {
    delete db.refus;
    const tables = await tableWith(page, '/main.php?page=mods', isMods), now = paris(), blue = tables && await blueRows(page);
    if (!tables) problem = "La liste des mods ne s'est pas affichée. Nouvel essai au prochain relevé.";
    else {
      const old = Object.fromEntries((db.state?.mods || []).map(m => [m.id, m])), first = !db.state?.mods?.length, prev = db.state?.total || 0;
      const { mods, total } = parseMods(tables, old), live = mods.filter(m => /^live$/i.test(m.state)), d = Object.fromEntries(live.map(m => [m.id, m.downloads]));
      const ev = (o) => db.events.unshift({ at: now.at, ...o });
      const steps = db.steps, gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), jours = n => n + (n > 1 ? ' jours' : ' jour');
      const addStep = (i, s, n) => { const l = steps[i] ??= [], p = l.at(-1), k = p ? gap(p.d, now.date) : 0; l.push({ t: Fr(s), d: now.date, n: n || (/^live$/i.test(s) && l.length ? jours(gap(l[0].d, now.date)) + ' au total' : k > 0 ? 'après ' + jours(k) : '') }); steps[i] = l.slice(-20); };
      // Délais : attente avant le test, durée du test jusqu'à la réponse, et temps total
      const duree = (m, a, b) => { const l = steps[m.id] || [], x = (k, d) => { const n = gap(d, now.date); if (n >= 0 && n < 200) db.extras.delais = [...db.extras.delais, { u: !!m.isUpdate, [k]: n, d: now.date }].slice(-90); }, T = s => /testing/i.test(s), fin = /review|pending\s*release|^live$/i.test(b); if (!l.length) return;
        if (/^pending$/i.test(a) && T(b)) x('w', l.at(-1).d);
        if (T(a) && fin) { let i = l.length - 1; while (i > 0 && /^Test/.test(l[i - 1].t)) i--; if (/^Test/.test(l[i].t)) x('t', l[i].d); }
        if (/pending\s*release/i.test(b) || (/^live$/i.test(b) && T(a))) x('all', l[0].d); };
      const twin = o => live.find(m => m.name === o.name && m.game === o.game);
      for (const m of mods) { const o = first ? m : old[m.id]; if (!/^live$/i.test(m.state) && o && !steps[m.id]) steps[m.id] = [{ t: Fr(step(o)), d: /^\d{4}-/.test(o.upd) ? o.upd : now.date }]; }
      const oldAvis = db.extras.avis || {};
      if (!first) {
        for (const m of mods) {
          const o = old[m.id], a = o ? step(o) : '', b = step(m);
          if (a !== b || (/review/i.test(b) && o.upd !== m.upd)) {
            ev({ id: m.id, name: m.name, from: a, to: b, note: '', ...(/^live$/i.test(b) ? { neuf: 1 } : {}) });
            let n = 0; if (!/^live$/i.test(b)) { const items = await report(page, m.id); const w = db.reports[m.id]; if (items.length) { db.reports[m.id] = { at: now.at, ref: /review/i.test(b) ? now.at : w?.ref || w?.at || now.at, items }; n = items.length; } else delete db.reports[m.id]; }
            duree(m, a, b);
            addStep(m.id, b, /review/i.test(b) && n ? n + (n > 1 ? ' points à corriger' : ' point à corriger') : '');
            alerts.push(/review/i.test(b) ? [`Refusé : ${m.name}`, n ? n + (n > 1 ? ' points' : ' point') + " à corriger. Ils sont à cocher sur ton site." : 'Ouvre la fiche du mod sur le ModHub.', 'high', 'x', m.id, 'no']
              : /pending\s*release/i.test(b) ? [`Validé : ${m.name}`, 'En attente de sortie.', 'high', 'white_check_mark', m.id, 'ok']
              : /^live$/i.test(b) ? [`En ligne : ${m.name}`, 'Ton mod est sorti sur le ModHub.', 'high', 'white_check_mark', m.id, 'ok']
              : [m.name, o ? `Nouvelle étape : ${fr(b)}` : `Nouveau dans ta liste : ${fr(b)}`, 'high', 'warning', m.id, 'st']);
          }
          if (o && /^live$/i.test(m.state) && /^live$/i.test(o.state)) {
            const say = (t, type, prio = 'default', tag = 'warning') => { ev({ id: m.id, name: m.name, text: t }); alerts.push([m.name, t, prio, tag, m.id, type]); };
            const k = Math.floor(m.downloads / PM); if (k > Math.floor(o.downloads / PM)) say(`${F(k * PM)} téléchargements atteints`, 'pm', 'default', 'tada');
            if (o.rating !== m.rating && m.rating > 0) { const was = o.rating >= 4, is = m.rating >= 4; say((o.rating > 0 ? `Note ${N1(o.rating)} → ${N1(m.rating)}` : `Première note : ${N1(m.rating)}`) + (was === is ? '' : is ? ', bonus de +50 % gagné' : ', bonus de +50 % perdu'), was === is || reg.n.bo === 0 ? 'rt' : 'bo', was === is ? 'default' : 'high'); }
          }
        }
        for (const o of Object.values(old)) if (!/^live$/i.test(o.state) && !mods.some(m => m.id === o.id)) {
          const t = twin(o), s = step(o);
          if (t && o.isUpdate && /pending\s*release/i.test(s)) {           // la mise à jour validée a remplacé la version en ligne
            ev({ id: t.id, name: o.name, from: s, to: 'Live', note: '', maj: 1 }); alerts.push([`Mise à jour en ligne : ${o.name}`, 'La nouvelle version est sortie sur le ModHub.', 'high', 'white_check_mark', t.id, 'ok']);
            addStep(o.id, 'Live'); steps[o.id].at(-1).t = 'Mise à jour en ligne'; steps[t.id] = [...(steps[t.id] || []), ...steps[o.id]].slice(-20); if (db.extras.fiches?.[t.id]) db.extras.fiches[t.id].lu = 0;
          } else { ev({ id: o.id, name: o.name, from: s, to: 'Retiré de la liste', note: '' }); alerts.push([o.name, `N'est plus dans ta liste de tests (était : ${fr(s)})`, 'default', 'warning', o.id, 'st']); }
          delete db.reports[o.id]; delete steps[o.id]; if (db.extras.fiches) delete db.extras.fiches[o.id];
        }
        const k = Math.floor(total / PT); if (k > Math.floor(prev / PT)) { const t = `${F(k * PT)} téléchargements au total`; ev({ id: 'total', name: 'Tous mes mods', text: t }); alerts.push(['Palier atteint', t, 'high', 'tada', '', 'pm']); }
      }
      for (const i of blue || []) if (!db.feat[i]) {
        const m = live.find(x => x.id === i); if (!m) continue;
        if (!db.featLu) db.feat[i] = 'avant';                                // déjà en avant au premier relevé : date inconnue
        else { db.feat[i] = now.at; ev({ id: i, name: m.name, text: 'Mis en avant par Farming Simulator' }); alerts.unshift([`Mis en avant : ${m.name}`, 'Farming Simulator met ton mod en avant !', 'max', 'star', i, 'ft']); }
      }
      if (blue) { db.featLu = 1; console.log('Mods mis en avant repérés : ' + blue.length); }
      for (const m of mods) if (db.feat[m.id]) m.feat = db.feat[m.id];
      db.state = { at: now.at, total, mods, problem: '' };
      db.days[now.date] = { date: now.date, at: now.at, total, d };
      // Historique détaillé sans limite : on ne garde que ce qui a changé depuis le relevé précédent
      const last = {}; for (const r of db.reads) Object.assign(last, r.d);
      const c = {}; for (const k of new Set([...Object.keys(last), ...Object.keys(d)])) if ((last[k] ?? null) !== (d[k] ?? null)) c[k] = d[k] ?? null;
      if (Object.keys(c).length) db.reads.push({ at: now.at, total, d: c });
      db.events = db.events.slice(0, 300);

      // Gains : à chaque relevé
      const mt = await tableWith(page, '/rewards.php?page=rewards', t => !!cut(t, /last\s*month/i) && t.some(r => /modId=/.test(r.h.join(' ')))), mo = mt && parseMoney(mt, now, db.extras.money);
      if (mo) { const w = db.extras.money; mo.moved = w && w.cur === mo.cur && w.total === mo.total ? w.moved || w.at : now.at; console.log('Gains : lus, ' + (mo.moved === now.at ? 'montant nouveau.' : 'montant inchangé chez GIANTS.'));
        const g = Math.floor(mo.cur / PE); if (w && w.month === mo.month && g > Math.floor(w.cur / PE)) { const t = `${F(g * PE)} € gagnés ce mois-ci`; ev({ id: 'gains', name: 'Mes gains', text: t }); alerts.push(['Palier de gains', t, 'default', 'moneybag', '#stats', 'pe']); }
        db.extras.money = mo; }
      else console.log('::warning title=Gains non lus::' + (mt ? 'Le tableau des gains ne correspond pas à son total.' : "Le tableau des gains est introuvable.") + await shape(page));
      // Une fois par jour à l'heure du bilan (et au premier lancement) : récompenses, bilan
      const soir = now.hour >= BH && db.bilan !== now.date;
      if (soir || manual || !db.extras.awards) {
        const at = await tableWith(page, '/awards.php?page=awards', t => !!cut(t, /^award/i)), aw = pick(at, /^award/i);
        if (!aw) console.log('::warning title=Récompenses non lues::Tableau introuvable.' + await shape(page));
        if (aw) {
          const list = aw.slice(1).map(r => ({ name: r.c[0], status: r.c[1], date: /^\d{4}-/.test(r.c[2]) ? r.c[2] : '' }));
          for (const x of db.extras.awards?.list || []) { const y = list.find(z => z.name === x.name); if (y && y.status !== x.status) { const n = 'Récompense ' + (AWN[y.name] || y.name), t = AWS[y.status] || y.status; ev({ id: 'award', name: n, text: t }); alerts.push([n, t, 'high', 'trophy', '', 'aw']); } }
          db.extras.awards = { at: now.at, list };
        }
      }
      // Messages : une fois par heure
      if (complet) {
      const it = await tableWith(page, '/messenger.php?page=messenger', t => !!cut(t, /^subject/i)), ib = pick(it, /^subject/i);
      if (!ib) console.log('::warning title=Messages non lus::Tableau introuvable.' + await shape(page));
      if (ib) {
        const list = ib.slice(1).filter(r => /ticketId=\d+/.test(r.h.join(' '))).filter((r, i, t) => !(i && r.c[1] === '-' && r.c[3] === t[i - 1].c[3])).slice(0, 10).map(r => ({ id: r.h.join(' ').match(/ticketId=(\d+)/)[1], subject: r.c[0], mod: r.c[1] === '-' ? '' : r.c[1], replies: num(r.c[2]) || 0, date: r.c[3].slice(0, 16) }));
        const was = db.extras.inbox?.list; if (was) { const mx = Math.max(0, ...was.map(x => +x.id)); for (const x of list) { const y = was.find(z => z.id === x.id); if (y ? x.replies > y.replies : +x.id > mx) { ev({ id: 'msg', name: 'Message GIANTS', text: x.subject }); alerts.push(['Message GIANTS', x.subject, 'high', 'envelope', '', 'msg']); } } }
        db.extras.inbox = { at: now.at, list };
      }
      }
      if (soir) {
        db.bilan = now.date;
        const p = Object.values(db.days).filter(x => !x.est && x.date < now.date).sort((a, b) => a.date < b.date ? 1 : -1)[0];
        const best = p ? live.map(m => [m.name, m.downloads - (p.d[m.id] ?? m.downloads)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 3) : [];
        alerts.push(['Bilan du jour', `${F(total)} téléchargements` + (p ? `, +${F(total - p.total)} depuis le ${p.date.slice(8)}/${p.date.slice(5, 7)}` : '. Le premier écart arrive demain.') + (best.length ? '\n' + best.map(x => `${x[0]} : +${F(x[1])}`).join('\n') : ''), 'default', 'tractor', '', 'bil']);
      }
    }
  }
  if (!problem) {
    await save(db);                                   // les chiffres sont en sécurité avant de lire les pages publiques
    const now = paris(), live = db.state.mods.filter(m => /^live$/i.test(m.state)), F0 = db.extras.fiches ??= {}, av = db.extras.avis ??= {}, t0 = Date.now(), WEEK = 7 * 864e5;
    if (complet) try {
      db.complet = Date.now();
      const ctx = await browser.newContext({ locale: 'fr-FR', viewport: { width: 1280, height: 900 } }), pub = await pubPage(ctx), list = {};
      await abonnes(ctx, now, alerts);
      for (const g of new Set(live.map(m => m.game === 'FS22' ? 'fs2022' : 'fs2025'))) Object.assign(list, await publicList(pub, g));
      for (const m of live) { const x = list[m.id]?.avis; if (!x) continue; if (av[m.id] && av[m.id] !== x) { const t = `Passe de ${av[m.id]} à ${x} avis`; db.events.unshift({ at: now.at, id: m.id, name: m.name, text: t }); alerts.push([m.name, t, 'default', 'warning', m.id, 'rt']); } av[m.id] = x; }
      const icons = {}; for (const m of live) if (list[m.id]?.src) icons[m.id] = await pub.img.get(list[m.id].src);
      const due = live.filter(m => !(F0[m.id]?.lu > Date.now() - WEEK) || (!F0[m.id].shots && F0[m.id].lu < Date.now() - 864e5)).sort((a, b) => (F0[a.id]?.lu || 0) - (F0[b.id]?.lu || 0)).slice(0, 40); let ok = 0;
      for (const m of due) {
        if (Date.now() - t0 > 12 * 6e4) break;
        try { const was = F0[m.id]?.version; F0[m.id] = await publicMod(ctx, pub, m, icons[m.id], F0[m.id]); ok++; if (was && was !== F0[m.id].version) db.events.unshift({ at: now.at, id: m.id, name: m.name, text: `Version ${F0[m.id].version} en ligne` }); } catch { if (F0[m.id]) F0[m.id].lu = Date.now() - WEEK + 36e5 * 6; }
        await pub.page.waitForTimeout(800);
      }
      console.log(`Pages publiques : ${Object.keys(list).length} mods lus, ${ok}/${due.length} fiches mises à jour, ${live.filter(m => F0[m.id]?.shots).length} avec captures.`);
      db.events = db.events.slice(0, 300);
    } catch (e) { console.log('Pages publiques non lues cette fois (' + e.name + '). Les chiffres, eux, sont enregistrés.'); }
    for (const m of db.state.mods) { const l = db.steps[m.id], t = /^live$/i.test(m.state) ? null : live.find(x => x.name === m.name && x.game === m.game); if (l?.length) (F0[m.id] ??= {}).steps = l; if (t && F0[t.id]?.icon) (F0[m.id] ??= {}).icon = F0[t.id].icon; }
  }
} catch (e) {
  problem = e.message === 'total' || e.message === 'colonnes' ? "Le tableau du ModHub a changé ou ne correspond pas au total. Aucun chiffre enregistré." : "Le ModHub n'a pas répondu correctement. Nouvel essai au prochain relevé.";
  console.log('Type de panne : ' + e.name);
} finally { await browser.close(); }
if (problem) await fail(problem);
if (rest) { alerts = []; db.attente = []; db.sauve = { d: paris().date, at: db.sauve?.at || paris().at }; }                                     // après une restauration, pas d'avalanche d'anciennes nouvelles
const jour = paris();
if (SYNC && db.sauve?.d !== jour.date) {                   // une copie par jour, au premier relevé
  await save(db);
  let bon = await depose(`sauvegardes/${jour.date}.enc`, readFileSync(FILE)); const n = bon && await lire('notes.enc');
  if (n) bon = await depose(`sauvegardes/${jour.date}-notes.enc`, n);
  if (bon) {
    db.sauve = { d: jour.date, at: jour.at }; const l = (await liste()) || [], garde = {}, lim = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    for (const f of l) { const m = f.name.slice(0, 7), d = f.name.slice(0, 10); if (!garde[m] || d < garde[m]) garde[m] = d; }
    for (const f of l) { const d = f.name.slice(0, 10); if (d < lim && garde[d.slice(0, 7)] !== d) await gh('/contents/sauvegardes/' + f.name, { method: 'DELETE', body: JSON.stringify({ message: 'Rangement', sha: f.sha }) }); }
    console.log('Sauvegarde du jour : faite.');
  } else { console.log("::warning title=Sauvegarde non faite::Le dépôt mes-mods-notes n'a pas accepté la copie. Nouvel essai au prochain relevé."); if (db.sauveKo !== jour.date) { db.sauveKo = jour.date; alerts.push(['Sauvegarde non faite', 'Nouvel essai au prochain relevé.', 'default', 'warning', '', 'pa']); } }
}
db.attente = db.attente.filter(a => a[0] !== 'Relevé ModHub impossible');   // réparé entre-temps
const envoi = trie(alerts);
await save(db);
for (const a of envoi) await notify(...a);
console.log('Relevé enregistré.');
