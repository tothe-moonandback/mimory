/** Reads selected handwriting with a vision model and returns tidied text. */
import type { AiSettings, Stroke } from '../types';
import { drawHighlights, drawElements, makeCanvas, releaseCanvas } from './pageRenderer';
import { boxHeight, boxWidth, inflate } from './strokeGeometry';
import { inkBox } from './selection';

export const DEFAULT_AI: AiSettings = {
  provider: 'gemini',
  geminiKey: '',
  geminiModel: 'gemini-flash-latest',
  openaiKey: '',
  openaiModel: 'gpt-4o',
};

const STORAGE_KEY = 'mariam-notes.ai';

export function loadAiSettings(): AiSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<AiSettings>;
    return { ...DEFAULT_AI, ...saved };
  } catch {
    return DEFAULT_AI;
  }
}

export function saveAiSettings(settings: AiSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

export const activeKey = (s: AiSettings): string => (s.provider === 'gemini' ? s.geminiKey : s.openaiKey).trim();

/** Crops the strokes onto white, large enough for small handwriting to be legible. */
export function strokesToPng(strokes: Stroke[]): string {
  const box = inflate(inkBox(strokes), 16);
  const scale = Math.min(3, 1800 / Math.max(boxWidth(box), boxHeight(box)));
  const [canvas, ctx] = makeCanvas(boxWidth(box) * scale, boxHeight(box) * scale);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, -box.minX * scale, -box.minY * scale);
  const content = { strokes, texts: [], stickers: [] };
  drawElements(ctx, content);
  drawHighlights(ctx, content);
  const data = canvas.toDataURL('image/png').split(',')[1]!;
  releaseCanvas(canvas);
  return data;
}

const PROMPT = `Transcribe the handwriting in this image of a student's notes.
The writing may be English, Arabic, or both. Keep each language as written and do not translate.
Correct only clear spelling slips and typos. Do not rephrase, add or remove anything.
Keep the original line breaks. Copy formulas and symbols as plain text.
Reply with JSON only, in the form {"text": "..."}. If nothing is legible, use an empty string.`;

/** Messages that say what to do next, keyed by the usual API failures. */
function explain(status: number, provider: string): string {
  if (status === 400 || status === 401 || status === 403) return `${provider} didn't accept the key. Check it in Settings.`;
  if (status === 404) return `${provider} doesn't recognise that model name. Check it in Settings.`;
  if (status === 429) return `${provider} is at its usage limit. Wait a minute, then try again.`;
  return `${provider} had a problem (error ${status}). Try again in a moment.`;
}

async function post(url: string, headers: Record<string, string>, body: unknown, provider: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') throw new Error(`${provider} took too long. Try a smaller selection.`);
    throw new Error(`Couldn't reach ${provider}. Check the internet connection.`);
  }
  if (!response.ok) throw new Error(explain(response.status, provider));
  return response.json();
}

/** Pulls the text out of a model reply, with or without a Markdown code fence around it. */
export function parseReply(reply: string): string {
  const body = reply.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === 'object' && 'text' in parsed && typeof parsed.text === 'string') return parsed.text.trim();
  } catch {
    // Not JSON: the model answered with the plain transcription.
  }
  return body;
}

export async function readHandwriting(strokes: Stroke[], settings: AiSettings): Promise<string> {
  const image = strokesToPng(strokes);
  let reply: string | undefined;
  if (settings.provider === 'gemini') {
    const model = encodeURIComponent(settings.geminiModel.trim() || DEFAULT_AI.geminiModel);
    const data = (await post(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      { 'x-goog-api-key': settings.geminiKey.trim() },
      {
        contents: [{ parts: [{ inline_data: { mime_type: 'image/png', data: image } }, { text: PROMPT }] }],
        generationConfig: { responseMimeType: 'application/json' },
      },
      'Gemini',
    )) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    reply = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('');
  } else {
    const data = (await post(
      'https://api.openai.com/v1/chat/completions',
      { Authorization: `Bearer ${settings.openaiKey.trim()}` },
      {
        model: settings.openaiModel.trim() || DEFAULT_AI.openaiModel,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: PROMPT },
              { type: 'image_url', image_url: { url: `data:image/png;base64,${image}`, detail: 'high' } },
            ],
          },
        ],
      },
      'OpenAI',
    )) as { choices?: { message?: { content?: string } }[] };
    reply = data.choices?.[0]?.message?.content;
  }
  const text = parseReply(reply ?? '');
  if (!text) throw new Error("Couldn't make out any words. Try selecting a few more letters.");
  return text;
}
