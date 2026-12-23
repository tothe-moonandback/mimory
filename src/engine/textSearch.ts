/** Text matching that ignores case, accents, Arabic vowel marks and common spelling variants. */

interface Folded {
  text: string;
  /** For each folded character, where it came from in the original. */
  from: number[];
}

const VARIANTS: Record<string, string> = { ة: 'ه', ى: 'ي', ی: 'ي', ک: 'ك', ٱ: 'ا', ـ: '' };

function foldWithMap(source: string): Folded {
  let text = '';
  const from: number[] = [];
  let at = 0;
  for (const char of source) {
    // Decomposing splits أ, é and joined Arabic glyphs from old PDFs into plain letters and marks.
    for (const part of char.normalize('NFKD').toLowerCase()) {
      if (/\p{M}/u.test(part)) continue;
      let out = VARIANTS[part] ?? part;
      if (/\s/.test(out)) out = text === '' || text.endsWith(' ') ? '' : ' ';
      const digit = '٠١٢٣٤٥٦٧٨٩'.indexOf(out);
      if (out && digit >= 0) out = String(digit);
      for (let i = 0; i < out.length; i++) from.push(at);
      text += out;
    }
    at += char.length;
  }
  return { text, from };
}

export const fold = (source: string): string => foldWithMap(source).text.trim();

export interface Snippet {
  before: string;
  match: string;
  after: string;
}

/**
 * Finds a query in a text. Every word has to appear, in any order; the whole phrase is
 * preferred for the excerpt. Null when something is missing.
 */
export function findIn(source: string, query: string, room = 48): Snippet | null {
  const wanted = fold(query);
  if (!wanted) return null;
  const { text, from } = foldWithMap(source);
  const words = wanted.split(' ');
  if (!words.every((w) => text.includes(w))) return null;
  const phrase = text.includes(wanted) ? wanted : words[0]!;
  const start = text.indexOf(phrase);
  const first = from[start]!;
  const next = start + phrase.length;
  const last = next < from.length ? from[next]! : source.length;
  // Excerpts start and end on whole words.
  let a = Math.max(0, first - room);
  if (a > 0) a = Math.min(first, a + Math.max(0, source.slice(a, first).search(/\s/)));
  let b = Math.min(source.length, last + room);
  if (b < source.length) b = Math.max(last, last + source.slice(last, b).search(/\s\S*$/));
  const tidy = (s: string): string => s.replace(/\s+/g, ' ');
  return {
    before: (a > 0 ? '…' : '') + tidy(source.slice(a, first)).trimStart(),
    match: tidy(source.slice(first, last)),
    after: tidy(source.slice(last, b)).trimEnd() + (b < source.length ? '…' : ''),
  };
}
