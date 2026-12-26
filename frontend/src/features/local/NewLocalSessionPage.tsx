import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, ChevronDown, Folder, FolderOpen, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { isApiError } from '@/api/client';
import { sessionsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { useAuth } from '@/auth/AuthProvider';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SelectNative } from '@/components/ui/select-native';
import { AttachButton, PendingAttachments } from '@/features/chat/attachments';
import { PILL } from '@/features/chat/ModelPicker';
import { DEFAULT_MODEL } from '@/features/chat/models';
import { useAttachments } from '@/features/chat/useAttachments';
import { LocationPicker, NewSessionComposer } from '@/features/home/NewSessionComposer';
import { checkCredit } from '@/features/usage/credit';
import { useI18n } from '@/i18n';
import { getDesktop, type LocalPermissionMode, type LocalRuntimeCheck } from '@/platform/desktop';
import { useUiStore } from '@/stores/ui';
import { holdFirstPrompt } from './firstPrompt';

const RECENT_FOLDERS = 8;
const MODES: LocalPermissionMode[] = ['default', 'acceptEdits', 'plan', 'auto'];

function folderName(folder: string): string {
  return folder.split(/[\\/]/).filter(Boolean).pop() || folder;
}

function FolderPicker({
  folder,
  recents,
  disabled,
  onPick,
  onBrowse,
}: {
  folder: string;
  recents: string[];
  disabled?: boolean;
  onPick: (folder: string) => void;
  onBrowse: () => void;
}) {
  const { t } = useI18n();
  const name = folder ? folderName(folder) : t('start.chooseFolder');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          title={folder || undefined}
          aria-label={t('start.folder', { folder: name })}
          className={PILL}
        >
          <Folder className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="max-w-48 truncate">{name}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        {recents.map((recent) => (
          <DropdownMenuItem key={recent} onSelect={() => onPick(recent)}>
            <Folder className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{folderName(recent)}</span>
              <span className="block truncate font-mono text-[11px] text-muted-foreground">{recent}</span>
            </span>
            {recent === folder && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
          </DropdownMenuItem>
        ))}
        {recents.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={onBrowse}>
          <FolderOpen className="h-4 w-4" aria-hidden="true" />
          {t('start.browse')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Start a session on this computer: write the first message, with the choices under the box. */
export function NewLocalSessionPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  const localAgent = getDesktop()?.localAgent;
  const eligible = user?.claude_access_eligible === 'APPROVED';

  const [prompt, setPrompt] = useState(() => (location.state as { draft?: string } | null)?.draft ?? '');
  const [picked, setPicked] = useState('');
  const [model, setModel] = useState(DEFAULT_MODEL);
  const [mode, setMode] = useState<LocalPermissionMode>('default');
  // Older desktop builds ignore files, so the button only shows when they are supported.
  const canAttach = Boolean(localAgent?.attachments);
  const attach = useAttachments(canAttach);

  const runtime = useQuery<LocalRuntimeCheck>({
    queryKey: ['desktop', 'local-runtime'],
    enabled: Boolean(localAgent),
    queryFn: () =>
      localAgent!.checkRuntime().catch(() => ({
        ok: false,
        sdkFound: false,
        shellFound: false,
        platform: 'unknown',
        issues: [t('start.runtimeUnknown')],
      })),
  });
  const device = useQuery({
    queryKey: ['desktop', 'device-info'],
    enabled: Boolean(localAgent),
    queryFn: () => localAgent!.deviceInfo(),
  });
  const sessions = useQuery({
    queryKey: queryKeys.sessions({ limit: 200, offset: 0 }),
    queryFn: () => sessionsApi.list({ limit: 200, offset: 0 }),
  });

  // Folders used before on this computer, newest first. Another computer's folders are not here.
  const deviceId = device.data?.deviceId;
  const used = useMemo(() => {
    const byPath = new Map<string, string>();
    for (const session of sessions.data?.items ?? []) {
      if (session.location !== 'local' || !session.local_folder || session.device_id !== deviceId) continue;
      const key = session.local_folder.toLowerCase();
      if (!byPath.has(key)) byPath.set(key, session.local_folder);
    }
    return [...byPath.values()].slice(0, RECENT_FOLDERS);
  }, [sessions.data, deviceId]);
  const folder = picked || used[0] || '';
  const recents = picked && !used.includes(picked) ? [picked, ...used] : used;

  const browse = async (): Promise<string> => {
    const result = await localAgent!.pickFolder();
    if (result.ok) {
      setPicked(result.folder);
      return result.folder;
    }
    if (!result.canceled && result.error) {
      addToast({ title: t('start.folderFailed'), description: result.error, variant: 'error' });
    }
    return '';
  };

  const start = useMutation({
    mutationFn: async () => {
      const content = prompt.trim();
      const target = folder || (await browse());
      if (!target) return null;
      // Check first, so running out of credit does not leave an empty session behind.
      if (!(await checkCredit())) return null;
      const registered = await localAgent!.registerDevice();
      if (!registered.ok) throw new Error(registered.error);
      const session = await sessionsApi.create({
        location: 'local',
        local_folder: target,
        device_id: registered.deviceId,
        model,
        permission_mode: mode,
        title: content.split('\n')[0]?.slice(0, 80) || folderName(target),
      });
      holdFirstPrompt(session.id, { content, items: attach.items });
      return session;
    },
    onSuccess: (session) => {
      if (!session) return;
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
      navigate(`/local/${session.id}`);
    },
    onError: (err) => {
      addToast({
        title: t('home.startFailed'),
        description: err instanceof Error ? err.message : undefined,
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  if (!localAgent) return <Navigate to="/" replace />;

  const blocked = !eligible || runtime.data?.ok === false;
  const written = Boolean(prompt.trim()) || attach.items.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center overflow-y-auto px-4 py-10">
      <h1 className="text-center text-[28px] font-medium tracking-tight text-foreground">{t('home.ask')}</h1>
      <div className="mt-8 w-full max-w-2xl space-y-3">
        {user && !eligible && (
          <div role="alert" className="flex gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-medium text-foreground">{t('start.notEligible')}</p>
              <p className="text-muted-foreground">{t('start.notEligibleBody')}</p>
            </div>
          </div>
        )}
        {runtime.data && !runtime.data.ok && (
          <div
            role="alert"
            className="flex gap-2.5 rounded-xl border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-medium">{t('start.runtimeFailed')}</p>
              <ul className="list-disc space-y-0.5 pl-4">
                {runtime.data.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
        <NewSessionComposer
          prompt={prompt}
          onPrompt={setPrompt}
          onSubmit={() => start.mutate()}
          canSubmit={written && !blocked && !runtime.isPending && !start.isPending}
          disabled={blocked || start.isPending}
          model={model}
          onModel={setModel}
          onPaste={attach.onPaste}
          dropProps={attach.dropProps}
          attachments={<PendingAttachments items={attach.items} onRemove={attach.remove} />}
          tools={
            <>
              {canAttach && <AttachButton onFiles={attach.add} disabled={blocked || start.isPending} />}
              <SelectNative
                aria-label={t('start.mode')}
                title={t(`start.modeHelp.${mode}`)}
                value={mode}
                onChange={(e) => setMode(e.target.value as LocalPermissionMode)}
                disabled={blocked || start.isPending}
                className="h-7 w-32 text-[11px]"
              >
                {MODES.map((value) => (
                  <option key={value} value={value}>
                    {t(`start.mode.${value}`)}
                  </option>
                ))}
              </SelectNative>
            </>
          }
          choices={
            <>
              <FolderPicker
                folder={folder}
                recents={recents}
                disabled={blocked || start.isPending}
                onPick={setPicked}
                onBrowse={() => void browse()}
              />
              <LocationPicker location="local" draft={prompt} />
            </>
          }
        />
      </div>
    </div>
  );
}
