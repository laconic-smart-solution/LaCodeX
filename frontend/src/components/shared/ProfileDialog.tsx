import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { isApiError } from '@/api/client';
import { usersApi } from '@/api/endpoints';
import { useAuth } from '@/auth/AuthProvider';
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
import { useUiStore } from '@/stores/ui';
import { LcnKeySection, PasswordSection } from './AccountSecurity';
import { CopyId } from './CopyId';
import { DevicesSection } from './DevicesSection';
import { McpServersSection } from './McpServersSection';
import { StatusBadge } from './StatusBadge';

export function ProfileDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { user, refetchUser, authMode, can } = useAuth();
  const addToast = useUiStore((s) => s.addToast);
  const [displayName, setDisplayName] = useState(user?.display_name ?? '');

  const handleOpenChange = (next: boolean) => {
    if (next && user) setDisplayName(user.display_name);
    onOpenChange(next);
  };

  const mutation = useMutation({
    mutationFn: () => usersApi.updateMe({ display_name: displayName.trim() }),
    onSuccess: async () => {
      await refetchUser();
      addToast({ title: 'Profile updated', variant: 'success' });
      onOpenChange(false);
    },
    onError: (err) => {
      addToast({
        title: 'Failed to update profile',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  if (!user) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    mutation.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Your profile</DialogTitle>
          <DialogDescription>Your LCN API key, password, and account details.</DialogDescription>
        </DialogHeader>
        <LcnKeySection
          open={open}
          prefix={user.lcn_key_prefix}
          onIssued={async () => {
            await refetchUser();
          }}
        />
        {can('local:sessions') && <DevicesSection />}
        {can('local:sessions') && <McpServersSection />}
        {authMode === 'dev' && <PasswordSection />}
        <form onSubmit={handleSubmit} className="space-y-4 border-t border-border pt-4">
          <div className="grid grid-cols-2 gap-3 rounded-md border border-border bg-muted/40 p-3 text-xs">
            <div>
              <div className="text-muted-foreground">Username</div>
              <div className="font-mono font-medium">{user.username}</div>
            </div>
            <div>
              <div className="text-muted-foreground">Employee ID</div>
              <div className="font-mono font-medium">{user.employee_id}</div>
            </div>
            <div>
              <div className="text-muted-foreground">Email</div>
              <div className="truncate font-medium">{user.email}</div>
            </div>
            <div>
              <div className="text-muted-foreground">User ID</div>
              <CopyId id={user.id} />
            </div>
            <div className="col-span-2 flex items-center justify-between border-t border-border/60 pt-2">
              <span className="text-muted-foreground">Claude access eligibility</span>
              <StatusBadge status={user.claude_access_eligible} />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="profile-display-name" className="text-sm font-medium">
              Display name
            </label>
            <Input
              id="profile-display-name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-muted-foreground">Roles</div>
            <div className="flex flex-wrap gap-1.5">
              {user.roles.map((r) => (
                <Badge key={r} variant="default">
                  {r}
                </Badge>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-xs font-medium text-muted-foreground">Permissions</div>
            <div className="flex flex-wrap gap-1">
              {user.permissions.map((p) => (
                <Badge key={p} variant="secondary" className="font-mono text-[11px]">
                  {p}
                </Badge>
              ))}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving…' : 'Save changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
