#!/usr/bin/env node
/*
 * DWC Community — static page generator
 * VERSION: 1.2 — 17 Dec 2026 19:50 (Kuala Lumpur, UTC+8)
 *
 * Reads approved posts and members from the Firebase Realtime Database and
 * writes one static HTML page per post and per member into the repository
 * root, plus sitemap.xml. Run by .github/workflows/build-pages.yml.
 *
 * Nothing here writes to Firebase. It only reads.
 *
 * v1.2: reads members from the public `profiles` node. Private member records
 * (`users`) are closed to the public by the database rules and hold email
 * addresses, so the generator never touches them. A profile exists only for
 * an approved member.
 */

import { mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const DB    = process.env.DWC_DB || 'https://dwc-community-default-rtdb.europe-west1.firebasedatabase.app';
const SITE  = 'https://community.dwcmagazine.com';
const ROOT  = process.cwd();
const SLUGS = path.join(ROOT, 'slugs.json');

/* Directories the generator owns. Everything else in the repo is left alone. */
const MANIFEST = path.join(ROOT, 'generated.json');

/* ── helpers ─────────────────────────────────────────────────────────── */

const esc = s => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const slugify = s => String(s ?? '')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/['’]/g, '')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '')
  .slice(0, 70)
  .replace(/-+$/, '');

/* First sentence of a post, used as its headline and <title>. */
function headline(text) {
  const firstLine = String(text ?? '').trim().split('\n').find(l => l.trim()) || '';
  const m = firstLine.match(/^(.{10,90}?[.!?])(\s|$)/);
  let h = (m ? m[1] : firstLine).trim();
  if (h.length > 90) h = h.slice(0, 87).replace(/\s+\S*$/, '') + '…';
  return h || 'A post from DWC Community';
}

function summary(text, max = 155) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

/* The headline is the post's first sentence, so drop it from the body to
   avoid printing it twice. A post whose whole text is that one sentence keeps
   it, so the page is never empty. */
function paragraphs(text, head) {
  let t = String(text ?? '').trim();
  if (head && t.length > head.length && t.startsWith(head)) {
    t = t.slice(head.length).replace(/^\s+/, '');
  }
  return t
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => `<p>${esc(p).replace(/\n/g, '<br/>')}</p>`)
    .join('\n      ');
}

const isoDate = ts => new Date(Number(ts) || Date.now()).toISOString();
const niceDate = ts => new Date(Number(ts) || Date.now())
  .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return res.json();
}

/* ── page chrome ─────────────────────────────────────────────────────── */

const STYLE = `
:root{--plum:#4a2040;--plumdk:#35172e;--gold:#b8965a;--soft:#f6f2ee;--hair:#ece6e0;--dark:#1a0e16;--mid:#6b5460;--ghost:#9e8490}
*{box-sizing:border-box;margin:0;padding:0}
body{background:#fff;color:var(--dark);font-family:'DM Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:var(--plum)}
.wrap{max-width:680px;margin:0 auto;padding:0 20px}
header.mast{border-bottom:3px solid var(--plum);padding:26px 0 18px;margin-bottom:40px}
.word{font-family:'Libre Bodoni',Georgia,serif;font-weight:700;font-size:40px;letter-spacing:.12em;color:#320f2c;text-transform:uppercase;text-decoration:none;display:block;line-height:1}
.wordtag{font-size:11px;font-weight:500;letter-spacing:.2em;text-transform:uppercase;color:var(--plum);margin-top:6px;display:block}
.crumb{font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:var(--ghost);margin-bottom:18px}
.crumb a{color:var(--ghost);text-decoration:none}
.crumb a:hover{color:var(--plum)}
h1{font-family:'Libre Bodoni',Georgia,serif;font-weight:700;font-size:34px;line-height:1.25;color:var(--plum);margin-bottom:16px}
.byline{font-size:14px;color:var(--mid);margin-bottom:6px}
.byline a{font-weight:600;text-decoration:none}
.byline a:hover{text-decoration:underline}
.meta{font-size:12px;color:var(--ghost);letter-spacing:.04em;margin-bottom:30px}
.tagpill{display:inline-block;border:1px solid var(--hair);border-radius:20px;padding:3px 12px;font-size:12px;color:var(--mid);text-decoration:none;margin-top:4px}
article p{font-size:17px;margin-bottom:20px}
article img{max-width:100%;height:auto;border-radius:10px;border:1px solid var(--hair);margin:8px 0 24px}
.cta{border-top:1px solid var(--hair);margin-top:44px;padding-top:26px}
.cta p{font-size:15px;color:var(--mid);margin-bottom:14px}
.btn{display:inline-block;background:var(--plum);color:#fff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 24px;border-radius:24px}
.btn:hover{background:var(--plumdk)}
.postlist{list-style:none;margin-top:10px}
.postlist li{border-bottom:1px solid var(--hair);padding:16px 0}
.postlist li:last-child{border-bottom:none}
.postlist a{font-weight:600;text-decoration:none;font-size:17px;line-height:1.35;display:block}
.postlist a:hover{color:var(--gold)}
.postlist .when{font-size:12px;color:var(--ghost);margin-top:4px}
.lede{font-size:17px;color:var(--mid);margin-bottom:8px}
.labels{margin:10px 0 24px}
.label{display:inline-block;background:var(--soft);border-radius:20px;padding:3px 12px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--mid);margin-right:5px}
footer.foot{border-top:1px solid var(--hair);margin-top:56px;padding:22px 0 50px;font-size:13px;color:var(--ghost)}
footer.foot a{color:var(--ghost)}
@media(max-width:600px){h1{font-size:27px}.word{font-size:32px}article p{font-size:16px}}
`.trim();

