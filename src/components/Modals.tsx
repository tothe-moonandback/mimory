import { Copy, Eye, EyeOff, LoaderCircle, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { COVERS, coverById, CoverArt } from '../assets/covers';
import { loadAiSettings, readHandwriting, saveAiSettings } from '../engine/aiVision';
import { makeCanvas } from '../engine/pageRenderer';
import { drawPaper, PAGE_HEIGHT, PAGE_WIDTH, TEMPLATES, TINTS } from '../engine/paperRenderer';
import { detectDirection } from '../engine/textLayout';
import { addPage, createNotebook, enterAccount, leaveAccount, replaceWithText, runSync, saveFolder, setPaper, updateNotebook } from '../state/actions';
import { currentPage, getState, messageOf, setState, toast, updateSettings, useApp, type Modal } from '../state/store';
import { cloudProblem, notesOwner, sendPasswordReset, syncConfigured } from '../storage/firebaseSync';
import type { AiProvider, AiSettings, CoverId, ID, PaperTemplate, PaperTint } from '../types';
import { CardsDialog } from './CardsDialog';
import { SearchDialog } from './SearchDialog';
import { Button, Dialog, IconButton, Segmented, Swatch, Toggle } from './ui';

const close = (): void => setState({ modal: null });
const FIELD = 'min-h-11 w-full rounded-xl border border-line bg-white px-3.5 text-base outline-none focus:border-[#e58bab] focus:ring-2 focus:ring-[#f7cddb]';
const TAGS = ['#F193B1', '#E67A9D', '#A78BE4', '#F4C04E', '#A9CBA4', '#9DB9E8', '#E3B98A', '#8C7480'];

export function Modals() {
  const modal = useApp((s) => s.modal);
  if (!modal) return null;
  switch (modal.kind) {
    case 'notebook':
      return <NotebookDialog key={modal.notebookId ?? 'new'} notebookId={modal.notebookId} />;
    case 'folder':
      return <FolderDialog folderId={modal.folderId} />;
    case 'settings':
      return <SettingsDialog />;
    case 'account':
      return <AccountDialog />;
    case 'search':
      return <SearchDialog />;
    case 'cards':
      return <CardsDialog key={modal.notebookId} notebookId={modal.notebookId} />;
    case 'page':
      return <PaperDialog pageId={modal.pageId} />;
    case 'confirm':
      return <ConfirmDialog modal={modal} />;
    case 'neatify':
      return <NeatifyDialog pageId={modal.pageId} strokeIds={modal.strokeIds} />;
  }
}

function Label({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="mt-4">
      <p className="mb-2 font-bold">{text}</p>
      {children}
    </div>
  );
}

function ColorTags({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {TAGS.map((c) => (
        <Swatch key={c} color={c} selected={c === value} onClick={() => onChange(c)} />
      ))}
    </div>
  );
}

function PaperPreview({ template, tint }: { template: PaperTemplate; tint: PaperTint }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    // The top half of the page, so the ruling is large enough to tell apart.
    const scale = 0.34;
    const [image, ctx] = makeCanvas(PAGE_WIDTH * scale, PAGE_WIDTH * scale * 0.86);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    drawPaper(ctx, { width: PAGE_WIDTH, height: template === 'cornell' || template === 'planner' ? PAGE_WIDTH * 0.86 : PAGE_HEIGHT, template, tint }, scale);
    const target = ref.current!;
    target.width = image.width;
    target.height = image.height;
    target.getContext('2d')?.drawImage(image, 0, 0);
  }, [template, tint]);
  return <canvas ref={ref} className="block w-full rounded-lg" />;
}

function PaperPicker({ template, tint, onTemplate, onTint }: { template: PaperTemplate; tint: PaperTint; onTemplate: (t: PaperTemplate) => void; onTint: (t: PaperTint) => void }) {
  return (
    <>
      <Label text="Paper">
        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-5">
          {TEMPLATES.map((t) => (
            <button key={t.id} type="button" aria-pressed={t.id === template} onClick={() => onTemplate(t.id)} className="text-center text-[13px] leading-tight font-semibold transition duration-200 ease-spring active:scale-95">
              <span className={`mb-1 block rounded-xl border-2 p-0.5 ${t.id === template ? 'border-[#e58bab]' : 'border-line'}`}>
                <PaperPreview template={t.id} tint={tint} />
              </span>
              {t.label}
            </button>
          ))}
        </div>
      </Label>
      <Label text="Paper colour">
        <Segmented
          label="Paper colour"
          value={tint}
          options={TINTS.map((t) => ({
            id: t.id,
            label: (
              <span className="inline-flex items-center gap-2">
                <span className="size-4 rounded-full border border-[#e3cdd6]" style={{ background: t.id }} />
                {t.label}
              </span>
            ),
          }))}
          onChange={onTint}
        />
      </Label>
    </>
  );
}

