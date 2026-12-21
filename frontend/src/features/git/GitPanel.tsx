import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Link2,
  Plus,
  RefreshCw,
  UploadCloud,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { isApiError } from '@/api/client';
import { gitApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { ProjectOut } from '@/api/types';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { Badge } from '@/components/ui/badge';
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
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

function UnifiedDiffViewer({ diff, truncated }: { diff: string; truncated: boolean }) {
  if (!diff.trim()) {
    return (
      <div className="rounded border border-border bg-muted/30 p-3 text-center text-xs text-muted-foreground">
        No unstaged diff output (file may be untracked or clean).
      </div>
    );
  }
  const lines = diff.split('\n');
  return (
    <div className="space-y-1">
      {truncated && (
        <div className="text-[11px] text-amber-600 dark:text-amber-400">
          Diff output was truncated by the server.
        </div>
      )}
      <pre className="max-h-64 overflow-auto rounded border border-border bg-[#0d1117] p-2 font-mono text-[11px] leading-relaxed">
        {lines.map((line, i) => {
          const cls = line.startsWith('+') && !line.startsWith('+++')
            ? 'text-emerald-400 bg-emerald-500/10'
            : line.startsWith('-') && !line.startsWith('---')
              ? 'text-red-400 bg-red-500/10'
              : line.startsWith('@@')
                ? 'text-sky-400'
                : 'text-slate-300';
          return (
            <div key={i} className={cn('px-1 whitespace-pre', cls)}>
              {line}
            </div>
          );
        })}
      </pre>
    </div>
  );
}

export interface GitPanelProps {
  project: ProjectOut;
  onOpenFile?: (path: string) => void;
  onRefreshTree?: () => void;
}

export function GitPanel({ project, onOpenFile, onRefreshTree }: GitPanelProps) {
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [stagedDiff, setStagedDiff] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [commitMessage, setCommitMessage] = useState('');

  const [branchDialogOpen, setBranchDialogOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchStart, setNewBranchStart] = useState('');
  const [newBranchCheckout, setNewBranchCheckout] = useState(true);

  const [pushConfirmOpen, setPushConfirmOpen] = useState(false);

  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [selectedConnId, setSelectedConnId] = useState('');
  const [selectedRepoName, setSelectedRepoName] = useState('');
  const [cloneOnLink, setCloneOnLink] = useState(true);

  const [prDialogOpen, setPrDialogOpen] = useState(false);
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prBase, setPrBase] = useState('');
  const [prDraft, setPrDraft] = useState(false);
  const [lastPrUrl, setLastPrUrl] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: queryKeys.gitStatus(project.id),
    queryFn: () => gitApi.status(project.id),
    retry: false,
  });

  const isNotRepo =
    isApiError(statusQuery.error) && statusQuery.error.code === 'NOT_A_REPOSITORY';

  const branchesQuery = useQuery({
    queryKey: queryKeys.gitBranches(project.id),
    queryFn: () => gitApi.branches(project.id),
    enabled: statusQuery.isSuccess,
    retry: false,
  });

  const diffQuery = useQuery({
    queryKey: queryKeys.gitDiff(project.id, stagedDiff, selectedFile ?? undefined),
    queryFn: () =>
      gitApi.diff(project.id, { staged: stagedDiff, path: selectedFile ?? undefined }),
    enabled: statusQuery.isSuccess && selectedFile !== null,
    retry: false,
  });

  const connectionsQuery = useQuery({
    queryKey: queryKeys.githubConnections,
    queryFn: () => gitApi.listConnections(),
    retry: false,
  });

  const isGithubNotConfigured =
    isApiError(connectionsQuery.error) && connectionsQuery.error.code === 'GITHUB_NOT_CONFIGURED';

  const reposQuery = useQuery({
    queryKey: queryKeys.githubRepos(selectedConnId),
    queryFn: () => gitApi.listConnectionRepos(selectedConnId),
    enabled: Boolean(selectedConnId) && linkDialogOpen,
    retry: false,
  });

  const refreshGit = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.gitStatus(project.id) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.gitBranches(project.id) });
    if (selectedFile !== null) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.gitDiff(project.id, stagedDiff, selectedFile),
      });
    }
  };

  const initMutation = useMutation({
    mutationFn: () => gitApi.init(project.id),
    onSuccess: () => {
      refreshGit();
      addToast({ title: 'Git repository initialized', variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'git init failed',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const commitMutation = useMutation({
    mutationFn: () =>
      gitApi.commit(project.id, {
        message: commitMessage.trim(),
        paths: selectedPaths.size > 0 ? Array.from(selectedPaths) : null,
      }),
    onSuccess: (res) => {
      setCommitMessage('');
      setSelectedPaths(new Set());
      setSelectedFile(null);
      refreshGit();
      addToast({
        title: 'Changes committed',
        description: `Commit ${res.sha.slice(0, 8)}`,
        variant: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Commit failed',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const branchMutation = useMutation({
    mutationFn: () =>
      gitApi.createBranch(project.id, {
        name: newBranchName.trim(),
        start_point: newBranchStart.trim() || null,
        checkout: newBranchCheckout,
      }),
    onSuccess: (res) => {
      setBranchDialogOpen(false);
      setNewBranchName('');
      setNewBranchStart('');
      refreshGit();
      addToast({ title: `Branch "${res.branch}" created`, variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not create branch',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const pushMutation = useMutation({
    mutationFn: (branch: string) => gitApi.push(project.id, { branch }),
    onSuccess: (res) => {
      setPushConfirmOpen(false);
      refreshGit();
      addToast({ title: `Pushed branch "${res.branch}"`, variant: 'success' });
    },
    onError: (err) => {
      setPushConfirmOpen(false);
      addToast({
        title: 'Push failed',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const linkRepoMutation = useMutation({
    mutationFn: () =>
      gitApi.linkRepository(project.id, {
        connection_id: selectedConnId,
        full_name: selectedRepoName,
        clone: cloneOnLink,
      }),
    onSuccess: (repo) => {
      setLinkDialogOpen(false);
      void queryClient.invalidateQueries({ queryKey: queryKeys.project(project.id) });
      refreshGit();
      onRefreshTree?.();
      addToast({
        title: 'Repository linked',
        description: repo.full_name,
        variant: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Could not link repository',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const prMutation = useMutation({
    mutationFn: (head: string) =>
      gitApi.createPullRequest(project.id, {
        head,
        base: prBase.trim() || null,
        title: prTitle.trim(),
        body: prBody.trim() || null,
        draft: prDraft,
      }),
    onSuccess: (pr) => {
      setPrDialogOpen(false);
      setPrTitle('');
      setPrBody('');
      setLastPrUrl(pr.url);
      addToast({
        title: `Pull Request #${pr.number} opened`,
        description: pr.url,
        variant: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Could not open Pull Request',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const currentBranch = statusQuery.data?.branch || 'main';

  const toggleFileCheck = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleCommitSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!commitMessage.trim()) return;
    commitMutation.mutate();
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto p-3 text-xs space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <GitBranch className="h-4 w-4 text-primary" />
          <span className="font-semibold text-sm">Source Control</span>
        </div>
        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={refreshGit} aria-label="Refresh git status">
          <RefreshCw className="h-3.5 w-3.5" />
        </Button>
      </div>

      {/* Git Status */}
      {statusQuery.isPending ? (
        <LoadingState label="Checking repository…" />
      ) : isNotRepo ? (
        <div className="space-y-3 rounded-lg border border-dashed border-border p-4 text-center">
          <p className="font-medium text-foreground">Not a Git repository</p>
          <p className="text-muted-foreground">
            Initialize a local Git repository or link and clone a GitHub repository.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              size="sm"
              disabled={initMutation.isPending}
              onClick={() => initMutation.mutate()}
            >
              {initMutation.isPending ? 'Initializing…' : 'Initialise repository'}
            </Button>
            {!project.repository && !isGithubNotConfigured && (
              <Button size="sm" variant="outline" onClick={() => setLinkDialogOpen(true)}>
                <Link2 className="h-3.5 w-3.5" />
                Link GitHub repo
              </Button>
            )}
          </div>
        </div>
      ) : statusQuery.error ? (
        <ErrorState error={statusQuery.error} onRetry={() => void statusQuery.refetch()} />
      ) : statusQuery.data ? (
        <>
          {/* Branch bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 p-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <GitBranch className="h-3.5 w-3.5 text-primary" />
                <span className="font-mono font-semibold text-foreground">{currentBranch}</span>
                {statusQuery.data.clean ? (
                  <Badge variant="success">Clean</Badge>
                ) : (
                  <Badge variant="warning">{statusQuery.data.files.length} changed</Badge>
                )}
              </div>
              {statusQuery.data.tracking && (
                <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                  {statusQuery.data.tracking}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <Button size="xs" variant="outline" onClick={() => setBranchDialogOpen(true)}>
                <Plus className="h-3 w-3" />
                Branch
              </Button>
              {project.repository && (
                <Button size="xs" variant="outline" onClick={() => setPushConfirmOpen(true)}>
                  <UploadCloud className="h-3 w-3" />
                  Push
                </Button>
              )}
            </div>
          </div>

          {/* Local & Remote branches */}
          {branchesQuery.data && (
            <div className="space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Branches
              </div>
              <div className="flex flex-wrap gap-1.5">
                {branchesQuery.data.local.map((b) => (
                  <Badge key={`l-${b.name}`} variant={b.current ? 'default' : 'secondary'}>
                    {b.current && <Check className="h-2.5 w-2.5" />}
                    {b.name}
                  </Badge>
                ))}
                {branchesQuery.data.remote.map((rb) => (
                  <Badge key={`r-${rb}`} variant="outline" className="font-mono">
                    origin/{rb}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {/* Changed files */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Changes ({statusQuery.data.files.length})
            </div>
            {statusQuery.data.files.length === 0 ? (
              <p className="text-muted-foreground">Working tree clean.</p>
            ) : (
              <div className="max-h-72 space-y-0.5 overflow-y-auto p-0.5">
                {statusQuery.data.files.map((f) => {
                  const name = f.path.split('/').pop() || f.path;
                  const folder = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
                  return (
                  <div
                    key={f.path}
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-md px-1.5 py-1.5 hover:bg-accent/60',
                      selectedFile === f.path && 'bg-accent',
                    )}
                  >
                    <label className="flex min-w-0 flex-1 items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedPaths.has(f.path)}
                        onChange={() => toggleFileCheck(f.path)}
                        aria-label={`Include ${f.path} in commit`}
                      />
                      <span className="w-4 shrink-0 font-mono text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                        {f.status.trim() || '?'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedFile(f.path)}
                        className="min-w-0 truncate text-left cursor-pointer"
                      >
                        <span className="block truncate text-[13px] text-foreground">{name}</span>
                        {folder && (
                          <span className="block truncate font-mono text-[11px] text-muted-foreground">
                            {folder}
                          </span>
                        )}
                      </button>
                    </label>
                    {onOpenFile && (
                      <button
                        type="button"
                        onClick={() => onOpenFile(f.path)}
                        aria-label={`Open ${f.path} in editor`}
                        className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Diff preview */}
          {selectedFile && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-mono font-medium">Diff: {selectedFile}</span>
                <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={stagedDiff}
                    onChange={(e) => setStagedDiff(e.target.checked)}
                  />
                  Staged
                </label>
              </div>
              {diffQuery.isPending ? (
                <LoadingState label="Loading diff…" />
              ) : diffQuery.data ? (
                <UnifiedDiffViewer
                  diff={diffQuery.data.diff}
                  truncated={diffQuery.data.truncated}
                />
              ) : null}
            </div>
          )}

          {/* Commit form */}
          <form onSubmit={handleCommitSubmit} className="space-y-2 border-t border-border pt-3">
            <label htmlFor="git-commit-msg" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Commit {selectedPaths.size > 0 ? `(${selectedPaths.size} selected)` : '(all changes)'}
            </label>
            <Textarea
              id="git-commit-msg"
              rows={2}
              value={commitMessage}
              onChange={(e) => setCommitMessage(e.target.value)}
              placeholder="Commit message…"
              className="min-h-[56px] text-xs"
            />
            <Button
              type="submit"
              size="sm"
              className="w-full"
              disabled={!commitMessage.trim() || statusQuery.data.clean || commitMutation.isPending}
            >
              <GitCommitHorizontal className="h-3.5 w-3.5" />
              {commitMutation.isPending ? 'Committing…' : 'Stage & Commit'}
            </Button>
          </form>
        </>
      ) : null}

      {/* GitHub section */}
      <div className="space-y-2 border-t border-border pt-3">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          GitHub Integration
        </div>
        {isGithubNotConfigured ? (
          <div className="rounded-md border border-border bg-muted/30 p-3 text-muted-foreground">
            GitHub integration is not configured on this server. Local git operations remain
            available.
          </div>
        ) : project.repository ? (
          <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-medium text-foreground">
                {project.repository.full_name}
              </span>
              {project.repository.default_branch && (
                <Badge variant="outline">{project.repository.default_branch}</Badge>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="xs" variant="outline" onClick={() => setPushConfirmOpen(true)}>
                <UploadCloud className="h-3 w-3" />
                Push {currentBranch}
              </Button>
              <Button
                size="xs"
                variant="default"
                onClick={() => {
                  setPrBase(project.repository?.default_branch ?? 'main');
                  setPrDialogOpen(true);
                }}
              >
                <GitPullRequest className="h-3 w-3" />
                Open Pull Request
              </Button>
            </div>
            {lastPrUrl && (
              <a
                href={lastPrUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                View created PR <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        ) : (
          <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
            <p className="text-muted-foreground">No GitHub repository linked to this project.</p>
            <Button size="xs" variant="outline" onClick={() => setLinkDialogOpen(true)}>
              <Link2 className="h-3 w-3" />
              Link GitHub repository
            </Button>
          </div>
        )}
      </div>

      {/* Create Branch Dialog */}
      <Dialog open={branchDialogOpen} onOpenChange={setBranchDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create branch</DialogTitle>
            <DialogDescription>Create a new local Git branch in this project.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newBranchName.trim()) branchMutation.mutate();
            }}
            className="space-y-3"
          >
            <div className="space-y-1">
              <label htmlFor="branch-name" className="text-sm font-medium">
                Branch name
              </label>
              <Input
                id="branch-name"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                placeholder="feat/my-change"
                required
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="branch-start" className="text-sm font-medium">
                Start point <span className="text-xs text-muted-foreground">(optional)</span>
              </label>
              <Input
                id="branch-start"
                value={newBranchStart}
                onChange={(e) => setNewBranchStart(e.target.value)}
                placeholder="main"
              />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={newBranchCheckout}
                onChange={(e) => setNewBranchCheckout(e.target.checked)}
              />
              Switch to new branch immediately
            </label>
            <DialogFooter>
              <Button variant="outline" onClick={() => setBranchDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={branchMutation.isPending}>
                {branchMutation.isPending ? 'Creating…' : 'Create branch'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Push Confirmation */}
      <ConfirmDialog
        open={pushConfirmOpen}
        onOpenChange={setPushConfirmOpen}
        title={`Push branch "${currentBranch}"?`}
        description={`This will push local commits on "${currentBranch}" to ${project.repository?.full_name ?? 'origin'}.`}
        confirmLabel="Push to remote"
        loading={pushMutation.isPending}
        onConfirm={() => pushMutation.mutate(currentBranch)}
      />

      {/* Link GitHub Repository Dialog */}
      <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Link GitHub repository</DialogTitle>
            <DialogDescription>
              Select an installed GitHub App connection and repository.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="gh-conn" className="text-sm font-medium">
                Installation
              </label>
              <SelectNative
                id="gh-conn"
                value={selectedConnId}
                onChange={(e) => {
                  setSelectedConnId(e.target.value);
                  setSelectedRepoName('');
                }}
              >
                <option value="">Select connection…</option>
                {(connectionsQuery.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.account} (#{c.installation_id})
                  </option>
                ))}
              </SelectNative>
            </div>
            {selectedConnId && (
              <div className="space-y-1">
                <label htmlFor="gh-repo" className="text-sm font-medium">
                  Repository
                </label>
                {reposQuery.isPending ? (
                  <LoadingState label="Loading repositories…" />
                ) : (
                  <SelectNative
                    id="gh-repo"
                    value={selectedRepoName}
                    onChange={(e) => setSelectedRepoName(e.target.value)}
                  >
                    <option value="">Select repository…</option>
                    {(reposQuery.data ?? []).map((r) => (
                      <option key={r.id} value={r.full_name}>
                        {r.full_name} {r.private ? '(private)' : ''}
                      </option>
                    ))}
                  </SelectNative>
                )}
              </div>
            )}
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={cloneOnLink}
                onChange={(e) => setCloneOnLink(e.target.checked)}
              />
              Clone repository into project directory (directory must be empty)
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!selectedConnId || !selectedRepoName || linkRepoMutation.isPending}
              onClick={() => linkRepoMutation.mutate()}
            >
              {linkRepoMutation.isPending ? 'Linking…' : 'Link repository'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Open Pull Request Dialog */}
      <Dialog open={prDialogOpen} onOpenChange={setPrDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Open Pull Request</DialogTitle>
            <DialogDescription>
              Create a GitHub pull request from <code className="font-mono">{currentBranch}</code>.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (prTitle.trim()) prMutation.mutate(currentBranch);
            }}
            className="space-y-3"
          >
            <div className="space-y-1">
              <label htmlFor="pr-title" className="text-sm font-medium">
                Title
              </label>
              <Input
                id="pr-title"
                value={prTitle}
                onChange={(e) => setPrTitle(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="pr-base" className="text-sm font-medium">
                Base branch
              </label>
              <Input
                id="pr-base"
                value={prBase}
                onChange={(e) => setPrBase(e.target.value)}
                placeholder="main"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="pr-body" className="text-sm font-medium">
                Description
              </label>
              <Textarea
                id="pr-body"
                rows={4}
                value={prBody}
                onChange={(e) => setPrBody(e.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={prDraft}
                onChange={(e) => setPrDraft(e.target.checked)}
              />
              Create as draft pull request
            </label>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPrDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={prMutation.isPending}>
                {prMutation.isPending ? 'Opening…' : 'Open Pull Request'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
