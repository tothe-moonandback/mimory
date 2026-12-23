/**
 * Optional account that keeps a copy of the notes in the cloud. Without VITE_FIREBASE_* values nothing here runs and the Firebase
 * SDK is never downloaded. Merging is last-write-wins per record: each folder, notebook,
 * page and file is its own record, so edits to different pages never collide.
 */
import type { Asset, ID, RecordKind } from '../types';
import { dropUntouchedWelcome, getMeta, getRecord, localIndex, putRecord, removeRecords, restoreTombstone, setMeta, type IndexEntry } from './db';

export interface RemoteEntry extends IndexEntry {
  /** How many pieces the payload is split into. */
  chunks: number;
}

/** What the merge needs from a backend. Firestore implements it below; tests use memory. */
export interface RemoteStore {
  list(): Promise<RemoteEntry[]>;
  read(entry: RemoteEntry): Promise<string>;
  /** Stores a record, or with no payload marks it deleted. `oldChunks` is the size of the copy it replaces. */
  write(entry: IndexEntry, payload: string | null, oldChunks: number): Promise<void>;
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
    await remote.write(entry, value && encodeRecord(entry.kind, value), theirs?.chunks ?? 0);
    result.pushed++;
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Firebase                                                            */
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

export interface Account {
  uid: ID;
  email: string;
}

async function connect() {
  const [{ initializeApp }, sdk] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
  const app = initializeApp(config);
  const auth = sdk.initializeAuth(app, { persistence: [sdk.indexedDBLocalPersistence, sdk.browserLocalPersistence] });
  await auth.authStateReady();
  return { app, auth, sdk };
}
let connection: ReturnType<typeof connect> | null = null;

function firebase(): ReturnType<typeof connect> {
  connection ??= connect().catch((error: unknown) => {
    connection = null;
    throw error;
  });
  return connection;
}

/** The account in use, remembered here so the app can start without a network. */
export const savedAccount = (): Promise<Account | undefined> => getMeta<Account>('account');

/** Whose notes these are. Stays set after signing out. */
export const notesOwner = (): Promise<Account | undefined> => getMeta<Account>('owner');

export async function signIn(mode: 'create' | 'existing', email: string, password: string): Promise<Account> {
  const { auth, sdk } = await firebase();
  const enter = mode === 'create' ? sdk.createUserWithEmailAndPassword : sdk.signInWithEmailAndPassword;
  const { user } = await enter(auth, email, password);
  const account = { uid: user.uid, email: user.email ?? email };
  await setMeta('account', account);
  await setMeta('owner', account);
  return account;
}

export async function signOut(): Promise<void> {
  const { auth, sdk } = await firebase();
  await sdk.signOut(auth);
  await setMeta('account', undefined);
}

export async function sendPasswordReset(email: string): Promise<void> {
  const { auth, sdk } = await firebase();
  await sdk.sendPasswordResetEmail(auth, email);
}

const PROBLEMS: Record<string, string> = {
  'auth/invalid-credential': 'That email and password don’t match an account.',
  'auth/wrong-password': 'That email and password don’t match an account.',
  'auth/user-not-found': 'That email and password don’t match an account.',
  'auth/invalid-email': 'Check the email address.',
  'auth/email-already-in-use': 'This email already has an account. Choose Sign in.',
  'auth/weak-password': 'Choose a longer password, at least 8 characters.',
  'auth/password-does-not-meet-requirements': 'Choose a longer password, at least 8 characters.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes, then try again.',
  'auth/network-request-failed': 'There is no connection. Try again when you are online.',
  'auth/admin-restricted-operation': 'New accounts are turned off for this app.',
  'auth/operation-not-allowed': 'New accounts are turned off for this app.',
  'permission-denied': 'The cloud refused the notes. Check the Firestore rules.',
  'resource-exhausted': 'The free cloud limit for today is used up. It resets tomorrow.',
  unavailable: 'There is no connection. Try again when you are online.',
};

/** A Firebase error in words that say what to do. */
export function cloudProblem(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  const known = typeof code === 'string' ? PROBLEMS[code] : undefined;
  return known ?? (error instanceof Error ? error.message : String(error));
}

/** Firestore documents hold at most 1 MiB; Arabic text takes up to 3 bytes a character. */
const CHUNK = 320_000;
/** Server times of neighbouring writes can land slightly out of order. */
const OVERLAP = 60_000;

interface CloudIndex {
  at: number;
  entries: RemoteEntry[];
}
const cloudIndexKey = (uid: ID): string => `cloudIndex:${config.projectId}:${uid}`;

/** One account's notes. The Firestore rules let nobody but that account read or write them. */
async function firestoreStore(uid: ID): Promise<RemoteStore> {
  const [{ app }, fs] = await Promise.all([firebase(), import('firebase/firestore/lite')]);
  const store = fs.getFirestore(app);
  const index = fs.collection(store, 'users', uid, 'index');
  const chunk = (key: string, i: number) => fs.doc(store, 'users', uid, 'chunks', `${key}_${i}`);
  return {
    // Only what changed since last time is downloaded, which keeps well inside the free daily limit.
    async list() {
      const known = await getMeta<CloudIndex>(cloudIndexKey(uid));
      const since = known && fs.where('at', '>', fs.Timestamp.fromMillis(known.at - OVERLAP));
      const found = await fs.getDocs(since ? fs.query(index, since) : index);
      const entries = new Map((known?.entries ?? []).map((e) => [keyOf(e), e]));
      let at = known?.at ?? 0;
      for (const d of found.docs) {
        const { at: written, ...entry } = d.data() as RemoteEntry & { at: { toMillis(): number } };
        entries.set(keyOf(entry), entry);
        at = Math.max(at, written.toMillis());
      }
      const all = [...entries.values()];
      if (at > 0) await setMeta(cloudIndexKey(uid), { at, entries: all } satisfies CloudIndex);
      return all;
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
    async write(entry, payload, oldChunks) {
      const key = keyOf(entry);
      const chunks = payload === null ? 0 : Math.max(1, Math.ceil(payload.length / CHUNK));
      for (let i = 0; i < chunks; i++) {
        await fs.setDoc(chunk(key, i), { body: payload!.slice(i * CHUNK, (i + 1) * CHUNK), updatedAt: entry.updatedAt });
      }
      const { kind, id, updatedAt, deleted } = entry;
      // The index entry is written last, so readers only ever see complete records.
      await fs.setDoc(fs.doc(index, key), { kind, id, updatedAt, deleted, chunks, at: fs.serverTimestamp() });
      // Then whatever the old version no longer needs goes: deleted notes leave the cloud too.
      for (let i = chunks; i < oldChunks; i++) await fs.deleteDoc(chunk(key, i));
    },
  };
}

let running: Promise<SyncResult> | null = null;

/** Syncs once. Calls made while a sync is running share its result. */
export function syncNow(): Promise<SyncResult> {
  running ??= (async () => {
    const { auth } = await firebase();
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Sign in again to keep backing up.');
    const remote = await firestoreStore(uid);
    if (!(await getMeta(cloudIndexKey(uid)))) {
      // First sync on this device: the account's notebooks replace the sample one.
      const cloud = await remote.list();
      if (cloud.some((e) => e.kind === 'notebooks')) await dropUntouchedWelcome();
    }
    return mergeWith(remote);
  })().finally(() => {
    running = null;
  });
  return running;
}