function page({ title, description, canonical, jsonld, body, noindex }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}"/>
<link rel="canonical" href="${esc(canonical)}"/>
<meta name="robots" content="${noindex ? 'noindex, follow' : 'index, follow'}"/>
<meta property="og:type" content="article"/>
<meta property="og:site_name" content="DWC Community"/>
<meta property="og:title" content="${esc(title)}"/>
<meta property="og:description" content="${esc(description)}"/>
<meta property="og:url" content="${esc(canonical)}"/>
<meta name="twitter:card" content="summary_large_image"/>
<link rel="preconnect" href="https://fonts.googleapis.com"/>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>
<link href="https://fonts.googleapis.com/css2?family=Libre+Bodoni:wght@700&family=DM+Sans:wght@400;500;600;700&display=swap" rel="stylesheet"/>
<style>${STYLE}</style>
<script type="application/ld+json">${JSON.stringify(jsonld)}</script>
</head>
<body>
<div class="wrap">
  <header class="mast">
    <a class="word" href="${SITE}/">DWC</a>
    <span class="wordtag">Community &middot; Strong Women &middot; Strong Voices</span>
  </header>
${body}
  <footer class="foot">
    <p><a href="${SITE}/">DWC Community</a> &middot; <a href="https://dwcmagazine.com">DWC Magazine</a> &middot; Published by Defiant Women's Resources Ltd</p>
  </footer>
