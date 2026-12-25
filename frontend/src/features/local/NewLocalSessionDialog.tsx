import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FolderOpen, Laptop, ShieldAlert } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { isApiError } from '@/api/client';
import { sessionsApi } from '@/api/endpoints';
import { useAuth } from '@/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SelectNative } from '@/components/ui/select-native';
import {
  getDesktop,
  type LocalPermissionMode,
  type LocalRuntimeCheck,
} from '@/platform/desktop';
import { useI18n } from '@/i18n';
import { useUiStore } from '@/stores/ui';

const DEFAULT_MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'];

const PERMISSION_MODES: Array<{
  value: LocalPermissionMode;
  label: string;
  help: string;
}> = [
  {
    value: 'default',
    label: 'Default (ask before terminal commands)',
    help: 'Prompts for approval before running shell commands. Other tools are auto-approved.',
  },
  {
    value: 'acceptEdits',
    label: 'Accept Edits (auto-approve folder edits)',
    help: 'Auto-approves edits inside the selected folder; shell commands still ask.',
  },
  {
    value: 'plan',
    label: 'Plan (read-only planning)',
    help: 'Read-only exploration and planning; edits and commands are denied.',
  },
  {
    value: 'auto',
    label: 'Auto (approve everything)',
    help: 'Runs commands, edits files and uses the web without asking. Only dangerous system commands are still blocked.',
  },
];

function folderBasename(folderPath: string): string {
  const trimmed = folderPath.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed;
}

export interface NewLocalSessionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function NewLocalSessionDialog({ open, onOpenChange }: NewLocalSessionDialogProps) {
  const { t } = useI18n();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const localAgent = getDesktop()?.localAgent;
  const isEligible = user?.claude_access_eligible === 'APPROVED';

  const runtimeQuery = useQuery<LocalRuntimeCheck>({
    queryKey: ['desktop', 'local-runtime'],
    enabled: open && Boolean(localAgent),
    queryFn: async () => {
      if (!localAgent) {
        return {
          ok: false,
          sdkFound: false,
          shellFound: false,
          platform: 'unknown',
          issues: ['Laconic Desktop app required.'],
        };
      }
      try {
        return await localAgent.checkRuntime();
      } catch {
        return {
          ok: false,
          sdkFound: false,
          shellFound: false,
          platform: 'unknown',
          issues: ['Unable to verify local Claude Code runtime in the desktop app.'],
        };
      }
    },
  });
  const runtime = runtimeQuery.data ?? null;
  const runtimeLoading = runtimeQuery.isPending && Boolean(localAgent);

  const [folder, setFolder] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [model, setModel] = useState(DEFAULT_MODELS[0]!);
  const [permissionMode, setPermissionMode] = useState<LocalPermissionMode>('default');

  const handlePickFolder = async () => {
    if (!localAgent) return;
    setFolderError(null);
    const res = await localAgent.pickFolder();
    if (res.ok) {
      setFolder(res.folder);
      if (!title.trim()) {
        setTitle(folderBasename(res.folder));
      }
    } else if (!res.canceled && res.error) {
      setFolderError(res.error);
    }
  };

  const createMutation = useMutation({
    mutationFn: async () => {
      if (!localAgent) {
        throw new Error('Local sessions require the Laconic Desktop app.');
      }
      if (!folder.trim()) {
        throw new Error('Select a local project folder first.');
      }
      const reg = await localAgent.registerDevice();
      if (!reg.ok) {
        throw new Error(reg.error || 'Could not register this computer.');
      }
      return sessionsApi.create({
        location: 'local',
        local_folder: folder.trim(),
        device_id: reg.deviceId,
        model,
        permission_mode: permissionMode,
        title: title.trim() || folderBasename(folder.trim()),
      });
    },
    onSuccess: (session) => {
      void queryClient.invalidateQueries({ queryKey: ['sessions'] });
      onOpenChange(false);
      setFolder('');
      setTitle('');
      setFolderError(null);
      addToast({
        title: 'Local session created',
        description: session.local_folder ?? session.title ?? 'On this computer',
        variant: 'success',
      });
      navigate(`/local/${session.id}`);
    },
    onError: (err) => {
      const message = isApiError(err)
        ? err.message
        : err instanceof Error
          ? err.message
          : 'Could not create local session';
      addToast({
        title: 'Could not start local session',
        description: message,
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!localAgent || !isEligible || !folder.trim() || (runtime && !runtime.ok)) return;
    createMutation.mutate();
  };

  const canSubmit =
    Boolean(localAgent) &&
    isEligible &&
    Boolean(folder.trim()) &&
    !runtimeLoading &&
    (runtime ? runtime.ok : true) &&
    !createMutation.isPending;

  if (!localAgent) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('plugins.desktopTitle')}</DialogTitle>
            <DialogDescription>{t('local.desktopBody')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('plugins.desktopClose')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                onOpenChange(false);
                navigate('/download');
              }}
            >
              {t('nav.downloadApp')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Laptop className="h-5 w-5 text-primary" />
            New local session (On this computer)
          </DialogTitle>
          <DialogDescription>
            Run Claude Code directly on a folder on this computer while routing all model requests
            through Laconic&apos;s authenticated proxy.
          </DialogDescription>
        </DialogHeader>

        {!isEligible && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div className="space-y-1">
              <div className="font-medium text-foreground">
                Claude access is not enabled for this account/region
              </div>
              <p className="text-muted-foreground">
                Contact your administrator to review account eligibility before starting a local
                Claude Code session.
              </p>
            </div>
          </div>
        )}

        {runtime && !runtime.ok && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-destructive/50 bg-destructive/10 p-3 text-xs text-destructive"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <div className="font-medium">Local runtime check failed</div>
              <ul className="list-disc space-y-0.5 pl-4">
                {runtime.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="local-folder-input" className="text-sm font-medium">
              Project folder
            </label>
            <div className="flex gap-2">
              <Input
                id="local-folder-input"
                value={folder}
                readOnly
                placeholder="Choose a folder on this computer…"
                className="font-mono text-xs"
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => void handlePickFolder()}
                disabled={!localAgent || !isEligible || createMutation.isPending}
              >
                <FolderOpen className="h-4 w-4" />
                Browse…
              </Button>
            </div>
            {folderError && <p className="text-xs text-destructive">{folderError}</p>}
            <p className="text-[11px] text-muted-foreground">
              Protected OS and credential folders cannot be selected. Tool access stays scoped to
              this folder unless you approve otherwise.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="local-session-title" className="text-sm font-medium">
              Session title
            </label>
            <Input
              id="local-session-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Fix checkout tests"
              disabled={!localAgent || !isEligible || createMutation.isPending}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="local-session-model" className="text-sm font-medium">
                Model
              </label>
              <SelectNative
                id="local-session-model"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                disabled={!localAgent || !isEligible || createMutation.isPending}
              >
                {DEFAULT_MODELS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </SelectNative>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="local-session-mode" className="text-sm font-medium">
                Permission mode
              </label>
              <SelectNative
                id="local-session-mode"
                value={permissionMode}
                onChange={(e) => setPermissionMode(e.target.value as LocalPermissionMode)}
                disabled={!localAgent || !isEligible || createMutation.isPending}
              >
                {PERMISSION_MODES.map((pm) => (
                  <option key={pm.value} value={pm.value}>
                    {pm.label}
                  </option>
                ))}
              </SelectNative>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            {PERMISSION_MODES.find((m) => m.value === permissionMode)?.help}
          </p>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {createMutation.isPending ? 'Starting…' : 'Start local session'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
