import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemoteEntry, RemoteStore } from '../src/storage/firebaseSync';
import type { Asset, Notebook, Page } from '../src/types';

/** Stands in for Firestore. */
class MemoryRemote implements RemoteStore {
  index = new Map<string, RemoteEntry>();
  bodies = new Map<string, string>();
  async list() {
    return [...this.index.values()];
  }
  async read(e: RemoteEntry) {
    return this.bodies.get(`${e.kind}_${e.id}`)!;
  }
  async write(e: Omit<RemoteEntry, 'chunks'>, payload: string | null) {
    this.index.set(`${e.kind}_${e.id}`, { ...e, chunks: payload === null ? 0 : 1 });
    if (payload !== null) this.bodies.set(`${e.kind}_${e.id}`, payload);
  }
}

/** A separate device: its own database and its own copy of the storage modules. */
async function device() {
  const factory = new IDBFactory();
  vi.resetModules();
  const db = await import('../src/storage/db');
  const sync = await import('../src/storage/firebaseSync');
  const use = () => {
    globalThis.indexedDB = factory;
  };
  use();
  await db.getAll('folders');
  return { db, merge: (r: RemoteStore) => (use(), sync.mergeWith(r)) };
}

const page = (id: string, updatedAt: number, template: Page['template'] = 'wide'): Page => ({
  id, notebookId: 'n', width: 794, height: 1123, template, tint: '#FFFDF7', updatedAt,
  content: { strokes: [{ id: 's', tool: 'fountain', color: '#332B30', size: 3, points: [{ x: 1, y: 2, p: 0.5 }] }], texts: [], stickers: [] },
});
const notebook = (pageIds: string[], updatedAt: number): Notebook => ({
  id: 'n', title: 'أحياء', folderId: null, cover: 'sun', color: '#fff', favorite: false, pageIds, lastPage: 0, template: 'wide', tint: '#FFFDF7', createdAt: 1, updatedAt,
});

describe('cloud sync merge', () => {
  let remote: MemoryRemote;
  let a: Awaited<ReturnType<typeof device>>;
  let b: Awaited<ReturnType<typeof device>>;
  beforeEach(async () => {
    remote = new MemoryRemote();
    a = await device();
    b = await device();
  });

  it('copies notebooks, pages and files to a second device, byte for byte', async () => {
    const data = Uint8Array.from({ length: 70_000 }, (_, i) => i % 256).buffer;
    const asset: Asset = { id: 'pdf', kind: 'pdf', name: 'x.pdf', mime: 'application/pdf', data, createdAt: 5 };
    await a.db.putAsset(asset);
    await a.db.putPages([page('p1', 10)]);
    await a.db.putNotebook(notebook(['p1'], 10));
    expect((await a.merge(remote)).pushed).toBe(3);
    expect((await b.merge(remote)).pulled).toBe(3);
    expect(await b.db.getPage('p1')).toEqual(page('p1', 10));
    expect(new Uint8Array((await b.db.getAsset('pdf'))!.data)).toEqual(new Uint8Array(data));
    expect(await b.merge(remote)).toEqual({ pushed: 0, pulled: 0, changed: [] });
  });

  it('keeps edits to different pages, and the newer edit of the same page', async () => {
    await a.db.putPages([page('p1', 10), page('p2', 10)]);
    await a.merge(remote);
    await b.merge(remote);
    await a.db.putPages([page('p1', 20, 'grid')]);
    await b.db.putPages([page('p1', 30, 'dots'), page('p2', 30, 'cornell')]);
    await a.merge(remote);
    await b.merge(remote);
    await a.merge(remote);
    for (const d of [a, b]) {
      expect((await d.db.getPage('p1'))!.template).toBe('dots');
      expect((await d.db.getPage('p2'))!.template).toBe('cornell');
    }
  });

  it('spreads deletions, unless the page was edited afterwards', async () => {
    await a.db.putPages([page('p1', 10), page('p2', 10)]);
    await a.merge(remote);
    await b.merge(remote);
    await a.db.removeRecords('pages', ['p1', 'p2'], 20);
    await b.db.putPages([page('p2', 30)]);
    await a.merge(remote);
    expect((await b.merge(remote)).changed).toEqual(['p1']);
    await a.merge(remote);
    expect(await b.db.getPage('p1')).toBeUndefined();
    expect(await a.db.getPage('p2')).toBeDefined();
  });

  it('shows pages added on both devices at once', async () => {
    await a.db.putPages([page('p1', 10), page('p2', 12), page('p3', 14)]);
    expect((await a.db.getPages(notebook(['p2', 'p1'], 10))).map((p) => p.id)).toEqual(['p2', 'p1', 'p3']);
  });

  it('removes the sample notebook from a new device only while nothing was written in it', async () => {
    const leftAfter = async (edited: boolean) => {
      const { db } = await device();
      await db.putPages(['w1', 'w2', 'w3'].map((id, i) => ({ ...page(id, edited && i === 0 ? 99 : 7), notebookId: 'w' })));
      await db.putNotebook({ ...notebook(['w1', 'w2', 'w3'], 50), id: 'w', createdAt: 7 });
      await db.setMeta('seeded', 'w');
      await db.dropUntouchedWelcome();
      return (await db.localIndex()).length;
    };
    expect(await leftAfter(false)).toBe(0);
    expect(await leftAfter(true)).toBe(4);
  });
});
