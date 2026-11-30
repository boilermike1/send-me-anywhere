// Gemini image generation with four reference photos of the site owner (src/refs/, git-ignored;
// build them with scripts/make-refs.mjs).
import ref1 from "./refs/ref1.b64";
import ref2 from "./refs/ref2.b64";
import ref3 from "./refs/ref3.b64";
import ref4 from "./refs/ref4.b64";

export const REFS = [ref1, ref2, ref3, ref4].map((r) => r.trim());

// The image model. Swap in a newer Gemini image model by changing the name here.
const URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-2.1:generateContent";
// Rough input-only cost when Gemini refuses (about 4,600 input tokens).
const REFUSAL_COST = 0.005;

export async function render(env, scene) {
  const text =
    "The four reference photos show the same person. Create a new photorealistic image of exactly this person, " +
    `preserving their face, hair${env.APPEARANCE_NOTE ? `, ${env.APPEARANCE_NOTE}` : ""} and build so they are clearly recognizable. Scene: ` +
    scene +
    " Any other characters are original interpretations whose faces do not resemble any real actor or person." +
    " Natural, believable lighting; landscape 3:2 framing; no text or watermarks.";
  const body = JSON.stringify({
    contents: [{ parts: [...REFS.map((data) => ({ inlineData: { mimeType: "image/jpeg", data } })), { text }] }],
    generationConfig: { responseModalities: ["IMAGE"] },
  });

  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    try {
      res = await fetch(URL, {
        method: "POST",
        headers: { "x-goog-api-key": env.GEMINI_API_KEY, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      lastError = e;
      continue;
    }
    if (res.status >= 500 || res.status === 429) {
      lastError = new Error(`Gemini HTTP ${res.status}`);
      continue;
    }
    const data = await res.json();
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);

    const blockReason = data.promptFeedback?.blockReason;
    const candidate = data.candidates?.[0];
    const image = candidate?.content?.parts?.find((p) => p.inlineData)?.inlineData;
    if (image) {
      return { ok: true, b64: image.data, type: image.mimeType || "image/png", cost: Number(env.GEMINI_COST_PER_IMAGE) };
    }
    return { ok: false, reason: blockReason || candidate?.finishReason || "NO_IMAGE", cost: REFUSAL_COST };
  }
  throw lastError;
}
