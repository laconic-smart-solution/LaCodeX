import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArchiveRestore,
  Copy,
  ExternalLink,
  FolderInput,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Mail,
  MailOpen,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { sessionsApi } from '@/api/endpoints';
import type { ProjectOut, SessionOut } from '@/api/types';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';
import { toggleId, type SessionPrefs } from '@/lib/sessionPrefs';
import { getDesktop } from '@/platform/desktop';
import { useChaptersStore } from '@/stores/chapters';
import { useUiStore } from '@/stores/ui';
import { ConfirmDialog } from './ConfirmDialog';

function sessionPath(session: SessionOut): string {
  if (session.location === 'local') return `/local/${session.id}`;
  return session.project_id ? `/projects/${session.project_id}?session=${session.id}` : '/projects';
}

export function SessionActionsMenu({
  session,
  prefs,
  projects,
  onPrefs,
}: {
  session: SessionOut;
  prefs: SessionPrefs;
  projects: ProjectOut[];
  onPrefs: (next: SessionPrefs) => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  const [renameOpen, setRenameOpen] = useState(false);
  const [sectionOpen, setSectionOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [title, setTitle] = useState(session.title);
  const [sectionName, setSectionName] = useState('');
  const pinned = prefs.pinned.includes(session.id);
  const unread = prefs.unread.includes(session.id);
  const archived = prefs.archived.includes(session.id);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['sessions'] });
    void queryClient.invalidateQueries({ queryKey: ['sessions', session.id] });
  };

  const rename = useMutation({
    mutationFn: (next: string) => sessionsApi.update(session.id, { title: next }),
    onSuccess: () => {
      refresh();
      setRenameOpen(false);
      addToast({ title: t('session.updated'), variant: 'success' });
    },
    onError: () => addToast({ title: t('session.actionFailed'), variant: 'error' }),
  });

  const move = useMutation({
    mutationFn: (projectId: string) => sessionsApi.update(session.id, { project_id: projectId }),
    onSuccess: () => {
      refresh();
      addToast({ title: t('session.updated'), variant: 'success' });
    },
    onError: () => addToast({ title: t('session.actionFailed'), variant: 'error' }),
  });

  const remove = useMutation({
    mutationFn: () => sessionsApi.delete(session.id),
    onSuccess: () => {
      useChaptersStore.getState().forget(session.id);
      refresh();
      setDeleteOpen(false);
      addToast({ title: t('session.deleted'), variant: 'success' });
      const path = sessionPath(session);
      if (window.location.pathname + window.location.search === path || window.location.pathname === `/local/${session.id}`) {
        navigate('/');
      }
    },
    onError: () => addToast({ title: t('session.actionFailed'), variant: 'error' }),
  });

  const openInNewWindow = () => {
    const path = sessionPath(session);
    const desktop = getDesktop();
    if (desktop?.openWindow) {
      void desktop.openWindow(path);
      return;
    }
    window.open(path, '_blank', 'noopener');
  };

  const copyLink = async () => {
    const origin = getDesktop()?.serverUrl || window.location.origin;
    try {
      await navigator.clipboard.writeText(`${origin.replace(/\/$/, '')}${sessionPath(session)}`);
      addToast({ title: t('session.linkCopied'), variant: 'success' });
    } catch {
      addToast({ title: t('session.copyFailed'), variant: 'error' });
    }
  };

  const setSection = (section: string | null) => {
    const sectionOf = { ...prefs.sectionOf };
    if (section) sectionOf[session.id] = section;
    else delete sectionOf[session.id];
    onPrefs({ ...prefs, sectionOf });
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('session.actions')}
            className="rounded-md p-1 text-muted-foreground opacity-0 hover:bg-background hover:text-foreground group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100"
            onClick={(event) => event.stopPropagation()}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56" onClick={(event) => event.stopPropagation()}>
          <DropdownMenuItem onSelect={openInNewWindow}>
            <ExternalLink className="h-4 w-4" />
            {t('session.openInNewWindow')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onPrefs({ ...prefs, pinned: toggleId(prefs.pinned, session.id, !pinned) })}>
            {pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
            {pinned ? t('session.unpin') : t('session.pin')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => onPrefs({ ...prefs, unread: toggleId(prefs.unread, session.id, !unread) })}
          >
            {unread ? <MailOpen className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
            {unread ? t('session.markRead') : t('session.markUnread')}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              setTitle(session.title);
              setRenameOpen(true);
            }}
          >
            <Pencil className="h-4 w-4" />
            {t('session.rename')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void copyLink()}>
            <Copy className="h-4 w-4" />
            {t('session.copyLink')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <FolderInput className="h-4 w-4" />
              {t('session.moveToSection')}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem onSelect={() => setSection(null)}>{t('session.noSection')}</DropdownMenuItem>
              {prefs.sections.map((section) => (
                <DropdownMenuItem key={section} onSelect={() => setSection(section)}>
                  {section}
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem
                onSelect={() => {
                  setSectionName('');
                  setSectionOpen(true);
                }}
              >
                {t('session.newSection')}
              </DropdownMenuItem>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {session.location !== 'local' && projects.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <FolderInput className="h-4 w-4" />
                {t('session.moveToProject')}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {projects.map((project) => (
                  <DropdownMenuItem key={project.id} onSelect={() => move.mutate(project.id)}>
                    {project.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => onPrefs({ ...prefs, archived: toggleId(prefs.archived, session.id, !archived) })}
          >
            {archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
            {archived ? t('session.unarchive') : t('session.archive')}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive focus:text-destructive"
            onSelect={() => setDeleteOpen(true)}
          >
            <Trash2 className="h-4 w-4" />
            {t('session.delete')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('session.renameTitle')}</DialogTitle>
          </DialogHeader>
          <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={300} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)}>
              {t('session.cancel')}
            </Button>
            <Button
              disabled={!title.trim() || rename.isPending}
              onClick={() => rename.mutate(title.trim())}
            >
              {t('session.renameSave')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={sectionOpen} onOpenChange={setSectionOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('session.sectionTitle')}</DialogTitle>
          </DialogHeader>
          <Input value={sectionName} onChange={(event) => setSectionName(event.target.value)} maxLength={80} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setSectionOpen(false)}>
              {t('session.cancel')}
            </Button>
            <Button
              disabled={!sectionName.trim()}
              onClick={() => {
                const name = sectionName.trim();
                const sections = prefs.sections.includes(name) ? prefs.sections : [...prefs.sections, name];
                onPrefs({
                  ...prefs,
                  sections,
                  sectionOf: { ...prefs.sectionOf, [session.id]: name },
                });
                setSectionOpen(false);
              }}
            >
              {t('session.sectionSave')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('session.deleteTitle')}
        description={t('session.deleteBody')}
        confirmLabel={t('session.delete')}
        cancelLabel={t('session.cancel')}
        destructive
        loading={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}
