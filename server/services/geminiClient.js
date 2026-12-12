/**
 * Shared Gemini API Client with Automatic Model Fallback
 * Handles model availability differences across Gemini API versions
 * (e.g. falling back from legacy gemini-1.5-flash to gemini-2.5-flash / gemini-2.0-flash).
 */

const FALLBACK_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-1.5-flash'];
let cachedWorkingModel = null;

/**
 * Builds an ordered, deduplicated list of Gemini models to try.
 */
function buildModelCandidates(preferredModel) {
  const candidates = [];
  if (cachedWorkingModel) candidates.push(cachedWorkingModel);
  if (preferredModel && preferredModel.trim()) candidates.push(preferredModel.trim());
  FALLBACK_MODELS.forEach(m => candidates.push(m));
  return [...new Set(candidates)];
}

/**
 * Extracts plain text from a Gemini generateContent response.
 */
export function extractGeminiText(data) {
  return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
}

/**
 * Calls Gemini generateContent with automatic fallback on unavailable model errors (400/404).
 * @returns {Promise<{ ok: boolean, status: number, text: string, model: string, rateLimited?: boolean, error?: string }>}
 */
export async function callGemini({
  apiKey,
  preferredModel = 'gemini-2.5-flash',
  contents,
  systemInstruction = '',
  generationConfig = {}
}) {
  if (!apiKey || apiKey === 'your_gemini_api_key_here') {
    return { ok: false, status: 0, text: '', model: preferredModel, error: 'Missing Gemini API key' };
  }

  const models = buildModelCandidates(preferredModel);
  let lastResult = { ok: false, status: 0, text: '', model: preferredModel, error: 'No models succeeded' };

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    const payload = {
      contents,
      generationConfig
    };

    if (systemInstruction) {
      payload.system_instruction = {
        parts: [{ text: systemInstruction }]
      };
    }

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (response.status === 429) {
        return { ok: false, status: 429, text: '', model, rateLimited: true, error: 'Rate limit reached' };
      }

      if (!response.ok) {
        lastResult = { ok: false, status: response.status, text: '', model, error: `HTTP ${response.status}` };
        // Retry with next model only when model is unavailable/unsupported (404/400)
        if (response.status === 404 || response.status === 400) {
          continue;
        }
        return lastResult;
      }

      const data = await response.json();
      const text = extractGeminiText(data);
      cachedWorkingModel = model;
      return { ok: true, status: 200, text, model };
    } catch (err) {
      return { ok: false, status: 0, text: '', model, error: err.message };
    }
  }

  return lastResult;
}