</div>
</body>
</html>`;
}

/* ── main ────────────────────────────────────────────────────────────── */

async function main() {
  const [postsRaw, profilesRaw] = await Promise.all([
    fetchJSON(`${DB}/posts.json`),
    fetchJSON(`${DB}/profiles.json`)
  ]);

  /* Every profile is an approved member. */
  const users = Object.values(profilesRaw || {}).filter(u => u && u.id);

  /* Safety stop. An empty member list means the read failed or the profiles
     have not been built yet, never that every member has left. Carrying on
     would delete every post and member page, so stop and change nothing. */
  if (users.length === 0) {
    let hadMembers = false;
    if (existsSync(MANIFEST)) {
      try { hadMembers = (JSON.parse(await readFile(MANIFEST, 'utf8')).members || 0) > 0; } catch {}
    }
    if (hadMembers) throw new Error('No member profiles found, but the last run had members. Stopping without changing any pages. Run the security upgrade in Moderation, then run this workflow again.');
  }
  const byId  = new Map(users.map(u => [u.id, u]));

  /* Stable slugs: once a post has a URL it keeps it, even if the text is edited. */
  let slugs = {};
  if (existsSync(SLUGS)) {
    try { slugs = JSON.parse(await readFile(SLUGS, 'utf8')); } catch { slugs = {}; }
  }

  /* Member slugs, de-duplicated on name collision. */
  const memberSlug = new Map();
  const taken = new Set();
  for (const u of users.sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0))) {
    let s = slugify(u.name) || 'member';
    let n = 2;
    while (taken.has(s)) s = `${slugify(u.name)}-${n++}`;
    taken.add(s);
    memberSlug.set(u.id, s);
  }

  const posts = Object.entries(postsRaw || {})
    .map(([key, p]) => ({ key, ...p }))
    .filter(p => p && p.status === 'approved' && p.text && byId.has(p.authorId))
    .filter(p => memberSlug.has(p.authorId))
    .filter(p => p.noindex !== true)
    .sort((a, b) => (b.approvedAt || b.ts || 0) - (a.approvedAt || a.ts || 0));

  const written = [];
  const urls = [{ loc: `${SITE}/`, pri: '1.0' }];

  /* ── post pages ── */
  const postsByAuthor = new Map();
  for (const p of posts) {
    const author = byId.get(p.authorId);
    const aSlug  = memberSlug.get(p.authorId);
    const h      = headline(p.text);

    if (!slugs[p.key]) {
      let s = slugify(h) || `post-${p.key.slice(-6)}`;
      const existing = new Set(Object.values(slugs));
      let n = 2;
      let base = s;
      while (existing.has(`${aSlug}/${s}`)) s = `${base}-${n++}`;
      slugs[p.key] = `${aSlug}/${s}`;
    }
    const rel = slugs[p.key];
    const canonical = `${SITE}/${rel}/`;
    const when = p.approvedAt || p.ts;

    const body = `  <div class="crumb"><a href="${SITE}/">Community</a> &rsaquo; <a href="${SITE}/${aSlug}/">${esc(author.name)}</a></div>
  <h1>${esc(h)}</h1>
  <div class="byline">By <a href="${SITE}/${aSlug}/">${esc(author.name)}</a>${author.title ? `, ${esc(author.title)}` : ''}</div>
  <div class="meta">${esc(niceDate(when))}${p.tag ? ` &middot; <a class="tagpill" href="${SITE}/">#${esc(p.tag)}</a>` : ''}</div>
  <article>
      ${paragraphs(p.text, h)}
      ${p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt=""/>` : ''}
  </article>
  <div class="cta">
    <p>This was posted in DWC Community, where readers and contributors of DWC Magazine meet. Joining is free.</p>
    <a class="btn" href="${SITE}/#post-${esc(p.id)}">Read and reply in the community</a>
  </div>`;

    const html = page({
      title: `${h} — DWC Community`,
      description: summary(p.text),
      canonical,
      jsonld: {
        '@context': 'https://schema.org',
        '@type': 'DiscussionForumPosting',
        headline: h,
        articleBody: String(p.text).slice(0, 5000),
        datePublished: isoDate(when),
        url: canonical,
        author: { '@type': 'Person', name: author.name, url: `${SITE}/${aSlug}/` },
        publisher: { '@type': 'Organization', name: 'DWC Magazine', url: 'https://dwcmagazine.com' },
        isPartOf: { '@type': 'WebSite', name: 'DWC Community', url: `${SITE}/` }
      },
      body
    });

    const dir = path.join(ROOT, rel);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'index.html'), html);
    written.push(`${rel}/index.html`);
    urls.push({ loc: canonical, pri: '0.8', lastmod: isoDate(when) });

    if (!postsByAuthor.has(p.authorId)) postsByAuthor.set(p.authorId, []);
    postsByAuthor.get(p.authorId).push({ h, rel, when });
  }

  /* ── member pages ── */
  for (const [id, aSlug] of memberSlug) {
    const u = byId.get(id);
    const mine = postsByAuthor.get(id) || [];
    const canonical = `${SITE}/${aSlug}/`;
    const labels = (u.labels || []).filter(Boolean);

    const desc = mine.length
      ? `${u.name}${u.title ? `, ${u.title}` : ''} writes in DWC Community. ${mine.length} post${mine.length === 1 ? '' : 's'}, including “${mine[0].h}”.`
      : `${u.name}${u.title ? `, ${u.title}` : ''} is a member of DWC Community, where readers and contributors of DWC Magazine meet.`;

    const body = `  <div class="crumb"><a href="${SITE}/">Community</a> &rsaquo; ${esc(u.name)}</div>
  <h1>${esc(u.name)}</h1>
  ${u.title ? `<p class="lede">${esc(u.title)}</p>` : ''}
  ${labels.length ? `<div class="labels">${labels.map(l => `<span class="label">${esc(l)}</span>`).join('')}</div>` : '<div class="labels"></div>'}
  ${mine.length
      ? `<ul class="postlist">${mine.map(m => `
    <li><a href="${SITE}/${m.rel}/">${esc(m.h)}</a><div class="when">${esc(niceDate(m.when))}</div></li>`).join('')}
  </ul>`
      : `<p class="lede">No posts yet.</p>`}
  <div class="cta">
    <p>DWC Community is where readers and contributors of DWC Magazine meet. Joining is free.</p>
    <a class="btn" href="${SITE}/">Join the conversation</a>
  </div>`;

    const html = page({
      title: `${u.name} — DWC Community`,
      description: desc,
      canonical,
      jsonld: {
        '@context': 'https://schema.org',
        '@type': 'ProfilePage',
        mainEntity: {
          '@type': 'Person',
          name: u.name,
          ...(u.title ? { jobTitle: u.title } : {}),
          url: canonical,
          memberOf: { '@type': 'Organization', name: 'DWC Community', url: `${SITE}/` }
        }
      },
      body,
      /* A page saying only "No posts yet" is thin content. The URL stays live
         and shareable, but Google is not asked to index it until there is
         something on it. It enters the sitemap on the member's first post. */
      noindex: mine.length === 0
    });

    const dir = path.join(ROOT, aSlug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'index.html'), html);
    written.push(`${aSlug}/index.html`);
    if (mine.length > 0) urls.push({ loc: canonical, pri: '0.6' });
  }

  /* ── members index: the home page's one crawlable route into everything ── */
  {
    const list = [...memberSlug.entries()]
      .map(([id, slug]) => ({ u: byId.get(id), slug, n: (postsByAuthor.get(id) || []).length }))
      .sort((a, b) => a.u.name.localeCompare(b.u.name));
    const body = `  <div class="crumb"><a href="${SITE}/">Community</a> &rsaquo; Members</div>
  <h1>Members</h1>
  <p class="lede">Everyone who writes in DWC Community.</p>
  <ul class="postlist">${list.map(m => `
    <li><a href="${SITE}/${m.slug}/">${esc(m.u.name)}</a><div class="when">${m.u.title ? esc(m.u.title) + ' &middot; ' : ''}${m.n} post${m.n === 1 ? '' : 's'}</div></li>`).join('')}
  </ul>
  <div class="cta">
    <p>DWC Community is where readers and contributors of DWC Magazine meet. Joining is free.</p>
    <a class="btn" href="${SITE}/">Join the conversation</a>
  </div>`;
    const html = page({
      title: 'Members — DWC Community',
      description: `The women and contributors writing in DWC Community, part of DWC Magazine. ${list.length} member${list.length === 1 ? '' : 's'}.`,
      canonical: `${SITE}/members/`,
      jsonld: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: 'DWC Community members',
        url: `${SITE}/members/`,
        isPartOf: { '@type': 'WebSite', name: 'DWC Community', url: `${SITE}/` }
      },
      body
    });
    await mkdir(path.join(ROOT, 'members'), { recursive: true });
    await writeFile(path.join(ROOT, 'members', 'index.html'), html);
    written.push('members/index.html');
    urls.push({ loc: `${SITE}/members/`, pri: '0.7' });
  }

  /* ── remove pages whose posts or members have gone ── */
  let previous = [];
  if (existsSync(MANIFEST)) {
    try { previous = JSON.parse(await readFile(MANIFEST, 'utf8')).files || []; } catch { previous = []; }
  }
  const nowSet = new Set(written);
  for (const old of previous) {
    if (nowSet.has(old)) continue;
    const dir = path.join(ROOT, path.dirname(old));
    if (dir === ROOT || !dir.startsWith(ROOT + path.sep)) continue;
    await rm(dir, { recursive: true, force: true });
  }

  /* ── sitemap ── */
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url>
    <loc>${esc(u.loc)}</loc>${u.lastmod ? `
    <lastmod>${u.lastmod.slice(0, 10)}</lastmod>` : ''}
    <priority>${u.pri}</priority>
  </url>`).join('\n')}
</urlset>
`;
  await writeFile(path.join(ROOT, 'sitemap.xml'), sitemap);

  await writeFile(SLUGS, JSON.stringify(slugs, null, 2) + '\n');
  await writeFile(MANIFEST, JSON.stringify({
    generatedAt: new Date().toISOString(),
    posts: posts.length,
    members: memberSlug.size,
    files: written
  }, null, 2) + '\n');

  console.log(`Wrote ${posts.length} post pages and ${memberSlug.size} member pages.`);
}

main().catch(err => { console.error(err); process.exit(1); });
