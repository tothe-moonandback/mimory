import { AlignCenter, AlignLeft, AlignRight, Eye, EyeOff, Hand, LassoSelect, Shapes, Sparkles, Trash2, Type, WandSparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { FONTS, fontFor } from '../engine/textLayout';
import { hasTape } from '../engine/tape';
import { beautify, clearPage, peelTape, setTool } from '../state/actions';
import { currentPage, getState, updateSettings, useApp } from '../state/store';
import { styleText } from '../state/textEditing';
import type { InkTool, PageContent, ToolId, ToolSettings } from '../types';
import { ColorGrid, INK_COLORS, LASER_COLORS, MARKER_COLORS, Popover, Segmented, Slider, Swatch, TAPE_COLORS } from './ui';

const EMPTY: PageContent = { strokes: [], texts: [], stickers: [] };

/* ------------------------------ pens ------------------------------ */

/** Barrels hang from the top of the dock, nib down. The nib shows the loaded ink. */
const PENS: { id: ToolId; label: string; art: (ink: string) => ReactNode }[] = [
  {
    id: 'fountain',
    label: 'Fountain pen',
    art: (ink) => (
      <>
        <rect x="8" y="0" width="20" height="40" fill="#F3B3C6" />
        <rect x="11" y="0" width="4" height="40" fill="#fff" opacity=".55" />
        <rect x="7" y="36" width="22" height="6" rx="2" fill="#E9B44C" />
        <path d="M10 42h16l-2 9H12z" fill="#5A4A53" />
        <path d="M12 51h12c1 6-3 12-6 18-3-6-7-12-6-18z" fill="#F6DFA8" stroke="#D9A33A" strokeWidth="1" />
        <path d="M18 56v13" stroke="#B8862B" strokeWidth="1" />
        <circle cx="18" cy="56" r="1.6" fill="#B8862B" />
        <path d="M15.4 63.6c.8 1.9 1.7 3.5 2.6 5.4.9-1.9 1.8-3.5 2.6-5.400z" fill={ink} />
      </>
    ),
  },
  {
    id: 'ballpoint',
    label: 'Ballpoint pen',
    art: (ink) => (
      <>
        <rect x="10" y="0" width="16" height="46" fill="#CBBBF5" />
        <rect x="12.5" y="0" width="3" height="46" fill="#fff" opacity=".55" />
        <rect x="9" y="30" width="18" height="14" rx="4" fill="#A78BE4" />
        <path d="M11 46h14l-5 17h-4z" fill="#EFE9FB" stroke="#BBA9E6" strokeWidth="1" />
        <path d="M16.3 63h3.400l-.8 5.500a.9.9 0 0 1-1.8 0z" fill={ink} />
      </>
    ),
  },
  {
    id: 'highlighter',
    label: 'Highlighter',
    art: (ink) => (
      <>
        <rect x="6" y="0" width="24" height="42" fill={ink} opacity=".75" />
        <rect x="6" y="0" width="24" height="42" fill="#fff" opacity=".25" />
        <rect x="9" y="0" width="4" height="42" fill="#fff" opacity=".6" />
        <path d="M6 42h24l-4 11H10z" fill="#fff" stroke="#E8D6DE" strokeWidth="1" />
        <path d="M11.5 53h13v7l-13 7z" fill={ink} />
      </>
    ),
  },
  {
    id: 'eraser',
    label: 'Eraser',
    art: () => (
      <>
        <rect x="6" y="0" width="24" height="44" fill="#FFF3DE" />
        <rect x="6" y="28" width="24" height="5" fill="#F6C667" />
        <rect x="6" y="37" width="24" height="5" fill="#F6C667" />
        <path d="M6 44h24v13a9 9 0 0 1-9 9h-6a9 9 0 0 1-9-9z" fill="#F7A9BF" />
        <path d="M10.5 47v10" stroke="#fff" strokeWidth="3" strokeLinecap="round" opacity=".6" />
      </>
    ),
  },
];

/** A strip of washi tape with torn ends. */
const TapeIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
    <path d="M3 8h18l-1.5 2L21 12l-1.5 2L21 16H3l1.5-2L3 12l1.5-2z" />
    <path d="M9.5 8l-2 8M15 8l-2 8" />
  </svg>
);

const TOOLS: { id: ToolId; label: string; icon: ReactNode }[] = [
  { id: 'shape', label: 'Shapes', icon: <Shapes size={20} /> },
  { id: 'tape', label: 'Study tape', icon: <TapeIcon /> },
  { id: 'lasso', label: 'Lasso', icon: <LassoSelect size={20} /> },
  { id: 'text', label: 'Text', icon: <Type size={20} /> },
  { id: 'laser', label: 'Laser pointer', icon: <WandSparkles size={20} /> },
  { id: 'hand', label: 'Move page', icon: <Hand size={20} /> },
];

