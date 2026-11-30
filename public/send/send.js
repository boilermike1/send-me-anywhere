// Send Me Anywhere: visitor page.
(() => {
  const $ = (id) => document.getElementById(id);
  const form = $("send-form"), input = $("destination"), era = $("era"), go = $("go");
  const result = $("result"), progress = $("progress"), progressText = $("progress-text");
  const message = $("message"), figure = $("figure"), how = $("how");

  const SURPRISES = [
    "Standing on the Great Wall of China on a misty morning",
    "Watching the Apollo 11 launch from the beach at Cape Canaveral, 1969",
    "A tea house in Kyoto during cherry blossom season",
    "On the bridge of a starship in deep space",
    "A café on the Left Bank in Paris, 1925",
    "Base camp at Mount Everest",
    "A pub in Dingle, Ireland, with live music",
    "Exploring the ruins of Machu Picchu at sunrise",
    "Gondola ride in Venice at dusk",
    "Walking the surface of Mars in a spacesuit",
    "Times Square on New Year's Eve, 1955",
    "Viking longship crossing the North Sea",
    "Safari jeep in the Serengeti at golden hour",
    "Northern lights over a cabin in Iceland",
    "A medieval castle banquet hall",
    "Cheering in the stands at a college football game",
    "The Roman Forum at its height",
    "A research station in Antarctica",
    "Sailing past the Sydney Opera House",
    "The Wild West, in a dusty frontier town",
  ];
  let lastSurprise = -1;

  let siteKey = "", widgetId = null, busy = false;

  // Era: a preset, or "Other…" which reveals a free-text box.
  const CUSTOM = "__custom";
  const eraCustom = $("era-custom");
  era.addEventListener("change", () => {
    eraCustom.hidden = era.value !== CUSTOM;
    if (!eraCustom.hidden) eraCustom.focus();
  });
  const eraValue = () => (era.value === CUSTOM ? eraCustom.value.trim() : era.value);

  // The homepage box sends visitors here as /send/?d=...&era=... and the trip starts on its own.
  let autoStart = false;
  function applyQuery(eras) {
    const q = new URLSearchParams(location.search);
    const d = (q.get("d") || "").trim().slice(0, 200);
    const e = (q.get("era") || "").trim().slice(0, 40);
    if (e && eras.includes(e)) era.value = e;
    else if (e) { era.value = CUSTOM; eraCustom.value = e; eraCustom.hidden = false; }
    if (d.length >= 2) { input.value = d; autoStart = true; }
    if (location.search) history.replaceState(null, "", location.pathname);
  }
  function maybeAutoStart() {
    if (!autoStart || widgetId === null || go.disabled) return;
    autoStart = false;
    form.requestSubmit();
  }

  function setRemaining(n, limit) {
    $("remaining").textContent = n > 0
      ? `${n} of ${limit} trips left today.`
      : `No trips left today. Come back tomorrow.`;
    go.disabled = n <= 0;
  }

  async function loadConfig() {
    try {
      const c = await (await fetch("/api/send/config")).json();
      for (const e of c.eras) era.add(new Option(e, e));
      era.add(new Option("Other…", CUSTOM));
      applyQuery(c.eras);
      siteKey = c.siteKey;
      if (!c.enabled) {
        $("remaining").textContent = "Sending is paused right now. Check back soon.";
        go.disabled = true;
        return;
      }
      setRemaining(c.remaining, c.limit);
    } catch {
      $("remaining").textContent = "Couldn't reach the server. Please refresh.";
      return;
    }
    renderTurnstile();
  }

  // The Turnstile script calls window.onTurnstileLoad when it is ready.
  let turnstileReady = false;
  window.onTurnstileLoad = () => { turnstileReady = true; renderTurnstile(); };
  function renderTurnstile() {
    if (!siteKey || !turnstileReady || widgetId !== null) return;
    try {
      widgetId = turnstile.render("#turnstile", { sitekey: siteKey, appearance: "interaction-only", action: "send" });
      maybeAutoStart();
    } catch (e) {
      console.error("Turnstile failed to load", e);
    }
  }

  function getToken() {
    if (widgetId === null) return Promise.resolve("");
    const t = turnstile.getResponse(widgetId);
    if (t) return Promise.resolve(t);
    // Wait up to 15 s for the challenge to finish.
    return new Promise((resolve) => {
      const start = Date.now();
      const poll = setInterval(() => {
        const tok = turnstile.getResponse(widgetId);
        if (tok || Date.now() - start > 15000) { clearInterval(poll); resolve(tok || ""); }
      }, 250);
    });
  }

  $("surprise").addEventListener("click", () => {
    let i;
    do { i = Math.floor(Math.random() * SURPRISES.length); } while (i === lastSurprise);
    lastSurprise = i;
    input.value = SURPRISES[i];
    input.focus();
  });

  function showStage(text) { progressText.textContent = text; }

  function addHow(label, value) {
    if (value === undefined || value === null || value === "") return;
    const dt = document.createElement("dt"); dt.textContent = label;
    const dd = document.createElement("dd"); dd.textContent = value;
    $("how-list").append(dt, dd);
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const destination = input.value.trim();
    if (destination.length < 2) { input.focus(); return; }

    busy = true; go.disabled = true;
    result.hidden = false; progress.hidden = false;
    message.hidden = true; figure.hidden = true; how.hidden = true;
    $("how-list").replaceChildren();
    showStage("Checking the request");
    result.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const timers = [setTimeout(() => showStage("Drawing the picture"), 3500), setTimeout(() => showStage("Still drawing. This usually takes about 30 seconds"), 15000), setTimeout(() => showStage("Final check"), 30000)];

    let data;
    try {
      const token = await getToken();
      const res = await fetch("/api/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destination, era: eraValue(), token }),
      });
      data = await res.json();
    } catch {
      data = { status: "error", message: "Couldn't reach the server. Please try again." };
    }
    timers.forEach(clearTimeout);
    progress.hidden = true;

    if (data.status === "done") {
      const img = $("result-img");
      img.src = data.image;
      img.alt = `AI-generated image: ${data.title}`;
      $("result-title").textContent = data.title;
      $("download").href = data.image;
      $("download").setAttribute("download", `anywhere-${data.id.slice(0, 8)}`);
      figure.hidden = false;
      if (data.note) { message.textContent = data.note; message.hidden = false; }
    } else {
      message.textContent = data.message || "Something went wrong.";
      message.hidden = false;
    }

    const s = data.steps || {};
    if (s.screen) {
      addHow("You asked for", destination + (eraValue() ? ` (${eraValue()})` : ""));
      addHow("Screening", s.screen.allowed ? "Allowed" : `Declined (${s.screen.category.replace("_", " ")})`);
      addHow("Scene sent to Gemini", s.screen.scene);
      if (s.render) addHow("Drawing", s.render.ok ? "Gemini drew the picture" : "Gemini declined");
      if (s.check) addHow("Final check", `${s.check.safe ? "Passed" : "Did not pass"}. Likeness: ${s.check.likeness}.`);
      if (data.cost) addHow("Cost", `$${data.cost.toFixed(3)}`);
      if (data.ms) addHow("Time", `${(data.ms / 1000).toFixed(1)} seconds`);
      how.hidden = false;
    }

    if (widgetId !== null) turnstile.reset(widgetId);
    busy = false;
    try {
      const c = await (await fetch("/api/send/config")).json();
      setRemaining(c.remaining, c.limit);
    } catch { go.disabled = false; }
  });

  // Gallery viewer: same <dialog> and small print as the homepage strip (see sendDetails in /main.js).
  let galleryItems = [], viewerIndex = 0;
  const viewer = $("photo-viewer");
  function sendDetails(it) {
    const rows = [];
    if (it.input) rows.push(["Original prompt", it.input]);
    if (it.era) rows.push(["Era", it.era]);
    if (it.scene) rows.push(["Prompt used for the image", it.scene]);
    const made = [];
    if (it.ms) made.push(`${(it.ms / 1000).toFixed(1)} seconds`);
    if (it.cost_usd > 0) made.push(`$${it.cost_usd.toFixed(3)}`);
    made.push(new Date(it.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }));
    rows.push(["Made", made.join(" · ")]);
    if (it.seeded) rows.push(["Note", "Made while testing, before launch."]);
    return rows;
  }
  function openViewer(i) {
    if (!galleryItems.length) return;
    viewerIndex = (i + galleryItems.length) % galleryItems.length;
    const it = galleryItems[viewerIndex];
    const img = viewer.querySelector("img");
    img.src = it.image;
    img.alt = `AI-generated image: ${it.title}`;
    viewer.querySelector(".viewer-place").textContent = it.title;
    viewer.querySelector(".viewer-meta").textContent = "";
    const dl = viewer.querySelector(".viewer-details");
    dl.replaceChildren(...sendDetails(it).flatMap(([k, v]) => {
      const dt = document.createElement("dt"); dt.textContent = k;
      const dd = document.createElement("dd"); dd.textContent = v;
      return [dt, dd];
    }));
    dl.hidden = false;
    viewer.classList.add("has-details");
    if (!viewer.open) viewer.showModal();
  }
  viewer.querySelector(".viewer-prev").addEventListener("click", () => openViewer(viewerIndex - 1));
  viewer.querySelector(".viewer-next").addEventListener("click", () => openViewer(viewerIndex + 1));
  viewer.querySelector(".viewer-close").addEventListener("click", () => viewer.close());
  viewer.addEventListener("click", (e) => { if (e.target === viewer) viewer.close(); });
  viewer.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") openViewer(viewerIndex - 1);
    if (e.key === "ArrowRight") openViewer(viewerIndex + 1);
  });

  async function loadGallery() {
    try {
      const { items } = await (await fetch("/api/send/gallery")).json();
      const ul = $("gallery");
      galleryItems = items;
      items.forEach((it, i) => {
        const li = document.createElement("li");
        li.innerHTML = `<button type="button" class="send-gallery-card"><figure><img loading="lazy" alt=""><figcaption></figcaption></figure></button>`;
        li.querySelector("img").src = it.image;
        li.querySelector("img").alt = `AI-generated image: ${it.title}`;
        li.querySelector("figcaption").textContent = it.title;
        li.querySelector("button").setAttribute("aria-label", `Open picture: ${it.title}`);
        li.querySelector("button").addEventListener("click", () => openViewer(i));
        ul.append(li);
      });
      $("gallery-empty").hidden = items.length > 0;
    } catch {
      $("gallery-empty").hidden = false;
    }
  }

  loadConfig();
  loadGallery();
})();
