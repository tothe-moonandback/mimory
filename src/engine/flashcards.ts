/**
 * Spaced repetition with Leitner boxes: a card that was known waits longer each time, and a
 * card that was missed starts again. All dates are local days, so a card due "tomorrow" is
 * ready in the morning whatever time it was studied.
 */
import type { Flashcard } from '../types';

/** Days to wait after a card reaches each level. */
export const WAITS = [0, 1, 3, 7, 16, 35, 70];
export const TOP_LEVEL = WAITS.length - 1;

function dayAfter(now: number, days: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  // Calendar days rather than 24-hour steps, so clock changes don't shift anything.
  d.setDate(d.getDate() + days);
  return d.getTime();
}

export const isDue = (card: Flashcard, now: number): boolean => card.due <= now;
export const dueCount = (cards: readonly Flashcard[] | undefined, now: number): number => cards?.filter((c) => isDue(c, now)).length ?? 0;

/** The card after an answer. Practising early never pushes a known card further away. */
export function answer(card: Flashcard, knew: boolean, now: number): Flashcard {
  if (!knew) return { ...card, level: 0, due: dayAfter(now, 0) };
  if (!isDue(card, now)) return card;
  const level = Math.min(card.level + 1, TOP_LEVEL);
  return { ...card, level, due: dayAfter(now, WAITS[level]!) };
}

/** When a card comes back, in words. */
export function whenDue(card: Flashcard, now: number): string {
  if (isDue(card, now)) return 'Ready now';
  const days = Math.round((card.due - dayAfter(now, 0)) / 86_400_000);
  return days <= 1 ? 'Tomorrow' : `In ${days} days`;
}

export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const k = Math.floor(random() * (i + 1));
    [out[i], out[k]] = [out[k]!, out[i]!];
  }
  return out;
}
