import { ImagePlus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { STICKER_GROUPS, STICKERS, StickerView, type StickerGroup } from '../assets/stickers';
import { placeBuiltIn, placeSticker, removeUpload, uploadImage } from '../state/actions';
import { setState } from '../state/store';
import { getImageAssets } from '../storage/db';
import { Button, IconButton } from './ui';

type Tab = StickerGroup | 'mine';

export function StickersDrawer() {
  const [tab, setTab] = useState<Tab>('bows');
  const picker = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState(0);
  const washi = tab === 'washi';
  return (
    <aside aria-label="Stickers" className="slide-right glass absolute top-(--chrome) right-2 bottom-2 z-30 flex w-80 max-w-[calc(100vw-1rem)] flex-col rounded-3xl">
      <div className="flex items-center justify-between pt-2 pr-2 pl-5">
        <h2 className="font-display text-lg font-bold">Stickers</h2>
        <IconButton label="Close stickers" onClick={() => setState({ stickersOpen: false })}>
          <X size={18} />
        </IconButton>
      </div>
      <div role="tablist" aria-label="Sticker collections" className="flex flex-wrap gap-1.5 px-4 py-2">
        {[...STICKER_GROUPS, { id: 'mine' as const, label: 'My pictures' }].map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={g.id === tab}
            onClick={() => setTab(g.id)}
            className={`min-h-9 rounded-full px-3 text-[13px] font-bold transition duration-200 ease-spring active:scale-95 ${g.id === tab ? 'bg-rose text-white' : 'bg-blush/70 text-ink'}`}
          >
            {g.label}
          </button>
        ))}
      </div>
      <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-2">
        {tab === 'mine' ? (
          <Uploads version={version} onChange={() => setVersion((v) => v + 1)} />
        ) : (
          <div className={washi ? 'space-y-3' : `grid gap-2 ${tab === 'badges' ? 'grid-cols-2' : 'grid-cols-3'}`}>
            {STICKERS.filter((s) => s.group === tab).map((s) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Add ${s.name}`}
                title={s.name}
                onClick={() => placeBuiltIn(s.id)}
                className={`grid w-full place-items-center rounded-2xl p-2 transition duration-200 ease-spring hover:bg-petal active:scale-90 ${washi ? 'h-14' : 'h-24'}`}
              >
                <StickerView sticker={s} className="max-h-full w-full overflow-visible" />
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="p-3">
        <Button className="w-full" onClick={() => picker.current?.click()}>
          <ImagePlus size={18} /> Add your own picture
        </Button>
        <input
          ref={picker}
          type="file"
          accept="image/*"
          className="hidden"
          aria-label="Add your own picture"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) {
              void uploadImage(file).then(() => {
                setTab('mine');
                setVersion((v) => v + 1);
              });
            }
          }}
        />
      </div>
    </aside>
  );
}

interface Upload {
  id: string;
  name: string;
  url: string;
  width: number;
  height: number;
}

function Uploads({ version, onChange }: { version: number; onChange: () => void }) {
  const [items, setItems] = useState<Upload[] | null>(null);
  useEffect(() => {
    let urls: string[] = [];
    let gone = false;
    void getImageAssets().then((assets) => {
      if (gone) return;
      const next = assets.map((a) => ({ id: a.id, name: a.name, width: a.width ?? 300, height: a.height ?? 300, url: URL.createObjectURL(new Blob([a.data], { type: a.mime })) }));
      urls = next.map((n) => n.url);
      setItems(next);
    });
    return () => {
      gone = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [version]);
  if (!items) return null;
  if (items.length === 0) {
    return <p className="px-2 py-8 text-center text-sm text-ink-soft">Pictures you add are kept here, so you can use them again on any page.</p>;
  }
  return (
    <div className="grid grid-cols-3 gap-2">
      {items.map((item) => (
        <div key={item.id} className="relative">
          <button
            type="button"
            aria-label={`Add ${item.name}`}
            onClick={() => {
              const fit = Math.min(1, 320 / Math.max(item.width, item.height));
              placeSticker(`asset:${item.id}`, item.width * fit, item.height * fit);
            }}
            className="grid h-24 w-full place-items-center rounded-2xl p-1.5 transition duration-200 ease-spring hover:bg-petal active:scale-90"
          >
            <img src={item.url} alt="" draggable={false} className="max-h-full max-w-full rounded-lg object-contain" />
          </button>
          <button
            type="button"
            aria-label={`Delete ${item.name}`}
            onClick={() => void removeUpload(item.id).then(onChange)}
            className="absolute -top-1 -right-1 grid size-7 place-items-center rounded-full border border-line bg-white text-ink-soft shadow-sm active:scale-90"
          >
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