function NotebookDialog({ notebookId }: { notebookId?: ID | undefined }) {
  const folders = useApp((s) => s.folders);
  const [existing] = useState(() => getState().notebooks.find((n) => n.id === notebookId));
  const [title, setTitle] = useState(existing?.title ?? '');
  const [cover, setCover] = useState<CoverId>(existing?.cover ?? 'ribbon');
  const [color, setColor] = useState(existing?.color ?? coverById('ribbon').accent);
  const [folderId, setFolderId] = useState<ID | null>(() => {
    const { filter } = getState();
    return existing ? existing.folderId : filter.kind === 'folder' ? filter.id : null;
  });
  const [template, setTemplate] = useState<PaperTemplate>(existing?.template ?? 'wide');
  const [tint, setTint] = useState<PaperTint>(existing?.tint ?? '#FFFDF7');

  const save = (): void => {
    const name = title.trim() || 'My notebook';
    if (existing) {
      updateNotebook(existing.id, { title: name, cover, color, folderId });
      close();
    } else {
      void createNotebook({ title: name, cover, color, folderId, template, tint }).catch((e: unknown) => toast(`The notebook couldn't be created. ${messageOf(e)}`, 'error'));
    }
  };

  return (
    <Dialog wide title={existing ? 'Edit notebook' : 'New notebook'} onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="flex gap-5 max-sm:flex-col">
          <div className="relative h-44 w-[122px] shrink-0 overflow-hidden rounded-l-md rounded-r-xl shadow-float max-sm:mx-auto">
            <CoverArt id={cover} className="absolute inset-0 size-full" />
            <span className="absolute inset-y-0 left-0 w-3" style={{ background: color }} />
            <span className="absolute inset-x-0 top-[52%] mr-2.5 ml-6 grid min-h-11 place-items-center rounded-md bg-white/93 p-1.5">
              <span dir="auto" className="line-clamp-2 text-center font-display text-xs leading-snug font-bold break-words">
                {title || 'My notebook'}
              </span>
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <label className="font-bold">
              Name
              <input dir="auto" autoFocus={!existing} className={`${FIELD} mt-1.5 font-normal`} value={title} maxLength={80} placeholder="Biology, أحياء, Lecture notes" onChange={(e) => setTitle(e.target.value)} />
            </label>
            {folders.length > 0 && (
              <label className="mt-3 block font-bold">
                Folder
                <select className={`${FIELD} mt-1.5 font-normal`} value={folderId ?? ''} onChange={(e) => setFolderId(e.target.value || null)}>
                  <option value="">No folder</option>
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="mt-3">
              <p className="mb-1 font-bold">Spine colour</p>
              <ColorTags value={color} onChange={setColor} />
            </div>
          </div>
        </div>
        <Label text="Cover">
          <div className="grid grid-cols-4 gap-2.5 sm:grid-cols-8">
            {COVERS.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-label={c.name}
                title={c.name}
                aria-pressed={c.id === cover}
                onClick={() => {
                  setCover(c.id);
                  setColor(c.accent);
                }}
                className={`rounded-xl border-2 p-0.5 transition duration-200 ease-spring active:scale-95 ${c.id === cover ? 'border-[#e58bab]' : 'border-transparent'}`}
              >
                <CoverArt id={c.id} className="block aspect-3/4 w-full rounded-lg" />
              </button>
            ))}
          </div>
        </Label>
        {!existing && <PaperPicker template={template} tint={tint} onTemplate={setTemplate} onTint={setTint} />}
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button tone="primary" type="submit">
            {existing ? 'Save changes' : 'Create notebook'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function FolderDialog({ folderId }: { folderId?: ID | undefined }) {
  const [existing] = useState(() => getState().folders.find((f) => f.id === folderId));
  const [title, setTitle] = useState(existing?.title ?? '');
  const [color, setColor] = useState(existing?.color ?? TAGS[0]!);
  return (
    <Dialog title={existing ? 'Edit folder' : 'New folder'} onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void saveFolder({ ...(existing ? { id: existing.id } : {}), title: title.trim() || 'My folder', color });
          close();
        }}
      >
        <label className="font-bold">
          Name
          <input dir="auto" autoFocus className={`${FIELD} mt-1.5 font-normal`} value={title} maxLength={60} placeholder="First term, الترم الأول" onChange={(e) => setTitle(e.target.value)} />
        </label>
        <Label text="Colour">
          <ColorTags value={color} onChange={setColor} />
        </Label>
        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={close}>Cancel</Button>
          <Button tone="primary" type="submit">
            {existing ? 'Save changes' : 'Create folder'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function PaperDialog({ pageId }: { pageId?: ID | undefined }) {
  const [start] = useState(() => (pageId ? getState().pages.find((p) => p.id === pageId) : currentPage()));
  const [template, setTemplate] = useState<PaperTemplate>(start?.template ?? 'wide');
  const [tint, setTint] = useState<PaperTint>(start?.tint ?? '#FFFDF7');
  return (
    <Dialog wide title={pageId ? 'Change paper' : 'Add a page'} onClose={close}>
      <PaperPicker template={template} tint={tint} onTemplate={setTemplate} onTint={setTint} />
      <div className="mt-6 flex justify-end gap-2">
        <Button onClick={close}>Cancel</Button>
        <Button
          tone="primary"
          onClick={() => {
            if (pageId) setPaper(pageId, template, tint);
            else addPage(template, tint);
            close();
          }}
        >
          {pageId ? 'Change paper' : 'Add page'}
        </Button>
      </div>
    </Dialog>
  );
}

function ConfirmDialog({ modal }: { modal: Extract<Modal, { kind: 'confirm' }> }) {
  return (
    <Dialog title={modal.title} onClose={close}>
      <p className="text-ink-soft">{modal.body}</p>
      <div className="mt-6 flex justify-end gap-2">
        <Button onClick={close}>Cancel</Button>
        <Button
          tone="danger"
          onClick={() => {
            close();
            modal.run();
          }}
        >
          {modal.action}
        </Button>
      </div>
    </Dialog>
  );
}

/* ----------------------------- settings ----------------------------- */

const PROVIDERS: Record<AiProvider, { name: string; url: string; host: string; keyField: 'geminiKey' | 'openaiKey'; modelField: 'geminiModel' | 'openaiModel' }> = {
  gemini: { name: 'Gemini', url: 'https://aistudio.google.com/apikey', host: 'Google AI Studio', keyField: 'geminiKey', modelField: 'geminiModel' },
  openai: { name: 'OpenAI', url: 'https://platform.openai.com/api-keys', host: 'the OpenAI dashboard', keyField: 'openaiKey', modelField: 'openaiModel' },
};

function SettingsDialog() {
  const settings = useApp((s) => s.settings);
  const account = useApp((s) => s.account);
  const [ai, setAi] = useState<AiSettings>(loadAiSettings);
  const [visible, setVisible] = useState(false);
  const provider = PROVIDERS[ai.provider];
  const change = (patch: Partial<AiSettings>): void => {
    const next = { ...ai, ...patch };
    setAi(next);
    saveAiSettings(next);
  };
  return (
    <Dialog title="Settings" onClose={close}>
      <Toggle label="Palm rejection" hint="Only the pencil draws. Two fingers still zoom and move the page." checked={settings.palmRejection} onChange={(palmRejection) => updateSettings({ palmRejection })} />
      <Toggle label="Hold to make a shape" hint="Pause at the end of a drawing to snap it into a clean shape." checked={settings.holdToSnap} onChange={(holdToSnap) => updateSettings({ holdToSnap })} />
      <Toggle label="Scribble to erase" hint="Scribble back and forth over writing to remove it. Undo brings it back." checked={settings.scribbleToErase} onChange={(scribbleToErase) => updateSettings({ scribbleToErase })} />

      <section className="mt-3 border-t border-line pt-4">
        <h3 className="font-display text-lg font-bold">AI Neatify</h3>
        <p className="mt-1 mb-3 text-sm text-ink-soft">Reads your handwriting in English or Arabic and rewrites it neatly. The selected writing is sent to the service you choose.</p>
        <Segmented
          label="AI service"
          value={ai.provider}
          options={[
            { id: 'gemini', label: 'Gemini' },
            { id: 'openai', label: 'OpenAI' },
          ]}
          onChange={(p) => change({ provider: p })}
        />
        <label className="mt-3 block font-bold">
          {provider.name} API key
          <span className="mt-1.5 flex gap-1">
            <input
              type={visible ? 'text' : 'password'}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className={`${FIELD} font-normal`}
              value={ai[provider.keyField]}
              placeholder="Paste your key"
              onChange={(e) => change({ [provider.keyField]: e.target.value.trim() })}
            />
            <IconButton label={visible ? 'Hide key' : 'Show key'} className="size-11" onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={18} /> : <Eye size={18} />}
            </IconButton>
          </span>
        </label>
        <p className="mt-1.5 text-sm text-ink-soft">
          Get one from{' '}
          <a className="font-bold text-rose underline" href={provider.url} target="_blank" rel="noreferrer">
            {provider.host}
          </a>
          . It stays on this device.
        </p>
        <details className="mt-2 text-sm">
          <summary className="min-h-8 cursor-pointer font-bold text-ink-soft">Model</summary>
          <input aria-label={`${provider.name} model`} className={`${FIELD} mt-1`} value={ai[provider.modelField]} spellCheck={false} autoCapitalize="off" onChange={(e) => change({ [provider.modelField]: e.target.value })} />
        </details>
      </section>

      <section className="mt-4 border-t border-line pt-4">
        <h3 className="font-display text-lg font-bold">Account and backup</h3>
        {syncConfigured ? (
          <>
            <p className="mt-1 mb-3 text-sm text-ink-soft">{account ? `Backing up to ${account}.` : 'Notes are saved on this device only. Sign in to get them back if the app is deleted.'}</p>
            <Button onClick={() => setState({ modal: { kind: 'account' } })}>{account ? 'Open account' : 'Sign in'}</Button>
          </>
        ) : (
          <p className="mt-1 text-sm text-ink-soft">Everything is saved on this device only, so export a PDF now and then as a backup.</p>
        )}
      </section>
    </Dialog>
  );
}

/* ----------------------------- account ------------------------------ */

function AccountDialog() {
  const account = useApp((s) => s.account);
  return (
    <Dialog title={account ? 'Your account' : 'Keep your notes safe'} onClose={close}>
      {account ? <SignedIn email={account} /> : <SignInForm />}
    </Dialog>
  );
}

function SignedIn({ email }: { email: string }) {
  const state = useApp((s) => s.syncState);
  const syncedAt = useApp((s) => s.syncedAt);
  const [leaving, setLeaving] = useState(false);
  const when = syncedAt && new Date(syncedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <>
      <p className="font-bold break-words select-text">{email}</p>
      <p role="status" className={`mt-1 ${state === 'error' ? 'text-[#a8283b]' : 'text-ink-soft'}`}>
        {state === 'syncing' ? 'Backing up…' : state === 'error' ? 'The last backup didn’t finish. It tries again by itself.' : 'Your notes are backed up as you write.'}
        {when && state !== 'syncing' && ` Last backup: ${when}.`}
      </p>
      <p className="mt-3 text-sm text-ink-soft">On a new iPad, or after deleting the app, sign in with this email and everything comes back.</p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <Button
          disabled={leaving}
          onClick={() => {
            setLeaving(true);
            leaveAccount().then(
              () => toast('Signed out. The notes are still on this device.'),
              (e: unknown) => toast(cloudProblem(e), 'error'),
            ).finally(() => setLeaving(false));
          }}
        >
          Sign out
        </Button>
        <Button tone="primary" disabled={state === 'syncing' || leaving} onClick={() => void runSync(true)}>
          <RefreshCw size={16} className={state === 'syncing' ? 'animate-spin' : ''} /> Back up now
        </Button>
      </div>
    </>
  );
}

function SignInForm() {
  const [mode, setMode] = useState<'create' | 'existing'>('create');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  useEffect(() => {
    void notesOwner().then((o) => {
      if (!o) return;
      setOwner(o.email);
      setEmail(o.email);
      setMode('existing');
    });
  }, []);
  const creating = mode === 'create';
  const address = email.trim();
  const foreign = owner !== null && address.includes('@') && address.toLowerCase() !== owner.toLowerCase();

  const attempt = (work: Promise<void>): void => {
    setWaiting(true);
    setProblem(null);
    work.catch((e: unknown) => setProblem(cloudProblem(e))).finally(() => setWaiting(false));
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (creating && password.length < 8) return setProblem('Choose a longer password, at least 8 characters.');
        attempt(enterAccount(mode, address, password));
      }}
    >
      <p className="mb-4 text-ink-soft">With an account, your notebooks come back if the app is deleted, and open on your other devices too.</p>
      <Segmented
        label="Account"
        value={mode}
        options={[
          { id: 'create', label: 'New account' },
          { id: 'existing', label: 'Sign in' },
        ]}
        onChange={(m) => {
          setMode(m);
          setProblem(null);
        }}
      />
      <label className="mt-4 block font-bold">
        Email
        <input type="email" required autoComplete="username" autoCapitalize="off" spellCheck={false} className={`${FIELD} mt-1.5 font-normal`} value={email} onChange={(e) => setEmail(e.target.value)} />
      </label>
      <div className="mt-3">
        <label htmlFor="account-password" className="font-bold">
          Password
        </label>
        <span className="mt-1.5 flex gap-1">
          <input
            id="account-password"
            type={visible ? 'text' : 'password'}
            required
            autoComplete={creating ? 'new-password' : 'current-password'}
            className={FIELD}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <IconButton type="button" label={visible ? 'Hide password' : 'Show password'} className="size-11" onClick={() => setVisible(!visible)}>
            {visible ? <EyeOff size={18} /> : <Eye size={18} />}
          </IconButton>
        </span>
        {creating && <p className="mt-1.5 text-sm text-ink-soft">At least 8 characters.</p>}
      </div>
      {foreign && <p className="mt-3 rounded-xl bg-[#fff4d6] px-3.5 py-2.5 text-sm">The notes on this device belong to {owner}. They will be copied into this account too.</p>}
      {problem && (
        <p role="alert" className="mt-3 font-semibold text-[#a8283b]">
          {problem}
        </p>
      )}
      <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
        {!creating && (
          <Button
            type="button"
            disabled={waiting || !address}
            onClick={() => attempt(sendPasswordReset(address).then(() => toast('If this email has an account, a reset link is on its way.')))}
          >
            Forgot password
          </Button>
        )}
        <Button type="submit" tone="primary" disabled={waiting}>
          {waiting && <LoaderCircle size={17} className="animate-spin" />}
          {creating ? 'Create account' : 'Sign in'}
        </Button>
      </div>
    </form>
  );
}

/* ---------------------------- AI neatify ---------------------------- */

function NeatifyDialog({ pageId, strokeIds }: { pageId: ID; strokeIds: ID[] }) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let gone = false;
    const ids = new Set(strokeIds);
    const strokes = getState()
      .pages.find((p) => p.id === pageId)
      ?.content.strokes.filter((s) => ids.has(s.id));
    if (!strokes?.length) return;
    setError(null);
    readHandwriting(strokes, loadAiSettings()).then(
      (result) => !gone && setText(result),
      (e: unknown) => !gone && setError(messageOf(e)),
    );
    return () => {
      gone = true;
    };
  }, [pageId, strokeIds, attempt]);

  return (
    <Dialog title="AI Neatify" onClose={close}>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <div className="mt-6 flex justify-end gap-2">
            <Button onClick={() => setState({ modal: { kind: 'settings' } })}>Open settings</Button>
            <Button tone="primary" onClick={() => setAttempt(attempt + 1)}>
              Try again
            </Button>
          </div>
        </>
      ) : text === null ? (
        <p role="status" className="flex items-center gap-3 py-8 font-bold text-ink-soft">
          <LoaderCircle size={22} className="animate-spin text-rose" /> Reading your handwriting…
        </p>
      ) : (
        <>
          <textarea aria-label="Recognised text" dir={detectDirection(text)} className={`${FIELD} min-h-32 py-3 leading-relaxed`} value={text} onChange={(e) => setText(e.target.value)} />
          <p className="mt-1.5 text-sm text-ink-soft">Check it over and fix anything before using it.</p>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              onClick={() =>
                void navigator.clipboard.writeText(text).then(
                  () => toast('Text copied.', 'success'),
                  () => toast('Copying was blocked. Select the text and copy it by hand.', 'error'),
                )
              }
            >
              <Copy size={17} /> Copy text
            </Button>
            <Button tone="primary" disabled={!text.trim()} onClick={() => void replaceWithText(pageId, strokeIds, text.trim())}>
              Replace writing
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
