/** Everything lives in IndexedDB, so the app works the same with or without a network. */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Asset, Folder, ID, Notebook, Page, RecordKind, Tombstone } from '../types';

interface NotesSchema extends DBSchema {
  folders: { key: ID; value: Folder };
  notebooks: { key: ID; value: Notebook };
  pages: { key: ID; value: Page; indexes: { notebook: ID } };
  assets: { key: ID; value: Asset };
  tombstones: { key: ID; value: Tombstone };
  meta: { key: string; value: unknown };
}

const NAME = 'mariams-notes';
/** How many pages the sample notebook starts with. */
export const WELCOME_PAGES = 3;
let connection: Promise<IDBPDatabase<NotesSchema>> | null = null;

function db(): Promise<IDBPDatabase<NotesSchema>> {
  connection ??= openDB<NotesSchema>(NAME, 1, {
    upgrade(database) {
      database.createObjectStore('folders', { keyPath: 'id' });
      database.createObjectStore('notebooks', { keyPath: 'id' });
      database.createObjectStore('pages', { keyPath: 'id' }).createIndex('notebook', 'notebookId');
      database.createObjectStore('assets', { keyPath: 'id' });
      database.createObjectStore('tombstones', { keyPath: 'id' });
      database.createObjectStore('meta');
    },
    // iPadOS closes idle connections of a backgrounded web app; reconnect on the next call.
    terminated() {
      connection = null;
    },
  }).catch((error: unknown) => {
    connection = null;
    throw error;
  });
  return connection;
}

type Stored = { folders: Folder; notebooks: Notebook; pages: Page; assets: Asset };

export const getAll = async <K extends 'folders' | 'notebooks'>(kind: K): Promise<Stored[K][]> =>
  (await (await db()).getAll(kind)) as Stored[K][];

export async function getRecord<K extends RecordKind>(kind: K, id: ID): Promise<Stored[K] | undefined> {
  return (await (await db()).get(kind, id)) as Stored[K] | undefined;
}

export async function putRecord<K extends RecordKind>(kind: K, value: Stored[K]): Promise<void> {
  await (await db()).put(kind, value);
}

export const putFolder = (folder: Folder): Promise<void> => putRecord('folders', folder);
export const putNotebook = (notebook: Notebook): Promise<void> => putRecord('notebooks', notebook);

/** Saves several pages in one transaction: all of them are stored, or none are. */
export async function putPages(pages: readonly Page[]): Promise<void> {
  const tx = (await db()).transaction('pages', 'readwrite');
  await Promise.all([...pages.map((p) => tx.store.put(p)), tx.done]);
}

/** The notebook's pages in reading order. */
export async function getPages(notebook: Notebook): Promise<Page[]> {
  const pages = await (await db()).getAllFromIndex('pages', 'notebook', notebook.id);
  const order = new Map(notebook.pageIds.map((id, i) => [id, i]));
  // Pages missing from the order were added on another device; keep them, at the end.
  const rank = (p: Page): number => order.get(p.id) ?? order.size + p.updatedAt;
  return pages.sort((a, b) => rank(a) - rank(b));
}

export async function getPage(id: ID): Promise<Page | undefined> {
  return (await db()).get('pages', id);
}

export async function getAsset(id: ID): Promise<Asset | undefined> {
  return (await db()).get('assets', id);
}

export const putAsset = (asset: Asset): Promise<void> => putRecord('assets', asset);

/** Uploaded images, newest first. */
export async function getImageAssets(): Promise<Asset[]> {
  const assets = await (await db()).getAll('assets');
  return assets.filter((a) => a.kind === 'image').sort((a, b) => b.createdAt - a.createdAt);
}

/** Is an uploaded picture placed on any page? */
export async function isAssetUsed(id: ID): Promise<boolean> {
  let cursor = await (await db()).transaction('pages').store.openCursor();
  while (cursor) {
    if (cursor.value.content.stickers.some((s) => s.source === `asset:${id}`)) return true;
    cursor = await cursor.continue();
  }
  return false;
}

/** Where the words of an imported PDF are kept for searching. Only on this device. */
export const pdfTextKey = (assetId: ID): string => `pdf-text:${assetId}`;

/** Deletes records, leaving a marker so other devices delete them too. */
export async function removeRecords(kind: RecordKind, ids: readonly ID[], deletedAt = Date.now()): Promise<void> {
  const tx = (await db()).transaction([kind, 'tombstones', 'meta'], 'readwrite');
  await Promise.all([
    ...ids.map((id) => tx.objectStore(kind).delete(id)),
    ...ids.map((id) => tx.objectStore('tombstones').put({ id, kind, deletedAt })),
    ...(kind === 'assets' ? ids.map((id) => tx.objectStore('meta').delete(pdfTextKey(id))) : []),
    tx.done,
  ]);
}

export async function restoreTombstone(id: ID): Promise<void> {
  await (await db()).delete('tombstones', id);
}

export async function removeNotebook(id: ID): Promise<void> {
  const database = await db();
  const pages = await database.getAllFromIndex('pages', 'notebook', id);
  await removeRecords('pages', pages.map((p) => p.id));
  await removeRecords('notebooks', [id]);
  // An imported PDF is stored once per notebook; drop it when nothing else shows it.
  const pdfs = new Set(pages.flatMap((p) => (p.pdf ? [p.pdf.assetId] : [])));
  if (pdfs.size === 0) return;
  for (const page of await database.getAll('pages')) if (page.pdf) pdfs.delete(page.pdf.assetId);
  if (pdfs.size > 0) await removeRecords('assets', [...pdfs]);
}

/**
 * Removes the sample notebook if nothing was written in it. No deletion marker is left,
 * because this only tidies up a new device.
 */
export async function dropUntouchedWelcome(): Promise<void> {
  const id = await getMeta<ID | boolean>('seeded');
  if (typeof id !== 'string') return;
  const database = await db();
  const [notebook, pages] = await Promise.all([database.get('notebooks', id), database.getAllFromIndex('pages', 'notebook', id)]);
  if (!notebook || pages.length !== WELCOME_PAGES || pages.some((p) => p.updatedAt !== notebook.createdAt)) return;
  const tx = database.transaction(['notebooks', 'pages'], 'readwrite');
  await Promise.all([tx.objectStore('notebooks').delete(id), ...pages.map((p) => tx.objectStore('pages').delete(p.id)), tx.done]);
}

export interface IndexEntry {
  kind: RecordKind;
  id: ID;
  updatedAt: number;
  deleted: boolean;
}

/** Every record and deletion with its timestamp, without loading page contents all at once. */
export async function localIndex(): Promise<IndexEntry[]> {
  const database = await db();
  const out: IndexEntry[] = [];
  for (const kind of ['folders', 'notebooks', 'pages', 'assets'] as const) {
    let cursor = await database.transaction(kind).store.openCursor();
    while (cursor) {
      const value = cursor.value;
      out.push({ kind, id: value.id, updatedAt: 'updatedAt' in value ? value.updatedAt : value.createdAt, deleted: false });
      cursor = await cursor.continue();
    }
  }
  for (const t of await database.getAll('tombstones')) out.push({ kind: t.kind, id: t.id, updatedAt: t.deletedAt, deleted: true });
  return out;
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get('meta', key)) as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await (await db()).put('meta', value, key);
}
