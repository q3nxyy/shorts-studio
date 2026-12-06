export const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-flash-latest'];

export async function generateGeminiJson({ apiKey, parts, temperature = 0.2, label = 'Gemini' }) {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('Gemini API ключ не задан');

  let lastErr = null;
  for (const model of GEMINI_MODELS) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature,
          },
        }),
      },
    );

    if (!res.ok) {
      const errText = await res.text();
      lastErr = new Error(`${label} (${model}) ${res.status}: ${errText.slice(0, 260)}`);
      // Retry fallback model only on 404 / model unavailability or transient 429/5xx
      if ([404, 429, 500, 502, 503].includes(res.status)) continue;
      throw lastErr;
    }

    const data = await res.json();
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    return { model, data: JSON.parse(cleaned) };
  }

  throw lastErr || new Error(`${label}: не удалось получить ответ Gemini`);
}
