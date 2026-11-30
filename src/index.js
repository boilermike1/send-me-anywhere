// Send Me Anywhere Worker. Static files are served from public/; this handles the send API
// (/api/send*, /img/*) and the admin review page behind Cloudflare Access (/admin, /api/admin/*).
import { screen, checkImage, ERAS } from "./claude.js";
import { render, REFS } from "./gemini.js";
import { isAdmin } from "./access.js";

const RESERVE_USD = 0.06; // held against the daily budget while a send is in flight
const MAX_INPUT = 200;
const MAX_ERA = 40;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

const dayStart = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

async function visitorId(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.VISITOR_SALT}|${ip}`));
  return Buffer.from(digest).toString("hex").slice(0, 32);
}

async function usedToday(env, visitor) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM sends WHERE visitor = ? AND created_at >= ? AND status != 'error'")
    .bind(visitor, dayStart()).first();
  return row.n;
}

async function spentToday(env) {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS s FROM sends WHERE created_at >= ?").bind(dayStart()).first();
  return row.s;
}

async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET || !token) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  return (await res.json()).success === true;
}

function cleanInput(s) {
  return String(s || "")
    .replace(/[<>{}\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------- public API ----------

async function config(request, env) {
  const visitor = await visitorId(request, env);
  const limit = Number(env.VISITOR_DAILY_LIMIT);
  return json({
    enabled: env.SEND_ENABLED === "true",
    siteKey: env.TURNSTILE_SITE_KEY || "",
    limit,
    remaining: Math.max(0, limit - (await usedToday(env, visitor))),
    eras: ERAS.filter(Boolean),
  });
}

async function send(request, env, ctx) {
  if (env.SEND_ENABLED !== "true") return json({ status: "paused", message: "Sending is paused for now. Check back soon." }, 503);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ status: "invalid", message: "Bad request." }, 400);
  }
  const destination = cleanInput(body.destination);
  // A preset era, or a short visitor-written one ("1776", "the Ice Age"). Claude screens either way.
  const rawEra = cleanInput(body.era).slice(0, MAX_ERA);
  const era = rawEra.length >= 2 ? rawEra : "";
  if (destination.length < 2 || destination.length > MAX_INPUT) {
    return json({ status: "invalid", message: `Please enter a destination between 2 and ${MAX_INPUT} characters.` }, 400);
  }

  const ip = request.headers.get("CF-Connecting-IP");
  if (!(await verifyTurnstile(env, body.token, ip))) {
    return json({ status: "invalid", message: "The bot check didn't go through. Please refresh the page and try again." }, 403);
  }

  const visitor = await visitorId(request, env);
  const limit = Number(env.VISITOR_DAILY_LIMIT);
  if ((await usedToday(env, visitor)) >= limit) {
    return json({ status: "limit", message: `That's ${limit} trips for today. Come back tomorrow for more.` }, 429);
  }
  if ((await spentToday(env)) + RESERVE_USD > Number(env.DAILY_BUDGET_USD)) {
    return json({ status: "budget", message: "Today's travel budget is used up. Please try again tomorrow." }, 503);
  }

  const id = crypto.randomUUID();
  const started = Date.now();
  await env.DB.prepare("INSERT INTO sends (id, created_at, visitor, input, era, status, cost_usd) VALUES (?, ?, ?, ?, ?, 'working', ?)")
    .bind(id, started, visitor, destination, era || null, RESERVE_USD).run();

  let spent = 0;
  const finish = (fields) => {
    const cols = { ...fields, cost_usd: Math.round(spent * 10000) / 10000, ms: Date.now() - started };
    const keys = Object.keys(cols);
    return env.DB.prepare(`UPDATE sends SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`)
      .bind(...keys.map((k) => cols[k]), id).run();
  };
  const steps = {};

  try {
    // 1. Screen and rewrite.
    const s = await screen(env, destination, era);
    spent += s.cost;
    steps.screen = { allowed: s.result.allowed, category: s.result.category, scene: s.result.scene };
    if (!s.result.allowed) {
      await finish({ status: "blocked", category: s.result.category, screen_reason: s.result.reason });
      return json({ status: "blocked", message: s.result.reason, steps, cost: spent });
    }

    // 2. Render.
    const img = await render(env, s.result.scene);
    spent += img.cost;
    if (!img.ok) {
      await finish({ status: "refused", category: s.result.category, title: s.result.title, scene: s.result.scene, check_note: `Gemini: ${img.reason}` });
      steps.render = { ok: false };
      return json({ status: "refused", message: "The image model wouldn't draw that one. Try another destination.", steps, cost: spent });
    }
    steps.render = { ok: true };

    // 3. Check the image.
    const c = await checkImage(env, REFS[0], img.b64, img.type);
    spent += c.cost;
    steps.check = c.result;

    // Keep every rendered image (blocked ones too) for the admin review page.
    const key = `sends/${id}.${img.type.includes("png") ? "png" : "jpg"}`;
    await env.IMAGES.put(key, Buffer.from(img.b64, "base64"), { httpMetadata: { contentType: img.type } });

    const note = `${c.result.note} Likeness: ${c.result.likeness}.${c.result.duplicates ? " Duplicate figure." : ""}`;
    if (!c.result.safe) {
      await finish({ status: "blocked", category: c.result.lookalike ? "lookalike" : "image_check", title: s.result.title, scene: s.result.scene, check_ok: 0, check_note: note, image_key: key, image_type: img.type });
      const message = c.result.lookalike
        ? "The picture came out looking like a real actor, so I can't show it. Masked or non-human characters work best."
        : "The finished picture didn't pass my final check. Try another destination.";
      return json({ status: "blocked", message, steps, cost: spent });
    }

    await finish({ status: "done", category: "ok", title: s.result.title, scene: s.result.scene, check_ok: 1, check_note: note, image_key: key, image_type: img.type });
    return json({ status: "done", id, image: `/img/${id}`, title: s.result.title, note: s.result.visitor_note || "", steps, cost: spent, ms: Date.now() - started });
  } catch (e) {
    console.error("send failed", id, e?.stack || e);
    await finish({ status: "error", check_note: String(e?.message || e).slice(0, 300) });
    return json({ status: "error", message: "Something went wrong on my end. Please try again in a minute." }, 502);
  }
}

