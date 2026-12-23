import { describe, expect, it } from 'vitest';
import { answer, dueCount, isDue, shuffled, TOP_LEVEL, whenDue } from '../src/engine/flashcards';
import { PAGE_HEIGHT, PAGE_WIDTH, paperRules, plannerBoxes } from '../src/engine/paperRenderer';
import type { Flashcard } from '../src/types';

const evening = new Date(2026, 11, 23, 22, 30).getTime();
const card = (extra: Partial<Flashcard> = {}): Flashcard => ({ id: 'c', front: 'Q', back: 'A', level: 0, due: evening, ...extra });

describe('flashcards', () => {
  it('waits longer each time a card is known', () => {
    const waits: number[] = [];
    let c = card();
    let now = evening;
    for (let i = 0; i < TOP_LEVEL + 2; i++) {
      c = answer(c, true, now);
      const next = new Date(c.due);
      waits.push(Math.round((c.due - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000));
      now = next.setHours(8);
    }
    expect(waits).toEqual([1, 3, 7, 16, 35, 70, 70, 70]);
  });
  it('is ready the next morning, however late it was studied', () => {
    const c = answer(card(), true, evening);
    expect(isDue(c, evening)).toBe(false);
    expect(whenDue(c, evening)).toBe('Tomorrow');
    expect(isDue(c, new Date(2026, 11, 24, 6).getTime())).toBe(true);
  });
  it('starts a missed card again today', () => {
    const c = answer(card({ level: 4 }), false, evening);
    expect(c.level).toBe(0);
    expect(dueCount([c], evening)).toBe(1);
  });
  it('does not push a card further away when practising early', () => {
    const early = card({ level: 2, due: evening + 3 * 86_400_000 });
    expect(answer(early, true, evening)).toBe(early);
  });
  it('shuffles without losing cards', () => {
    const items = [1, 2, 3, 4, 5, 6];
    expect(shuffled(items).sort()).toEqual(items);
  });
});

describe('new paper', () => {
  it('keeps the planner boxes on the page and apart', () => {
    for (const [w, h] of [[PAGE_WIDTH, PAGE_HEIGHT], [PAGE_HEIGHT, PAGE_WIDTH]] as const) {
      const boxes = plannerBoxes(w, h);
      expect(boxes).toHaveLength(8);
      for (const b of boxes) expect(b.x > 0 && b.y > 0 && b.x + b.width < w && b.y + b.height < h && b.height > 80).toBe(true);
      for (const y of paperRules('planner', w, h)!.rows) expect(boxes.some((b) => y > b.y && y < b.y + b.height)).toBe(true);
    }
  });
});
