# dwc-community

DWC Community — community.dwcmagazine.com
Static site on GitHub Pages, with a Firebase Realtime Database back end.

## File versions

| File | Version | Received / changed (Kuala Lumpur, UTC+8) |
|---|---|---|
| `index.html` | 1.1 | 16 Dec 2026, 15:35 |
| `scripts/generate.mjs` | 1.1 | 16 Dec 2026, 22:10 |
| `.github/workflows/build-pages.yml` | 1.0 | 16 Dec 2026, 16:00 |
| `robots.txt` | 1.0 | 16 Dec 2026, 16:00 |
| `sitemap.xml` | generated | rebuilt hourly by the workflow |
| `slugs.json` | generated | created on first run — **do not delete** |
| `generated.json` | generated | created on first run — **do not delete** |
| `OneSignalSDKWorker.js` | — | unchanged |
| `CNAME` | — | unchanged |
| `dwc-forum.html` | — | unchanged, not served |

Before uploading any file, check its VERSION line against this table. If the
file is older than the row, or has no VERSION line, stop and check first.

## How the public pages are built

`.github/workflows/build-pages.yml` runs `scripts/generate.mjs` every hour and
on demand from the Actions tab. The script reads approved posts and approved
members from Firebase and writes:

- `/<member-slug>/<post-slug>/index.html` — one page per approved post
- `/<member-slug>/index.html` — one page per approved member
- `/members/index.html` — the directory of all member pages
- `/sitemap.xml` — every generated URL

It never writes to Firebase. It only reads.

**`slugs.json` must not be deleted.** It records the URL each post was given
the first time it was published, so editing a post's opening line does not
change its web address or break a link someone has already shared.

**`generated.json`** lists the files the last run produced, so the next run can
delete pages whose posts or members have gone. Deleting it leaves orphaned
pages behind.

### Members with no posts

A member page that would say only "No posts yet" is written with
`noindex, follow` and left out of `sitemap.xml`. The page still exists at its
URL and is still listed on `/members/`, so it can be shared. It becomes
indexable and enters the sitemap automatically on that member's first post.

### Excluding a single post

Set `noindex: true` on the post in the Firebase console. The next run deletes
its public page. Everything else is unaffected.
