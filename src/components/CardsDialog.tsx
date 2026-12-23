import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { answer, dueCount, isDue, shuffled, whenDue } from '../engine/flashcards';
import { newId } from '../lib/id';
import { updateNotebook } from '../state/actions';
import { getState, setState, useApp } from '../state/store';
import type { Flashcard, ID } from '../types';
import { Button, Dialog, IconButton } from './ui';

const AREA = 'mt-1.5 block w-full resize-none rounded-xl border border-line bg-white px-3.5 py-2.5 text-base font-normal outline-none focus:border-[#e58bab] focus:ring-2 focus:ring-[#f7cddb]';
const NONE: Flashcard[] = [];

const cardsOf = (id: ID): Flashcard[] => getState().notebooks.find((n) => n.id === id)?.cards ?? NONE;
const saveCards = (id: ID, cards: Flashcard[]): void => updateNotebook(id, { cards });

export function CardsDialog({ notebookId }: { notebookId: ID }) {
  const title = useApp((s) => s.notebooks.find((n) => n.id === notebookId)?.title ?? '');
  const [round, setRound] = useState<ID[] | null>(null);
  return (
    <Dialog wide title={`Flashcards: ${title}`} onClose={() => setState({ modal: null })}>
      {round ? <Study notebookId={notebookId} round={round} onDone={() => setRound(null)} /> : <CardList notebookId={notebookId} onStudy={setRound} />}
    </Dialog>
  );
}

function CardList({ notebookId, onStudy }: { notebookId: ID; onStudy: (round: ID[]) => void }) {
  const cards = useApp((s) => s.notebooks.find((n) => n.id === notebookId)?.cards ?? NONE);
  const [editing, setEditing] = useState<ID | null>(null);
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const first = useRef<HTMLTextAreaElement>(null);
  const [now] = useState(() => Date.now());
  const due = dueCount(cards, now);
  const start = (which: Flashcard[]): void => onStudy(shuffled(which).map((c) => c.id));

  const reset = (): void => {
    setEditing(null);
    setFront('');
    setBack('');
  };
  const save = (): void => {
    const card = { front: front.trim(), back: back.trim() };
    if (!card.front || !card.back) return;
    const all = cardsOf(notebookId);
    // New cards are ready straight away.
    saveCards(notebookId, editing ? all.map((c) => (c.id === editing ? { ...c, ...card } : c)) : [...all, { id: newId(), ...card, level: 0, due: now }]);
    reset();
    first.current?.focus();
  };

  return (
    <>
      {cards.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center gap-2">
          <Button tone="primary" disabled={due === 0} onClick={() => start(cards.filter((c) => isDue(c, now)))}>
            {due === 0 ? 'Nothing due today' : `Study ${due} due`}
          </Button>
          {due < cards.length && <Button onClick={() => start(cards)}>Practise all {cards.length}</Button>}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="font-bold">
            Question
            <textarea ref={first} dir="auto" rows={3} maxLength={600} className={AREA} value={front} onChange={(e) => setFront(e.target.value)} />
          </label>
          <label className="font-bold">
            Answer
            <textarea dir="auto" rows={3} maxLength={1200} className={AREA} value={back} onChange={(e) => setBack(e.target.value)} />
          </label>
        </div>
        <div className="mt-3 flex justify-end gap-2">
          {editing && <Button onClick={reset}>Cancel</Button>}
          <Button type="submit" disabled={!front.trim() || !back.trim()}>
            {!editing && <Plus size={18} />}
            {editing ? 'Save card' : 'Add card'}
          </Button>
        </div>
      </form>
      {cards.length === 0 ? (
        <p className="mt-2 text-ink-soft">Write a question and its answer. Cards you know come back after longer and longer gaps, and ones you miss come back the same day.</p>
      ) : (
        <ul className="mt-4 divide-y divide-line border-t border-line">
          {cards.map((card) => (
            <li key={card.id} className="flex items-center gap-1 py-2">
              <div className="min-w-0 flex-1 pe-2">
                <p dir="auto" className="font-bold break-words whitespace-pre-wrap">
                  {card.front}
                </p>
                <p dir="auto" className="break-words whitespace-pre-wrap text-ink-soft">
                  {card.back}
                </p>
              </div>
              <span className="shrink-0 text-sm font-semibold text-ink-soft">{whenDue(card, now)}</span>
              <IconButton
                label={`Edit card: ${card.front}`}
                onClick={() => {
                  setEditing(card.id);
                  setFront(card.front);
                  setBack(card.back);
                  first.current?.focus();
                }}
              >
                <Pencil size={17} />
              </IconButton>
              <IconButton
                label={`Delete card: ${card.front}`}
                onClick={() => {
                  saveCards(notebookId, cardsOf(notebookId).filter((c) => c.id !== card.id));
                  if (editing === card.id) reset();
                }}
              >
                <Trash2 size={17} />
              </IconButton>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Study({ notebookId, round, onDone }: { notebookId: ID; round: ID[]; onDone: () => void }) {
  /** Cards still to answer. A missed card goes to the back and is asked again. */
  const [queue, setQueue] = useState(round);
  const [missed, setMissed] = useState<ReadonlySet<ID>>(new Set());
  const [open, setOpen] = useState(false);
  const card = cardsOf(notebookId).find((c) => c.id === queue[0]);

  if (!card) {
    const knew = round.length - missed.size;
    return (
      <div className="flex min-h-72 flex-col items-center justify-center text-center">
        <p className="font-display text-2xl font-bold">Round finished</p>
        <p className="mt-2 text-ink-soft">
          You knew {knew} of {round.length} the first time.
        </p>
        <Button tone="primary" className="mt-6" onClick={onDone}>
          Back to cards
        </Button>
      </div>
    );
  }

  const reply = (knew: boolean): void => {
    const now = Date.now();
    // A card missed this round stays due today, even when it is right the second time.
    if (!knew || !missed.has(card.id)) saveCards(notebookId, cardsOf(notebookId).map((c) => (c.id === card.id ? answer(c, knew, now) : c)));
    if (!knew) setMissed(new Set([...missed, card.id]));
    setQueue(knew ? queue.slice(1) : [...queue.slice(1), card.id]);
    setOpen(false);
  };

  return (
    <div>
      <p className="mb-3 text-sm font-semibold text-ink-soft tabular-nums">{queue.length} left</p>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex min-h-64 w-full flex-col items-center justify-center gap-5 rounded-2xl border border-line bg-white p-6 text-center transition duration-200 ease-spring active:scale-[0.99]"
      >
        <span dir="auto" className="font-display text-2xl font-bold break-words whitespace-pre-wrap">
          {card.front}
        </span>
        {open ? (
          <span dir="auto" className="w-full border-t border-line pt-5 text-xl break-words whitespace-pre-wrap">
            {card.back}
          </span>
        ) : (
          <span className="text-sm font-semibold text-ink-soft">Tap to see the answer</span>
        )}
      </button>
      <div className="mt-4 grid min-h-11 grid-cols-2 gap-3">
        {open && (
          <>
            <Button onClick={() => reply(false)}>Not yet</Button>
            <Button tone="primary" onClick={() => reply(true)}>
              I knew it
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
