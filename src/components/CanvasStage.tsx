import { Copy, MoveHorizontal, Palette, PencilLine, RotateCw, ScanText, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { CanvasController, type OverlayPort } from '../engine/canvasController';
import { selectionCount } from '../engine/selection';
import { cssFont, detectDirection, layoutText } from '../engine/textLayout';
import { beautify, copySelection, paintSelection, removeSelection, startNeatify } from '../state/actions';
import { currentPage, useApp } from '../state/store';
import { beginTextEdit, finishTextEdit, patchText } from '../state/textEditing';
import type { ID } from '../types';
import { ColorGrid, IconButton, Popover } from './ui';

export function CanvasStage({ controllerRef }: { controllerRef: RefObject<CanvasController | null> }) {
  const root = useRef<HTMLDivElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const bg = useRef<HTMLCanvasElement>(null);
  const ink = useRef<HTMLCanvasElement>(null);
  const marks = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const pageLayer = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const port: OverlayPort = {
      moveView(view) {
        pageLayer.current!.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
      },
      moveFrame(box, view) {
        const el = frame.current!;
        const bar = pill.current!;
        el.hidden = !box;
        bar.style.visibility = box ? 'visible' : 'hidden';
        if (!box) return;
        const pad = 8;
        const w = box.width * view.scale + pad * 2;
        const h = box.height * view.scale + pad * 2;
        const cx = box.cx * view.scale + view.x;
        const cy = box.cy * view.scale + view.y;
        el.style.width = `${w}px`;
        el.style.height = `${h}px`;
        el.style.transform = `translate(${cx - w / 2}px, ${cy - h / 2}px) rotate(${box.rotation}rad)`;

        // Sit above the selection; go below when the toolbar is in the way.
        const c = Math.abs(Math.cos(box.rotation));
        const s = Math.abs(Math.sin(box.rotation));
        const half = (w * s + h * c) / 2;
        const bounds = root.current!.getBoundingClientRect();
        const above = cy - half - 64;
        const below = cy + half + 48;
        const top = parseFloat(getComputedStyle(root.current!).getPropertyValue('--chrome')) || 140;
        const y = above > top ? above : Math.min(below, bounds.height - 64);
        const halfBar = bar.offsetWidth / 2 + 10;
        const x = Math.min(Math.max(cx, halfBar), Math.max(halfBar, bounds.width - halfBar));
        bar.style.transform = `translate(calc(${x}px - 50%), ${y}px)`;
      },
    };
    const controller = new CanvasController(
      { root: root.current!, stack: stack.current!, bg: bg.current!, ink: ink.current!, marks: marks.current!, live: live.current! },
      port,
    );
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, [controllerRef]);

  return (
    <div ref={root} className="stage absolute inset-0 overflow-hidden bg-[#fbeff2]" data-testid="stage">
      <div ref={stack} className="absolute inset-0 isolate origin-top-left will-change-transform">
        <canvas ref={bg} />
        <canvas ref={ink} />
        <canvas ref={marks} style={{ mixBlendMode: 'multiply' }} />
        <canvas ref={live} />
      </div>
      <div className="pointer-events-none absolute inset-0">
        <div ref={pageLayer} className="absolute top-0 left-0 origin-top-left">
          <TextEditor />
        </div>
        <SelectionFrame frameRef={frame} />
        <div ref={pill} data-ui className="invisible absolute top-0 left-0 z-10">
          <SelectionPill />
        </div>
      </div>
    </div>
  );
}

const CORNERS = [
  ['nw', '-top-3 -left-3 cursor-nwse-resize'],
  ['ne', '-top-3 -right-3 cursor-nesw-resize'],
  ['se', '-right-3 -bottom-3 cursor-nwse-resize'],
  ['sw', '-bottom-3 -left-3 cursor-nesw-resize'],
] as const;

function SelectionFrame({ frameRef }: { frameRef: RefObject<HTMLDivElement | null> }) {
  const selection = useApp((s) => s.selection);
  const editing = useApp((s) => s.editingTextId !== null);
  const loneText = selection.textIds.length === 1 && selectionCount(selection) === 1;
  return (
    <div ref={frameRef} hidden className="absolute top-0 left-0">
      <div
        data-handle="move"
        className={`absolute inset-0 rounded-lg border-2 border-dashed border-[#e58bab] ${editing ? '' : 'pointer-events-auto cursor-move'}`}
      />
      {CORNERS.map(([id, place]) => (
        <span key={id} data-handle={id} className={`pointer-events-auto absolute grid size-6 place-items-center ${place}`}>
          <span className="size-3.5 rounded-full border-2 border-[#e58bab] bg-white shadow" />
        </span>
      ))}
      <span data-handle="rotate" className="pointer-events-auto absolute -bottom-10 left-1/2 grid size-8 -translate-x-1/2 cursor-grab place-items-center rounded-full border border-line bg-white text-rose shadow">
        <RotateCw size={15} />
      </span>
      {loneText && (
        <span data-handle="width" className="pointer-events-auto absolute top-1/2 -right-9 grid size-8 -translate-y-1/2 cursor-ew-resize place-items-center rounded-full border border-line bg-white text-rose shadow">
          <MoveHorizontal size={15} />
        </span>
      )}
      {editing && (
        <span data-handle="move" className="pointer-events-auto absolute -top-2 left-1/2 h-4 w-14 -translate-x-1/2 cursor-move rounded-full border border-line bg-white shadow after:absolute after:top-1/2 after:left-1/2 after:h-0.5 after:w-6 after:-translate-1/2 after:rounded after:bg-[#e58bab]" />
      )}
    </div>
  );
}

