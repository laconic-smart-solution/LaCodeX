import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  File,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  MoreVertical,
  Pencil,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { type FormEvent, useCallback, useRef, useState } from 'react';
import { isApiError } from '@/api/client';
import { filesApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { FileNode } from '@/api/types';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { cn, formatBytes } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

export interface FileTreePaneProps {
  projectId: string;
  activePath: string | null;
  onOpenFile: (path: string) => void;
  onFileRenamed?: (fromPath: string, toPath: string) => void;
  onFileDeleted?: (path: string) => void;
}

export function FileTreePane({
  projectId,
  activePath,
  onOpenFile,
  onFileRenamed,
  onFileDeleted,
}: FileTreePaneProps) {
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const [includeHidden, setIncludeHidden] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['']));
  const [lazyChildren, setLazyChildren] = useState<Record<string, FileNode[]>>({});
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set());

  // Dialog states
  const [createDialog, setCreateDialog] = useState<{
    type: 'file' | 'directory';
    parentDir: string;
  } | null>(null);
  const [createName, setCreateName] = useState('');

  const [renameNode, setRenameNode] = useState<FileNode | null>(null);
  const [renameTo, setRenameTo] = useState('');

  const [deleteNode, setDeleteNode] = useState<FileNode | null>(null);

  const [uploadDir, setUploadDir] = useState<string | null>(null);
  const [uploadOverwrite, setUploadOverwrite] = useState(false);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  const treeQuery = useQuery({
    queryKey: queryKeys.fileTree(projectId, '', includeHidden),
    queryFn: () => filesApi.tree({ projectId, path: '', depth: 3, includeHidden }),
  });

  const refreshTree = useCallback(() => {
    setLazyChildren({});
    void queryClient.invalidateQueries({ queryKey: ['files', 'tree', projectId] });
  }, [projectId, queryClient]);

  const toggleDir = async (node: FileNode) => {
    const next = new Set(expanded);
    if (next.has(node.path)) {
      next.delete(node.path);
      setExpanded(next);
      return;
    }
    next.add(node.path);
    setExpanded(next);

    // Lazy load if children were not fetched by initial depth=3 walk
    if (node.children === undefined && !lazyChildren[node.path]) {
      setLoadingDirs((prev) => new Set(prev).add(node.path));
      try {
        const sub = await filesApi.tree({
          projectId,
          path: node.path,
          depth: 3,
          includeHidden,
        });
        setLazyChildren((prev) => ({ ...prev, [node.path]: sub.root.children ?? [] }));
      } catch (err) {
        addToast({
          title: 'Failed to load directory',
          description: isApiError(err) ? err.message : 'Unexpected error',
          variant: 'error',
        });
      } finally {
        setLoadingDirs((prev) => {
          const copy = new Set(prev);
          copy.delete(node.path);
          return copy;
        });
      }
    }
  };

  const createMutation = useMutation({
    mutationFn: (vars: { path: string; type: 'file' | 'directory' }) =>
      filesApi.create({ project_id: projectId, path: vars.path, type: vars.type, content: '' }),
    onSuccess: (created, vars) => {
      refreshTree();
      setCreateDialog(null);
      setCreateName('');
      addToast({
        title: vars.type === 'directory' ? 'Folder created' : 'File created',
        description: created.path,
        variant: 'success',
      });
      if (vars.type === 'file') {
        onOpenFile(created.path);
      }
    },
    onError: (err) => {
      addToast({
        title: 'Create failed',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const renameMutation = useMutation({
    mutationFn: (vars: { fromPath: string; toPath: string }) =>
      filesApi.rename({ project_id: projectId, from_path: vars.fromPath, to_path: vars.toPath }),
    onSuccess: (_res, vars) => {
      refreshTree();
      onFileRenamed?.(vars.fromPath, vars.toPath);
      setRenameNode(null);
      addToast({
        title: 'Renamed',
        description: `${vars.fromPath} → ${vars.toPath}`,
        variant: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Rename failed',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (node: FileNode) =>
      filesApi.delete(projectId, node.path, node.type === 'directory'),
    onSuccess: (_res, node) => {
      refreshTree();
      onFileDeleted?.(node.path);
      setDeleteNode(null);
      addToast({
        title: 'Moved to trash',
        description: node.path,
        variant: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Delete failed',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const uploadMutation = useMutation({
    mutationFn: (vars: { file: File; directory: string; overwrite: boolean }) =>
      filesApi.upload({
        projectId,
        directory: vars.directory,
        overwrite: vars.overwrite,
        file: vars.file,
      }),
    onSuccess: (uploaded) => {
      refreshTree();
      setUploadDir(null);
      addToast({
        title: 'File uploaded',
        description: `${uploaded.path} (${formatBytes(uploaded.size)})`,
        variant: 'success',
      });
    },
    onError: (err) => {
      let desc = isApiError(err) ? err.message : 'Unexpected error';
      if (isApiError(err) && err.details && typeof err.details === 'object') {
        const maxBytes = (err.details as { max_bytes?: number }).max_bytes;
        if (maxBytes) {
          desc = `${desc} (max ${formatBytes(maxBytes)})`;
        }
      }
      addToast({
        title: 'Upload failed',
        description: desc,
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!createDialog || !createName.trim()) return;
    const clean = createName.trim().replace(/^\/+/, '');
    const fullPath = createDialog.parentDir ? `${createDialog.parentDir}/${clean}` : clean;
    createMutation.mutate({ path: fullPath, type: createDialog.type });
  };

  const handleRenameSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!renameNode || !renameTo.trim() || renameTo.trim() === renameNode.path) return;
    renameMutation.mutate({ fromPath: renameNode.path, toPath: renameTo.trim() });
  };

  const renderNodes = (nodes: FileNode[], depth: number) =>
    nodes.map((node) => {
      const isDir = node.type === 'directory';
      const isOpen = expanded.has(node.path);
      const children = node.children ?? lazyChildren[node.path];
      const isActive = activePath === node.path;

      return (
        <div key={node.path}>
          <div
            className={cn(
              'group flex items-center justify-between gap-1 rounded px-1.5 py-1 text-xs transition-colors',
              isActive
                ? 'bg-primary/15 font-medium text-primary'
                : 'text-foreground hover:bg-accent/60',
            )}
            style={{ paddingLeft: `${depth * 14 + 6}px` }}
          >
            <button
              type="button"
              onClick={() => (isDir ? void toggleDir(node) : onOpenFile(node.path))}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
            >
              {isDir ? (
                <>
                  {isOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  )}
                  {isOpen ? (
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                  )}
                </>
              ) : (
                <>
                  <span className="w-3.5 shrink-0" />
                  <File className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </>
              )}
              <span className="truncate">{node.name}</span>
            </button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`Actions for ${node.name}`}
                  className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground focus:opacity-100 group-hover:opacity-100 cursor-pointer"
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {isDir && (
                  <>
                    <DropdownMenuItem
                      onSelect={() => {
                        setCreateName('');
                        setCreateDialog({ type: 'file', parentDir: node.path });
                      }}
                    >
                      <FilePlus className="h-3.5 w-3.5" />
                      New file here
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        setCreateName('');
                        setCreateDialog({ type: 'directory', parentDir: node.path });
                      }}
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      New folder here
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        setUploadOverwrite(false);
                        setUploadDir(node.path);
                      }}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Upload file here
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}
                {!isDir && (
                  <DropdownMenuItem
                    onSelect={() => void filesApi.download(projectId, node.path)}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  onSelect={() => {
                    setRenameNode(node);
                    setRenameTo(node.path);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Rename
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => setDeleteNode(node)}
                  className="text-destructive focus:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {isDir && isOpen && (
            <div>
              {loadingDirs.has(node.path) ? (
                <div
                  className="py-1 text-[11px] text-muted-foreground"
                  style={{ paddingLeft: `${(depth + 1) * 14 + 22}px` }}
                >
                  Loading…
                </div>
              ) : children && children.length > 0 ? (
                renderNodes(children, depth + 1)
              ) : (
                <div
                  className="py-1 text-[11px] italic text-muted-foreground"
                  style={{ paddingLeft: `${(depth + 1) * 14 + 22}px` }}
                >
                  Empty folder
                </div>
              )}
            </div>
          )}
        </div>
      );
    });

  const rootChildren = treeQuery.data?.root.children ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Toolbar */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border px-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Explorer
        </span>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            title="New file"
            aria-label="New file"
            onClick={() => {
              setCreateName('');
              setCreateDialog({ type: 'file', parentDir: '' });
            }}
          >
            <FilePlus className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            title="New folder"
            aria-label="New folder"
            onClick={() => {
              setCreateName('');
              setCreateDialog({ type: 'directory', parentDir: '' });
            }}
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            title="Upload file"
            aria-label="Upload file"
            onClick={() => {
              setUploadOverwrite(false);
              setUploadDir('');
            }}
          >
            <Upload className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            title={includeHidden ? 'Hide dotfiles' : 'Show dotfiles'}
            aria-label={includeHidden ? 'Hide dotfiles' : 'Show dotfiles'}
            onClick={() => setIncludeHidden((h) => !h)}
          >
            {includeHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6"
            title="Refresh file tree"
            aria-label="Refresh file tree"
            onClick={refreshTree}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Truncated warning */}
      {treeQuery.data?.truncated && (
        <div className="flex items-center gap-1.5 border-b border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          <span>Tree truncated at {treeQuery.data.entries} entries. Expand folders or search.</span>
        </div>
      )}

      {/* Tree list */}
      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {treeQuery.isPending ? (
          <LoadingState label="Loading files…" />
        ) : treeQuery.error ? (
          <ErrorState error={treeQuery.error} onRetry={() => void treeQuery.refetch()} />
        ) : rootChildren.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            Empty project directory. Create or upload a file to begin.
          </div>
        ) : (
          renderNodes(rootChildren, 0)
        )}
      </div>

      {/* Create File/Folder Dialog */}
      <Dialog open={Boolean(createDialog)} onOpenChange={(o) => !o && setCreateDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {createDialog?.type === 'directory' ? 'New folder' : 'New file'}
            </DialogTitle>
            <DialogDescription>
              {createDialog?.parentDir
                ? `Create inside ${createDialog.parentDir}/`
                : 'Create at project root (nested paths like src/app.py are supported).'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateSubmit} className="space-y-4">
            <Input
              aria-label="Path or name"
              placeholder={createDialog?.type === 'directory' ? 'e.g. src/utils' : 'e.g. hello.py'}
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              required
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateDialog(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Creating…' : 'Create'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Rename Dialog */}
      <Dialog open={Boolean(renameNode)} onOpenChange={(o) => !o && setRenameNode(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename {renameNode?.name}</DialogTitle>
            <DialogDescription>
              Enter the new project-relative path for this {renameNode?.type}.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRenameSubmit} className="space-y-4">
            <Input
              aria-label="New path"
              value={renameTo}
              onChange={(e) => setRenameTo(e.target.value)}
              required
            />
            <DialogFooter>
              <Button variant="outline" onClick={() => setRenameNode(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={renameMutation.isPending}>
                {renameMutation.isPending ? 'Renaming…' : 'Rename'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Upload Dialog */}
      <Dialog open={uploadDir !== null} onOpenChange={(o) => !o && setUploadDir(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Upload file</DialogTitle>
            <DialogDescription>
              Destination: <code className="font-mono">{uploadDir || '/'}</code>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <input
              ref={uploadInputRef}
              type="file"
              aria-label="Choose file to upload"
              className="block w-full text-xs text-foreground file:mr-3 file:rounded-md file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-primary-foreground hover:file:bg-primary/90"
            />
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={uploadOverwrite}
                onChange={(e) => setUploadOverwrite(e.target.checked)}
              />
              Overwrite if file already exists
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUploadDir(null)}>
              Cancel
            </Button>
            <Button
              disabled={uploadMutation.isPending}
              onClick={() => {
                const file = uploadInputRef.current?.files?.[0];
                if (!file || uploadDir === null) {
                  addToast({ title: 'Select a file first', variant: 'warning' });
                  return;
                }
                uploadMutation.mutate({ file, directory: uploadDir, overwrite: uploadOverwrite });
              }}
            >
              {uploadMutation.isPending ? 'Uploading…' : 'Upload'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteNode)}
        onOpenChange={(o) => !o && setDeleteNode(null)}
        title={`Delete "${deleteNode?.name ?? ''}"?`}
        description={
          deleteNode?.type === 'directory'
            ? `This will recursively move "${deleteNode.path}" and all its contents to your workspace .trash directory.`
            : `This will move "${deleteNode?.path ?? ''}" to your workspace .trash directory.`
        }
        confirmLabel="Move to trash"
        destructive
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteNode) deleteMutation.mutate(deleteNode);
        }}
      />
    </div>
  );
}