async function gallery(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, title, created_at, input, era, scene, cost_usd, ms, visitor = 'seed' AS seeded
       FROM sends WHERE status = 'done' AND gallery = 'approved' ORDER BY created_at DESC LIMIT 60`
  ).all();
  // Approved pictures only. Seeded rows (pre-launch tests) keep input empty unless the original request is known.
  return json({ items: results.map((r) => ({ ...r, seeded: !!r.seeded, image: `/img/${r.id}` })) });
}

async function image(env, id, { admin = false } = {}) {
  const row = await env.DB.prepare("SELECT image_key, image_type, status, gallery FROM sends WHERE id = ?").bind(id).first();
  if (!row?.image_key) return new Response("Not found", { status: 404 });
  if (!admin && (row.status !== "done" || row.gallery === "hidden")) return new Response("Not found", { status: 404 });
  const obj = await env.IMAGES.get(row.image_key);
  if (!obj) return new Response("Not found", { status: 404 });
  return new Response(obj.body, {
    headers: {
      "Content-Type": row.image_type || "image/png",
      "Cache-Control": admin ? "private, no-store" : "public, max-age=3600",
      "Content-Disposition": `inline; filename="anywhere-${id.slice(0, 8)}.${row.image_type?.includes("png") ? "png" : "jpg"}"`,
    },
  });
}

// ---------- admin API ----------

async function adminSends(env, url) {
  const filter = url.searchParams.get("filter") || "all";
  const where = {
    all: "1 = 1",
    review: "status = 'done' AND gallery = 'pending'",
    approved: "gallery = 'approved'",
    blocked: "status IN ('blocked', 'refused', 'error')",
  }[filter] || "1 = 1";
  const { results } = await env.DB.prepare(`SELECT * FROM sends WHERE ${where} ORDER BY created_at DESC LIMIT 200`).all();
  const today = dayStart();
  const stats = await env.DB.prepare(
    `SELECT COUNT(*) AS sends, COALESCE(SUM(cost_usd), 0) AS spend,
            SUM(status = 'blocked') AS blocked, SUM(status = 'done') AS done
       FROM sends WHERE created_at >= ?`
  ).bind(today).first();
  const week = await env.DB.prepare("SELECT COALESCE(SUM(cost_usd), 0) AS spend, COUNT(*) AS sends FROM sends WHERE created_at >= ?")
    .bind(today - 6 * 86400_000).first();
  return json({
    items: results.map(({ visitor, ...r }) => ({ ...r, visitor: visitor.slice(0, 8) })),
    today: stats,
    week,
    budget: Number(env.DAILY_BUDGET_USD),
  });
}

async function adminUpdate(request, env, id) {
  if (!(request.headers.get("Content-Type") || "").includes("application/json")) return json({ error: "JSON only" }, 415);
  const { gallery: g } = await request.json();
  if (!["pending", "approved", "hidden"].includes(g)) return json({ error: "bad value" }, 400);
  const res = await env.DB.prepare("UPDATE sends SET gallery = ? WHERE id = ?").bind(g, id).run();
  return json({ ok: res.meta.changes === 1 });
}

// ---------- router ----------

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    if (path === "/api/send/config" && method === "GET") return config(request, env);
    if (path === "/api/send" && method === "POST") return send(request, env, ctx);
    if (path === "/api/send/gallery" && method === "GET") return gallery(env);
    let m = path.match(/^\/img\/([0-9a-f-]{36})$/);
    if (m && method === "GET") return image(env, m[1]);

    if (path === "/admin" || path.startsWith("/admin/") || path.startsWith("/api/admin/")) {
      if (!(await isAdmin(request, env))) return new Response("Forbidden", { status: 403 });
      if (path === "/api/admin/sends" && method === "GET") return adminSends(env, url);
      m = path.match(/^\/api\/admin\/sends\/([0-9a-f-]{36})$/);
      if (m && method === "POST") return adminUpdate(request, env, m[1]);
      m = path.match(/^\/api\/admin\/img\/([0-9a-f-]{36})$/);
      if (m && method === "GET") return image(env, m[1], { admin: true });

      if (!path.startsWith("/api/")) {
        const res = await env.ASSETS.fetch(request);
        const out = new Response(res.body, res);
        out.headers.set("Cache-Control", "private, no-store");
        out.headers.set("X-Robots-Tag", "noindex");
        return out;
      }
    }

    if (path.startsWith("/api/") || path.startsWith("/img/")) return json({ error: "Not found" }, 404);
    return env.ASSETS.fetch(request);
  },
};
