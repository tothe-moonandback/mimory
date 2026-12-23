/**
 * Optional cloud sync. Without VITE_FIREBASE_* values nothing here runs and the Firebase
 * SDK is never downloaded. Merging is last-write-wins per record: each folder, notebook,
 * page and file is its own record, so edits to different pages never collide.
 */
import type { Asset, ID, RecordKind } from '../types';
import { getMeta, getRecord, localIndex, putRecord, removeRecords, restoreTombstone, setMeta, type IndexEntry } from './db';

export interface RemoteEntry extends IndexEntry {
  /** How many pieces the payload is split into. */
  chunks: number;
}

/** What the merge needs from a backend. Firestore implements it below; tests use memory. */
export interface RemoteStore {
  list(): Promise<RemoteEntry[]>;
  read(entry: RemoteEntry): Promise<string>;
  write(entry: IndexEntry, payload: string | null): Promise<void>;
}

const keyOf = (e: { kind: RecordKind; id: ID }): string => `${e.kind}_${e.id}`;

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function fromBase64(text: string): ArrayBuffer {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function encodeRecord(kind: RecordKind, value: object): string {
  if (kind !== 'assets') return JSON.stringify(value);
  const asset = value as Asset;
  return JSON.stringify({ ...asset, data: toBase64(asset.data) });
}

export function decodeRecord(kind: RecordKind, payload: string): object {
  const value = JSON.parse(payload) as Record<string, unknown>;
  return kind === 'assets' ? { ...value, data: fromBase64(value.data as string) } : value;
}

export interface SyncResult {
  pushed: number;
  pulled: number;
  /** Ids of local records that another device changed or deleted. */
  changed: ID[];
}

/** Two-way merge. The newer side of every record wins; a deletion counts as an edit. */
export async function mergeWith(remote: RemoteStore): Promise<SyncResult> {
  const [local, cloud] = await Promise.all([localIndex(), remote.list()]);
  const localByKey = new Map(local.map((e) => [keyOf(e), e]));
  const cloudByKey = new Map(cloud.map((e) => [keyOf(e), e]));
  const result: SyncResult = { pushed: 0, pulled: 0, changed: [] };

  // Files first, so a page never arrives before the PDF or picture it shows.
  const rank: Record<RecordKind, number> = { assets: 0, pages: 1, notebooks: 2, folders: 3 };
  const byRank = (a: IndexEntry, b: IndexEntry): number => rank[a.kind] - rank[b.kind];

  for (const entry of [...cloud].sort(byRank)) {
    const mine = localByKey.get(keyOf(entry));
    if (mine && mine.updatedAt >= entry.updatedAt) continue;
    if (entry.deleted) {
      await removeRecords(entry.kind, [entry.id], entry.updatedAt);
      if (!mine) continue;
    } else {
      const value = decodeRecord(entry.kind, await remote.read(entry));
      await putRecord(entry.kind, value as never);
      if (mine?.deleted) await restoreTombstone(entry.id);
    }
    result.pulled++;
    result.changed.push(entry.id);
  }
  for (const entry of [...local].sort(byRank)) {
    const theirs = cloudByKey.get(keyOf(entry));
    if (theirs ? theirs.updatedAt >= entry.updatedAt : entry.deleted) continue;
    const value = entry.deleted ? null : await getRecord(entry.kind, entry.id);
    if (value === undefined) continue;
    await remote.write(entry, value && encodeRecord(entry.kind, value));
    result.pushed++;
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Firestore                                                           */
/* ------------------------------------------------------------------ */

const env = import.meta.env;
const config = {
  apiKey: env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: env.VITE_FIREBASE_APP_ID as string | undefined,
};

/** True when the build has a Firebase project. Otherwise notes stay on this device. */
export const syncConfigured = Boolean(config.apiKey && config.projectId && config.appId);

/** Firestore documents hold at most 1 MiB; Arabic text takes up to 3 bytes a character. */
const CHUNK = 320_000;

async function firestoreStore(code: string): Promise<RemoteStore> {
  const [{ initializeApp, getApps }, { getAuth, signInAnonymously }, fs] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
    import('firebase/firestore'),
  ]);
  const app = getApps()[0] ?? initializeApp(config);
  await signInAnonymously(getAuth(app));
  const store = fs.getFirestore(app);
  const index = fs.collection(store, 'vaults', code, 'index');
  const chunk = (key: string, i: number) => fs.doc(store, 'vaults', code, 'chunks', `${key}_${i}`);
  return {
    async list() {
      const snapshot = await fs.getDocs(index);
      return snapshot.docs.map((d) => d.data() as RemoteEntry);
    },
    async read(entry) {
      const parts = await Promise.all(
        Array.from({ length: entry.chunks }, async (_, i) => {
          const part = await fs.getDoc(chunk(keyOf(entry), i));
          const data = part.data() as { body: string; updatedAt: number } | undefined;
          // A piece from another version means someone is mid-upload; the next sync gets it.
          if (!data || data.updatedAt !== entry.updatedAt) throw new Error('Another device is still uploading. Try again shortly.');
          return data.body;
        }),
      );
      return parts.join('');
    },
    async write(entry, payload) {
      const key = keyOf(entry);
      const chunks = payload === null ? 0 : Math.max(1, Math.ceil(payload.length / CHUNK));
      for (let i = 0; i < chunks; i++) {
        await fs.setDoc(chunk(key, i), { body: payload!.slice(i * CHUNK, (i + 1) * CHUNK), updatedAt: entry.updatedAt });
      }
      const { kind, id, updatedAt, deleted } = entry;
      // The index entry is written last, so readers only ever see complete records.
      await fs.setDoc(fs.doc(index, key), { kind, id, updatedAt, deleted, chunks });
    },
  };
}

/** The private code that links devices. Anyone who has it can read the notes. */
export async function getSyncCode(): Promise<string> {
  let code = await getMeta<string>('syncCode');
  if (!code) {
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    code = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    await setMeta('syncCode', code);
  }
  return code;
}

export const isSyncCode = (code: string): boolean => /^[a-z0-9]{20,40}$/.test(code);

export async function setSyncCode(code: string): Promise<void> {
  await setMeta('syncCode', code);
}

let running: Promise<SyncResult> | null = null;

/** Syncs once. Calls made while a sync is running share its result. */
export function syncNow(): Promise<SyncResult> {
  running ??= (async () => mergeWith(await firestoreStore(await getSyncCode())))().finally(() => {
    running = null;
  });
  return running;
}
