# Send Me Anywhere

Visitors to your website type a place or a moment in time ("a lighthouse in Maine at sunrise", "Apollo 11 launch, 1969"), and an AI image model draws a photorealistic picture of **you** there.

Claude Haiku screens and rewrites every request before anything is drawn, Google's Gemini image model draws the scene from four reference photos of you, and Claude checks the finished picture before the visitor sees it. You approve which pictures go in the public gallery. It runs on one Cloudflare Worker with D1 and R2.

You can see it live at [mikemendel.com/send](https://mikemendel.com/send/).

## Features

- **Screen, draw, check.** Haiku blocks real people, sexual or violent content, hate, politics and anything embarrassing, and rewrites allowed requests as a short scene description (so the visitor's wording never goes to the image model directly). After Gemini draws it, Haiku compares the picture with a reference photo and blocks anything unsafe or that looks like a real actor.
- **Eras.** Pick an era from a list or type one ("1776", "the Ice Age"). Typed eras get screened the same way.
- **Gallery you control.** Visitors see their own picture right away. The public gallery shows only pictures you approve on the admin page, with what was typed, how long it took and what it cost.
- **Admin page behind Cloudflare Access.** Every request, including blocked ones and the reason, today's spend against the budget, and approve or hide buttons.
- **Cost and abuse limits.** Cloudflare Turnstile on every send, a per-visitor daily limit (salted IP hash, never the IP), a total daily budget with an in-flight reserve, and a switch to pause sending.
- **Your photos stay out of the repo.** Reference photos are git-ignored and bundled into the Worker at deploy time, with EXIF/GPS metadata stripped.

```
Visitor  →  Turnstile  →  Claude Haiku: screen + rewrite  →  Gemini: draw from 4 reference photos
                                                                        ↓
              Admin approves for gallery  ←  R2 + D1  ←  Claude Haiku: check the picture
```

| Path | What it is |
|---|---|
| [`src/index.js`](src/index.js) | Router, limits and budget, the send pipeline, gallery, admin API |
| [`src/claude.js`](src/claude.js) | The screening and image-check prompts (Claude Haiku) |
| [`src/gemini.js`](src/gemini.js) | The Gemini image call with your reference photos |
| [`src/access.js`](src/access.js) | Verifies the Cloudflare Access token for `/admin` |
| [`migrations/`](migrations) | D1 schema: one row per request |
| [`public/send/`](public/send) | The visitor page and gallery |
| [`public/admin/`](public/admin) | The review page |
| [`scripts/make-refs.mjs`](scripts/make-refs.mjs) | Turns your four photos into `src/refs/*.b64`, stripping metadata |

## A note on the screening prompt

The prompt in `src/claude.js` is a **starting template**. It handles the main categories, and in testing it blocked real people, nudity, violence and a prompt-injection attempt, but you should test it against your own list of tricky requests and add rules as you find gaps. Some I've run into: film characters the image model draws with the actor's face (so they count as real people), famous paintings with several figures, and requests for groups or twins. The version on my site is longer and stays private, since publishing every rule makes it easier to write requests that slip between them. The image check and the daily budget are the backstops.

## Set it up

You need Node 20+, a Cloudflare account, an Anthropic API key and a Gemini API key on a paid tier (image generation isn't on the free tier).

**Only use photos of yourself.** Putting someone else's face in AI images without their consent isn't something this project is for.

1. **Photos.** Pick four clear, well-lit JPEGs of yourself, about 1024px on the long side: a front-facing headshot, a three-quarter view and two half- or full-body shots. Name them `ref1.jpg` to `ref4.jpg` in a folder outside the repo (or in `refs/`, which is git-ignored), then:
   ```bash
   npm install
   npm run refs -- path/to/photos
   ```
2. **Local run.**
   ```bash
   cp .dev.vars.example .dev.vars     # add your ANTHROPIC_API_KEY and GEMINI_API_KEY
   npx wrangler d1 create send-me-anywhere   # paste the database_id into wrangler.jsonc
   npm run db:local
   npm run dev
   ```
   Open `/send/` and send yourself somewhere. `/admin/` works locally without a login (`ADMIN_LOCAL_BYPASS=1`).
3. **Settings** in `wrangler.jsonc`: `PERSON_NAME`, an optional `APPEARANCE_NOTE` (a distinctive feature to keep, like "short gray beard"), `DAILY_BUDGET_USD` and `VISITOR_DAILY_LIMIT`.

## Deploy

1. `npx wrangler r2 bucket create send-me-anywhere-images` and `npm run db:remote`.
2. **Turnstile:** create a widget for your domain. Put the site key in `TURNSTILE_SITE_KEY` in `wrangler.jsonc`.
3. **Secrets:** `npx wrangler secret put` for `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `TURNSTILE_SECRET` and `VISITOR_SALT` (any long random string).
4. **Admin:** in Cloudflare Zero Trust, add an Access application for `your-domain/admin` (and `/api/admin`) that allows only your email. Put the team domain in `ACCESS_TEAM_DOMAIN` and the audience tag in `ACCESS_AUD`.
5. `npm run deploy`, then add a custom domain or route.

## Costs

About 5 cents a picture: roughly 4.6 cents for the Gemini image and well under a cent for the two Haiku calls. Blocked requests cost a fraction of a cent. With the defaults (5 per visitor per day, $3 a day in total) the worst case is about $90 a month. Cloudflare Workers, D1, R2 and Turnstile are free at this scale.

## License

MIT