function SelectionPill() {
  const selection = useApp((s) => s.selection);
  const editing = useApp((s) => s.editingTextId !== null);
  const color = useApp((s) => {
    const content = currentPage(s)?.content;
    const id = s.selection.strokeIds[0] ?? s.selection.textIds[0];
    return content?.strokes.find((k) => k.id === id)?.color ?? content?.texts.find((t) => t.id === id)?.color ?? '#332B30';
  });
  if (selectionCount(selection) === 0 || editing) return null;
  const hasInk = selection.strokeIds.length > 0;
  const loneText = selection.textIds.length === 1 && selectionCount(selection) === 1;
  return (
    <div role="toolbar" aria-label="Selection" className="pop glass pointer-events-auto flex items-center gap-0.5 rounded-2xl p-1">
      {(hasInk || selection.textIds.length > 0) && (
        <Popover
          label="Recolour"
          align="start"
          button={
            <span className="relative">
              <Palette size={19} />
              <span className="absolute -right-1.5 -bottom-1 size-2.5 rounded-full border border-white" style={{ background: color }} />
            </span>
          }
        >
          {(close) => (
            <ColorGrid
              value={color}
              onPick={(c) => {
                paintSelection(c);
                close();
              }}
            />
          )}
        </Popover>
      )}
      {hasInk && (
        <>
          <PillButton icon={<Sparkles size={18} className="text-amber" />} label="Beautify" onClick={beautify} />
          <PillButton icon={<ScanText size={18} className="text-[#7c5cc4]" />} label="AI Neatify" onClick={startNeatify} />
        </>
      )}
      {loneText && <PillButton icon={<PencilLine size={18} />} label="Edit" onClick={() => beginTextEdit(selection.textIds[0]!)} />}
      <IconButton label="Duplicate" onClick={copySelection}>
        <Copy size={18} />
      </IconButton>
      <IconButton label="Delete" onClick={removeSelection}>
        <Trash2 size={18} className="text-[#b3344a]" />
      </IconButton>
    </div>
  );
}

function PillButton({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-bold whitespace-nowrap transition duration-200 ease-spring hover:bg-petal active:scale-95">
      {icon}
      {label}
    </button>
  );
}

function TextEditor() {
  const id = useApp((s) => s.editingTextId);
  return id ? <TextArea key={id} id={id} /> : null;
}

function TextArea({ id }: { id: ID }) {
  const box = useApp((s) => currentPage(s)?.content.texts.find((t) => t.id === id));
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const area = ref.current!;
    area.focus({ preventScroll: true });
    area.setSelectionRange(area.value.length, area.value.length);
  }, []);
  // Scrolling a focused field into view would shift the whole app under the toolbar.
  useEffect(() => {
    const reset = (): void => window.scrollTo(0, 0);
    window.visualViewport?.addEventListener('scroll', reset);
    return () => window.visualViewport?.removeEventListener('scroll', reset);
  }, []);
  if (!box) return null;
  const { height, lineHeight } = layoutText(box);
  const direction = detectDirection(box.text);
  const [size, family] = [box.size, cssFont(box).replace(/^[\d.]+px /, '')];
  return (
    <textarea
      ref={ref}
      data-ui
      dir={direction}
      aria-label="Text box"
      placeholder="Type here"
      value={box.text}
      spellCheck
      onChange={(e) => patchText(id, { text: e.target.value })}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') finishTextEdit(true);
        if ((e.metaKey || e.ctrlKey) && ['b', 'i', 'u'].includes(e.key)) e.preventDefault();
      }}
      onBlur={(e) => {
        // Keep editing while she picks a font or colour from the toolbar.
        const to = e.relatedTarget;
        if (!(to instanceof Element && to.closest('[data-text-options]')) && document.hasFocus()) finishTextEdit(true);
      }}
      className="pointer-events-auto absolute m-0 block resize-none overflow-hidden border-0 bg-transparent p-0 outline-none placeholder:text-[#c9a9b6]"
      style={{
        left: box.x,
        top: box.y,
        width: box.width,
        height,
        fontFamily: family,
        fontSize: size,
        lineHeight: `${lineHeight}px`,
        color: box.color,
        textAlign: box.align,
        transform: `rotate(${box.rotation}rad)`,
        caretColor: '#C23F6B',
      }}
    />
  );
}

