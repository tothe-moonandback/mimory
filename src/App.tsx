import { CircleAlert, LoaderCircle, Sparkles, X } from 'lucide-react';
import { useEffect } from 'react';
import { StickerView, stickerById } from './assets/stickers';
import { Library } from './components/Library';
import { Modals } from './components/Modals';
import { Workspace } from './components/Workspace';
import { Button } from './components/ui';
import { boot } from './state/actions';
import { dismissToast, useApp } from './state/store';

let started = false;

export function App() {
  const ready = useApp((s) => s.ready);
  const bootError = useApp((s) => s.bootError);
  const open = useApp((s) => s.notebookId !== null);
  useEffect(() => {
    if (started) return;
    started = true;
    void boot();
  }, []);

  if (bootError) {
    return (
      <main className="grid h-full place-items-center p-8 text-center">
        <div className="max-w-md">
          <StickerView sticker={stickerById('moon')!} className="mx-auto h-24 w-24" />
          <h1 className="mt-4 font-display text-2xl font-bold">Your notes couldn’t be opened</h1>
          <p className="mt-2 text-ink-soft">This browser is blocking storage. Turn off private browsing, then open the app again. ({bootError})</p>
          <Button tone="primary" className="mt-6" onClick={() => location.reload()}>
            Try again
          </Button>
        </div>
      </main>
    );
  }
  return (
    <>
      {ready && (open ? <Workspace /> : <Library />)}
      <Modals />
      <Busy />
      <Toasts />
    </>
  );
}

function Busy() {
  const busy = useApp((s) => s.busy);
  if (!busy) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#4a2e3c]/20">
      <p role="status" className="pop glass flex items-center gap-3 rounded-2xl px-6 py-4 font-bold">
        <LoaderCircle size={22} className="animate-spin text-rose" />
        {busy}
      </p>
    </div>
  );
}

function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[max(20px,env(safe-area-inset-bottom))] z-60 flex flex-col items-center gap-2 px-20">
      {toasts.map((t) => (
        <div key={t.id} className="pop glass pointer-events-auto flex max-w-xl items-center gap-3 rounded-2xl bg-white/95 py-1.5 pr-1.5 pl-4 text-[15px] font-semibold">
          {t.tone === 'error' ? <CircleAlert size={19} className="shrink-0 text-[#b3344a]" /> : <Sparkles size={18} className="shrink-0 text-amber" />}
          <span className="py-1.5">{t.message}</span>
          {t.action && (
            <button
              type="button"
              onClick={() => {
                dismissToast(t.id);
                t.action!.run();
              }}
              className="min-h-10 rounded-xl px-3 font-extrabold whitespace-nowrap text-rose transition hover:bg-petal active:scale-95"
            >
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="Dismiss" onClick={() => dismissToast(t.id)} className="grid size-9 shrink-0 place-items-center rounded-xl text-ink-soft hover:bg-petal">
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