export function ToolDock() {
  const tool = useApp((s) => s.tool);
  const settings = useApp((s) => s.settings);
  const colorOf = (id: ToolId): string => (id === 'fountain' || id === 'ballpoint' || id === 'highlighter' ? settings[id].color : '#F7A9BF');
  return (
    <div role="toolbar" aria-label="Drawing tools" className="glass flex min-h-16 max-w-full flex-wrap items-stretch justify-center gap-x-2 rounded-3xl px-3">
      <div className="flex items-start">
        {PENS.map((pen) => {
          const on = pen.id === tool;
          return (
            <button
              key={pen.id}
              type="button"
              aria-label={pen.label}
              title={pen.label}
              aria-pressed={on}
              onClick={() => setTool(pen.id)}
              className="group relative h-16 w-11 [clip-path:inset(0_0_-14px_0)]"
            >
              <svg
                viewBox="0 0 36 72"
                className="absolute inset-x-1 top-0 w-9 drop-shadow-[0_3px_3px_rgb(120_70_90/0.22)] transition-transform duration-300 ease-spring group-active:scale-95"
                style={{ transform: `translateY(${on ? 0 : -24}px)` }}
              >
                {pen.art(colorOf(pen.id))}
              </svg>
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-0.5">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-label={t.label}
            title={t.label}
            aria-pressed={t.id === tool}
            onClick={() => setTool(t.id)}
            className={`grid size-10 place-items-center rounded-xl transition duration-200 ease-spring active:scale-95 ${t.id === tool ? 'bg-blush text-rose' : 'text-ink hover:bg-petal'}`}
          >
            {t.icon}
          </button>
        ))}
      </div>
      <span className="my-3 w-px bg-line max-[1000px]:hidden" />
      <div
        className="flex min-w-0 items-center gap-2 py-1.5 max-[700px]:flex-wrap max-[700px]:justify-center"
        data-text-options
        onMouseDown={(e) => {
          // Buttons here must not take focus from a text box that is being typed in.
          if (getState().editingTextId && !(e.target instanceof HTMLInputElement)) e.preventDefault();
        }}
      >
        <ToolOptions tool={tool} settings={settings} />
      </div>
    </div>
  );
}

/* ----------------------------- options ---------------------------- */

const SIZES: Record<InkTool | 'shape', [number, number, number, number]> = {
  fountain: [2, 3, 4.6, 12],
  ballpoint: [1.4, 2, 3.2, 8],
  highlighter: [13, 20, 28, 44],
  shape: [1.6, 2.4, 4, 10],
};

function ToolOptions({ tool, settings }: { tool: ToolId; settings: ToolSettings }) {
  switch (tool) {
    case 'fountain':
    case 'ballpoint':
    case 'highlighter':
    case 'shape':
      return <PenOptions tool={tool} settings={settings} />;
    case 'eraser':
      return <EraserOptions settings={settings} />;
    case 'tape':
      return <TapeOptions settings={settings} />;
    case 'laser':
      return (
        <>
          <div className="flex items-center">
            {LASER_COLORS.map((c) => (
              <Swatch key={c} color={c} selected={c === settings.laser.color} onClick={() => updateSettings({ laser: { color: c } })} />
            ))}
          </div>
          <p className="px-1 text-sm font-semibold text-ink-soft">Point at things. The trail fades and is never saved.</p>
        </>
      );
    case 'text':
      return <TextOptions settings={settings} />;
    case 'lasso':
      return (
        <>
          <p className="px-1 text-sm font-semibold text-ink-soft">Circle anything to select it.</p>
          <BeautifyButton />
        </>
      );
    case 'hand':
      return <p className="px-1 text-sm font-semibold text-ink-soft">Drag to move around the page.</p>;
  }
}

function TapeOptions({ settings }: { settings: ToolSettings }) {
  const { tape } = settings;
  const any = useApp((s) => hasTape(currentPage(s)?.content ?? EMPTY));
  const covering = useApp((s) => hasTape(currentPage(s)?.content ?? EMPTY, false));
  return (
    <>
      <div className="flex items-center">
        {TAPE_COLORS.map((c) => (
          <Swatch key={c} color={c} selected={c === tape.color} onClick={() => updateSettings({ tape: { ...tape, color: c } })} />
        ))}
      </div>
      <div className="flex items-center">
        {[20, 34, 60].map((size, i) => (
          <button
            key={size}
            type="button"
            aria-label={['Narrow tape', 'Medium tape', 'Wide tape'][i]}
            title={['Narrow', 'Medium', 'Wide'][i]}
            aria-pressed={size === tape.size}
            onClick={() => updateSettings({ tape: { ...tape, size } })}
            className={`grid size-9 place-items-center rounded-xl transition duration-200 ease-spring active:scale-95 ${size === tape.size ? 'bg-blush' : 'hover:bg-petal'}`}
          >
            <span className="w-5 rounded-xs" style={{ height: [5, 9, 15][i], background: tape.color }} />
          </button>
        ))}
      </div>
      {any ? (
        <button
          type="button"
          onClick={() => peelTape(currentPage()!.id, covering)}
          className="flex min-h-10 items-center gap-1.5 rounded-full bg-blush px-3.5 text-sm font-extrabold whitespace-nowrap text-rose-deep transition duration-200 ease-spring active:scale-95"
        >
          {covering ? <Eye size={17} /> : <EyeOff size={17} />}
          {covering ? 'Show all answers' : 'Hide all answers'}
        </button>
      ) : (
        <p className="px-1 text-sm font-semibold text-ink-soft">Drag over an answer to hide it. Tap the tape to peek.</p>
      )}
    </>
  );
}

function BeautifyButton() {
  const picked = useApp((s) => s.selection.strokeIds.length > 0);
  return (
    <button
      type="button"
      onClick={beautify}
      title={picked ? 'Straighten and align the selected handwriting' : 'Straighten and align all handwriting on this page'}
      className="flex min-h-10 items-center gap-1.5 rounded-full bg-[#fff3d6] px-3.5 text-sm font-extrabold whitespace-nowrap text-[#85540a] transition duration-200 ease-spring hover:bg-[#ffecc0] active:scale-95"
    >
      <Sparkles size={17} className="text-amber" />
      Beautify
    </button>
  );
}

function PenOptions({ tool, settings }: { tool: InkTool | 'shape'; settings: ToolSettings }) {
  const pen = settings[tool];
  const palette = tool === 'highlighter' ? MARKER_COLORS : INK_COLORS;
  const change = (patch: Partial<ToolSettings[typeof tool]>): void => updateSettings({ [tool]: { ...getState().settings[tool], ...patch } });
  const [small, medium, large, max] = SIZES[tool];
  const custom = !palette.includes(pen.color);
  return (
    <>
      <div className="flex items-center">
        {palette.slice(0, 5).map((c) => (
          <Swatch key={c} color={c} selected={c === pen.color} onClick={() => change({ color: c })} />
        ))}
        <Popover
          label="More colours"
          button={
            <span
              className="size-6 rounded-full border-2 border-white shadow"
              style={{ background: custom ? pen.color : 'conic-gradient(#f193b1, #fbbf24, #93e3bb, #92d0ff, #c9b5ff, #f193b1)' }}
            />
          }
        >
          {(close) => (
            <ColorGrid
              value={pen.color}
              onPick={(color) => {
                change({ color });
                close();
              }}
            />
          )}
        </Popover>
      </div>
      <div className="flex items-center">
        {[small, medium, large].map((size, i) => (
          <button
            key={size}
            type="button"
            aria-label={['Thin', 'Medium', 'Thick'][i]}
            title={['Thin', 'Medium', 'Thick'][i]}
            aria-pressed={size === pen.size}
            onClick={() => change({ size })}
            className={`grid size-9 place-items-center rounded-xl transition duration-200 ease-spring active:scale-95 ${size === pen.size ? 'bg-blush' : 'hover:bg-petal'}`}
          >
            <span className="w-5 rounded-full bg-ink" style={{ height: [2, 4, 7][i] }} />
          </button>
        ))}
        <Popover label="Pen settings" align="end" button={<span className="text-xs font-extrabold tabular-nums">{pen.size.toFixed(1)}</span>}>
          {() => (
            <div className="flex w-60 flex-col gap-3 p-1">
              <label className="text-sm font-bold">
                Thickness
                <Slider label="Thickness" min={tool === 'highlighter' ? 6 : 0.8} max={max} step={0.2} value={pen.size} onChange={(size) => change({ size })} className="w-full" />
              </label>
              {tool === 'fountain' && (
                <label className="text-sm font-bold">
                  Calligraphy nib
                  <Slider
                    label="Calligraphy nib"
                    min={0}
                    max={100}
                    value={Math.round(settings.fountain.flatness * 100)}
                    onChange={(v) => updateSettings({ fountain: { ...settings.fountain, flatness: v / 100 } })}
                    className="w-full"
                  />
                </label>
              )}
              {tool === 'highlighter' && (
                <Segmented
                  label="Tip"
                  value={settings.highlighter.tip}
                  options={[
                    { id: 'chisel', label: 'Chisel tip' },
                    { id: 'round', label: 'Round tip' },
                  ]}
                  onChange={(tip) => updateSettings({ highlighter: { ...settings.highlighter, tip } })}
                />
              )}
              <p className="text-sm text-ink-soft">
                {tool === 'highlighter' ? 'Hold still at the end for a perfectly straight highlight.' : 'Hold still at the end to snap a drawing into a shape.'}
              </p>
            </div>
          )}
        </Popover>
      </div>
      {tool !== 'shape' && tool !== 'highlighter' && <SmoothingSlider value={settings.smoothing} />}
      {tool !== 'shape' && tool !== 'highlighter' && <BeautifyButton />}
    </>
  );
}

function SmoothingSlider({ value }: { value: number }) {
  return (
    <div className="w-28" title="Smart Script: steadies your handwriting while you write">
      <div className="flex justify-between text-[11px] leading-none font-bold text-ink-soft">
        <span>Smoothing</span>
        <span className="tabular-nums">{value}%</span>
      </div>
      <Slider label="Smart Script smoothing" min={0} max={100} value={value} onChange={(smoothing) => updateSettings({ smoothing })} className="-mb-1.5 w-full" />
    </div>
  );
}

function EraserOptions({ settings }: { settings: ToolSettings }) {
  const { eraser } = settings;
  const pageIndex = useApp((s) => s.pageIndex);
  return (
    <>
      <Segmented
        label="Eraser mode"
        value={eraser.mode}
        options={[
          { id: 'stroke', label: 'Whole stroke' },
          { id: 'precision', label: 'Precision' },
        ]}
        onChange={(mode) => updateSettings({ eraser: { ...eraser, mode } })}
      />
      <div className="flex">
        {[12, 20, 36].map((size, i) => (
          <button
            key={size}
            type="button"
            aria-label={['Small eraser', 'Medium eraser', 'Large eraser'][i]}
            title={['Small', 'Medium', 'Large'][i]}
            aria-pressed={size === eraser.size}
            onClick={() => updateSettings({ eraser: { ...eraser, size } })}
            className={`grid size-10 place-items-center rounded-xl transition active:scale-95 ${size === eraser.size ? 'bg-blush' : 'hover:bg-petal'}`}
          >
            <span className="rounded-full border-2 border-ink-soft bg-white" style={{ width: [10, 15, 22][i], height: [10, 15, 22][i] }} />
          </button>
        ))}
      </div>
      <button type="button" onClick={() => clearPage(pageIndex)} className="flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-bold whitespace-nowrap transition hover:bg-petal active:scale-95">
        <Trash2 size={17} /> Clear page
      </button>
    </>
  );
}

function TextOptions({ settings }: { settings: ToolSettings }) {
  const { text } = settings;
  return (
    <>
      <Popover label="Font" align="start" button={<span className="px-3 text-lg whitespace-nowrap" style={{ fontFamily: fontFor(text.font).stack }}>{fontFor(text.font).label}</span>}>
        {(close) => (
          <ul className="grid w-72 grid-cols-2 gap-1">
            {FONTS.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  dir={f.script === 'arabic' ? 'rtl' : 'ltr'}
                  aria-label={f.label}
                  onClick={() => {
                    styleText({ font: f.id });
                    close();
                  }}
                  className={`min-h-12 w-full rounded-xl px-3 text-start text-lg transition active:scale-95 ${f.id === text.font ? 'bg-blush text-rose' : 'hover:bg-petal'}`}
                  style={{ fontFamily: f.stack }}
                >
                  {f.sample}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Popover>
      <div className="flex items-center rounded-xl bg-blush/60">
        <button type="button" aria-label="Smaller text" className="size-10 rounded-xl text-sm font-bold active:scale-95" onClick={() => styleText({ size: Math.max(10, Math.round(text.size) - 2) })}>
          A
        </button>
        <span className="w-6 text-center text-sm font-bold tabular-nums">{Math.round(text.size)}</span>
        <button type="button" aria-label="Larger text" className="size-10 rounded-xl text-xl font-bold active:scale-95" onClick={() => styleText({ size: Math.min(120, Math.round(text.size) + 2) })}>
          A
        </button>
      </div>
      <Popover label="Text colour" button={<span className="size-6 rounded-full border-2 border-white shadow" style={{ background: text.color }} />}>
        {(close) => (
          <ColorGrid
            value={text.color}
            onPick={(color) => {
              styleText({ color });
              close();
            }}
          />
        )}
      </Popover>
      <Segmented
        label="Alignment"
        value={text.align}
        options={[
          { id: 'start', label: <AlignLeft size={17} />, name: 'Align to start' },
          { id: 'center', label: <AlignCenter size={17} />, name: 'Centre' },
          { id: 'end', label: <AlignRight size={17} />, name: 'Align to end' },
        ]}
        onChange={(align) => styleText({ align })}
      />
    </>
  );
}
