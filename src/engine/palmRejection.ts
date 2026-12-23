/**
 * Decides what each new contact may do.
 *
 *   idle          no pen seen yet: one finger may draw
 *   pen-present   a pen has been used or is hovering: single fingers never draw
 *   pen-writing   a pen is on the glass: every new touch is a resting palm
 */
export type PalmState = 'idle' | 'pen-present' | 'pen-writing';
export type ContactRole = 'draw' | 'gesture' | 'ignore';

export interface Contact {
  id: number;
  type: string;
  /** Contact patch size in CSS pixels. */
  width: number;
  height: number;
  time: number;
}

/** Touches landing this soon after the pen lifts are still the writing hand. */
const PEN_GRACE_MS = 260;
/** Larger than a fingertip. */
const PALM_SIZE = 70;

export class PalmRejection {
  enabled = true;
  private pens = new Set<number>();
  private penSeen = false;
  private lastPen = -Infinity;
  /** Touches judged to be a palm stay ignored until they lift. */
  private palms = new Set<number>();

  get state(): PalmState {
    if (this.pens.size > 0) return 'pen-writing';
    return this.penSeen ? 'pen-present' : 'idle';
  }

  /** A pen moved above the glass without touching it. */
  hover(time: number): void {
    this.penSeen = true;
    this.lastPen = time;
  }

  down(contact: Contact): ContactRole {
    if (contact.type === 'pen') {
      this.pens.add(contact.id);
      this.penSeen = true;
      this.lastPen = contact.time;
      return 'draw';
    }
    if (contact.type !== 'touch') return 'draw';
    if (!this.enabled) return this.pens.size > 0 ? 'ignore' : 'draw';
    const isPalm =
      this.pens.size > 0 ||
      contact.time - this.lastPen < PEN_GRACE_MS ||
      Math.max(contact.width, contact.height) > PALM_SIZE;
    if (isPalm) {
      this.palms.add(contact.id);
      return 'ignore';
    }
    return this.penSeen ? 'gesture' : 'draw';
  }

  up(contact: Pick<Contact, 'id' | 'type' | 'time'>): void {
    if (contact.type === 'pen') {
      this.pens.delete(contact.id);
      this.lastPen = contact.time;
    }
    this.palms.delete(contact.id);
  }

  isPalm(id: number): boolean {
    return this.palms.has(id);
  }

  /** Lets fingers draw again, for when the pencil is put away. */
  reset(): void {
    this.pens.clear();
    this.palms.clear();
    this.penSeen = false;
    this.lastPen = -Infinity;
  }
}
