import { X } from 'lucide-react';
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

const press = 'transition duration-200 ease-spring active:scale-95 disabled:opacity-40 disabled:active:scale-100';

export const TAPE_COLORS = ['#F2A7BE', '#C3B1F1', '#F3C766', '#A9CBA4', '#9DB9E8'];
export const LASER_COLORS = ['#F0284A', '#12A150', '#2F6BFF'];

export function Button({ tone = 'plain', className = '', ...props }: ButtonProps & { tone?: 'primary' | 'plain' | 'danger' }) {
  const tones = {
    primary: 'bg-rose text-white hover:bg-rose-deep',
    plain: 'bg-white text-ink border border-line hover:bg-petal',
    danger: 'bg-white text-[#a8283b] border border-[#f1c4cb] hover:bg-[#fff0f1]',
  };
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 text-[15px] font-bold ${press} ${tones[tone]} ${className}`}
      {...props}
    />
  );
}

export function IconButton({ label, active = false, className = '', ...props }: ButtonProps & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      className={`grid size-10 shrink-0 place-items-center rounded-xl ${press} ${active ? 'bg-blush text-rose' : 'text-ink hover:bg-petal'} ${className}`}
      {...props}
    />
  );
}

/** Modal built on the native dialog element, which traps focus and closes with Escape. */
export function Dialog({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={`m-auto w-[calc(100vw-2rem)] ${wide ? 'max-w-[680px]' : 'max-w-[460px]'} overflow-visible bg-transparent p-0`}
    >
      <div className="flex max-h-[calc(100dvh-3rem)] flex-col rounded-3xl border border-line bg-cream shadow-float">
        <header className="flex items-center justify-between gap-4 pt-4 pr-3 pl-6">
          <h2 className="font-display text-xl font-bold">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <X size={20} />
          </IconButton>
        </header>
        <div className="overflow-y-auto overscroll-contain px-6 pt-3 pb-6">{children}</div>
      </div>
    </dialog>
  );
}

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: ReactNode; name?: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-xl bg-blush/70 p-1">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          aria-label={o.name}
          title={o.name}
          onClick={() => onChange(o.id)}
          className={`min-h-8 flex-1 rounded-lg px-3 text-sm font-bold whitespace-nowrap transition ${o.id === value ? 'bg-white text-rose shadow-sm' : 'text-ink-soft'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange, className = '' }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; className?: string }) {
  return (
    <input
      type="range"
      aria-label={label}
      className={`slider ${className}`}
      min={min}
      max={max}
      step={step}
      value={value}
      style={{ '--fill': `${((value - min) / (max - min)) * 100}%` } as CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-2">
      <span>
        <span className="block font-bold">{label}</span>
        <span className="block text-sm text-ink-soft">{hint}</span>
      </span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="relative h-7 w-12 shrink-0 rounded-full bg-[#e6d5dd] transition peer-checked:bg-rose peer-focus-visible:outline-2 peer-focus-visible:outline-[#e58bab] after:absolute after:top-1 after:left-1 after:size-5 after:rounded-full after:bg-white after:shadow after:transition after:duration-200 after:ease-spring peer-checked:after:translate-x-5" />
    </label>
  );
}

/** Button that opens a small panel beneath it. */
export function Popover({ label, button, children, align = 'center', className = '' }: { label: string; button: ReactNode; children: (close: () => void) => ReactNode; align?: 'start' | 'center' | 'end'; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const side = { start: 'left-0', center: 'left-1/2 -translate-x-1/2', end: 'right-0' }[align];
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`grid min-h-10 min-w-10 place-items-center rounded-xl ${press} ${open ? 'bg-blush' : 'hover:bg-petal'} ${className}`}
      >
        {button}
      </button>
      {open && (
        <div className={`absolute top-[calc(100%+10px)] z-50 ${side}`}>
          <div className="pop glass rounded-2xl bg-white/95 p-3">{children(() => setOpen(false))}</div>
        </div>
      )}
    </div>
  );
}

export const INK_COLORS = ['#332B30', '#C23F6B', '#7C5CC4', '#2F6DB5', '#2F8A68', '#D9820B'];
export const MARKER_COLORS = ['#FFD84D', '#FF9EC4', '#C9B5FF', '#93E3BB', '#92D0FF', '#FFB98A'];
export const MORE_COLORS = [
  '#332B30', '#6B5B64', '#A8949E', '#D8C8D0', '#FFFFFF', '#7A4B2E',
  '#8E2F3B', '#C23F6B', '#E8789C', '#F6A9C0', '#D9820B', '#F4B740',
  '#2F6DB5', '#5FA8E0', '#2F8A68', '#7DBE8B', '#7C5CC4', '#B79CF0',
];

export function Swatch({ color, selected, onClick, size = 26 }: { color: string; selected: boolean; onClick: () => void; size?: number }) {
  return (
    <button
      type="button"
      aria-label={`Colour ${color}`}
      aria-pressed={selected}
      onClick={onClick}
      className={`grid size-8 shrink-0 place-items-center rounded-full ${press}`}
    >
      <span
        className="block rounded-full border border-black/10 transition-all duration-200 ease-spring"
        style={{ width: selected ? size : size - 4, height: selected ? size : size - 4, background: color, boxShadow: selected ? `0 0 0 2.5px #fff, 0 0 0 4.5px ${color === '#FFFFFF' ? '#D8C8D0' : color}` : 'none' }}
      />
    </button>
  );
}

export function ColorGrid({ value, onPick }: { value: string; onPick: (color: string) => void }) {
  const custom = useRef<HTMLInputElement>(null);
  const pick = useRef(onPick);
  useEffect(() => {
    pick.current = onPick;
  });
  // The native `change` event fires once, when the picker closes. React's onChange fires for
  // every colour passed over, which would fill the undo history.
  useEffect(() => {
    const input = custom.current!;
    const done = (): void => pick.current(input.value.toUpperCase());
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  }, []);
  return (
    <div className="w-52">
      <div className="grid grid-cols-6 gap-1">
        {MORE_COLORS.map((c) => (
          <Swatch key={c} color={c} selected={c.toLowerCase() === value.toLowerCase()} onClick={() => onPick(c)} size={24} />
        ))}
      </div>
      <label className="mt-2 flex min-h-10 cursor-pointer items-center justify-between rounded-xl bg-petal px-3 text-sm font-bold">
        Custom colour
        <input ref={custom} type="color" className="h-7 w-10 cursor-pointer border-0 bg-transparent p-0" defaultValue={value} />
      </label>
    </div>
  );
}
