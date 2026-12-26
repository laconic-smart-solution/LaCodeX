import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CheckCircle2, KeyRound, Pencil, Plus, Search } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { extractFieldErrors, isApiError } from '@/api/client';
import { usersApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { ClaudeEligibilityStatus, RoleName, UserOut } from '@/api/types';
import { useAuth } from '@/auth/AuthProvider';
import { useI18n } from '@/i18n';
import { CopyId } from '@/components/shared/CopyId';
import { type ColumnDef, DataTable } from '@/components/shared/DataTable';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { copyToClipboard, formatEstimatedUsd, formatShortDate } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

const ALL_ROLES: RoleName[] = ['DEVELOPER', 'AUDITOR', 'INFRA_ADMIN', 'SUPER_ADMIN'];
const ELIGIBILITY_OPTIONS: ClaudeEligibilityStatus[] = ['PENDING', 'APPROVED', 'DENIED'];
const PAGE_SIZE = 25;

export function AdminUsersPage() {
  const { t } = useI18n();
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);

  const canWrite = can('users:write');
  const canAssignRoles = can('roles:assign');

  // Filters
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [activeFilter, setActiveFilter] = useState<'all' | 'true' | 'false'>('all');
  const [offset, setOffset] = useState(0);

  // Create user dialog
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [newEmpId, setNewEmpId] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newDeptCode, setNewDeptCode] = useState('');
  const [newBudget, setNewBudget] = useState('');
  const [newRoles, setNewRoles] = useState<RoleName[]>(['DEVELOPER']);
  const [newEligibility, setNewEligibility] = useState<ClaudeEligibilityStatus>('PENDING');
  const [newEligibilityNote, setNewEligibilityNote] = useState('');
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});

  // Edit user dialog
  const [editingUser, setEditingUser] = useState<UserOut | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editDeptCode, setEditDeptCode] = useState('');
  const [editActive, setEditActive] = useState(true);
  const [newPassword, setNewPassword] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editBudget, setEditBudget] = useState('');
  const [editRoles, setEditRoles] = useState<RoleName[]>([]);
  const [editEligibility, setEditEligibility] = useState<ClaudeEligibilityStatus>('PENDING');
  const [editEligibilityNote, setEditEligibilityNote] = useState('');
  const [approvingUserId, setApprovingUserId] = useState<string | null>(null);

  const [claudeKeyUser, setClaudeKeyUser] = useState<UserOut | null>(null);
  const [claudeKeyValue, setClaudeKeyValue] = useState('');
  const [lcnUser, setLcnUser] = useState<UserOut | null>(null);
  const [issuedLcnKey, setIssuedLcnKey] = useState<string | null>(null);
  const [lcnCopied, setLcnCopied] = useState(false);

  // Create department dialog
  const [deptDialogOpen, setDeptDialogOpen] = useState(false);
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptDesc, setDeptDesc] = useState('');

  const listParams = {
    search: search.trim() || undefined,
    department: department || undefined,
    active: activeFilter === 'all' ? undefined : activeFilter === 'true',
    limit: PAGE_SIZE,
    offset,
  };

  const usersQuery = useQuery({
    queryKey: queryKeys.adminUsers(listParams),
    queryFn: () => usersApi.list(listParams),
  });

  const deptsQuery = useQuery({
    queryKey: queryKeys.departments,
    queryFn: () => usersApi.listDepartments(),
  });

  const createUserMutation = useMutation({
    mutationFn: async () => {
      const created = await usersApi.create({
        employee_id: newEmpId.trim(),
        username: newUsername.trim(),
        email: newEmail.trim(),
        display_name: newDisplayName.trim(),
        department_code: newDeptCode || null,
        roles: newRoles,
        monthly_budget_usd: newBudget.trim() ? newBudget.trim() : null,
        claude_access_eligible: newEligibility,
        claude_eligibility_note: newEligibilityNote.trim() || null,
      });
      if (newPassword) await usersApi.setPassword(created.id, newPassword);
      return created;
    },
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      setCreateUserOpen(false);
      setNewEmpId('');
      setNewPassword('');
      setNewUsername('');
      setNewEmail('');
      setNewDisplayName('');
      setNewDeptCode('');
      setNewBudget('');
      setNewRoles(['DEVELOPER']);
      setNewEligibility('PENDING');
      setNewEligibilityNote('');
      setCreateErrors({});
      addToast({
        title: 'User created',
        description: `@${created.username} (workspace provisioned)`,
        variant: 'success',
      });
    },
    onError: (err) => {
      setCreateErrors(extractFieldErrors(err));
      addToast({
        title: 'Could not create user',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const updateUserMutation = useMutation({
    mutationFn: async () => {
      if (!editingUser) throw new Error('No user');
      // Sent only when changed: resending a role the API does not know would block every other edit.
      const rolesChanged = [...editRoles].sort().join() !== [...editingUser.roles].sort().join();
      if (editPassword) await usersApi.setPassword(editingUser.id, editPassword);
      return usersApi.update(editingUser.id, {
        display_name: editDisplayName.trim() || null,
        email: editEmail.trim() || null,
        department_code: editDeptCode || null,
        is_active: editActive,
        monthly_budget_usd: editBudget.trim() ? editBudget.trim() : null,
        roles: canAssignRoles && rolesChanged ? editRoles : undefined,
        claude_access_eligible: editEligibility,
        claude_eligibility_note: editEligibilityNote.trim() || null,
      });
    },
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      setEditingUser(null);
      addToast({ title: 'User updated', description: `@${updated.username}`, variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not update user',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const approveClaudeMutation = useMutation({
    mutationFn: (u: UserOut) =>
      usersApi.update(u.id, {
        claude_access_eligible: 'APPROVED',
        claude_eligibility_note: 'Approved by admin',
      }),
    onMutate: (u) => setApprovingUserId(u.id),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      addToast({
        title: 'Claude access approved',
        description: `@${updated.username} can now use local Claude Code sessions.`,
        variant: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Could not approve Claude access',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
    onSettled: () => setApprovingUserId(null),
  });

  const saveClaudeKeyMutation = useMutation({
    mutationFn: () => {
      if (!claudeKeyUser) throw new Error('No user');
      return usersApi.setClaudeKey(claudeKeyUser.id, claudeKeyValue.trim());
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      setClaudeKeyValue('');
      setClaudeKeyUser((current) =>
        current ? { ...current, claude_key_hint: data.hint } : current,
      );
      addToast({
        title: 'Claude API key saved',
        description: data.hint ? `Stored encrypted. Ends in ${data.hint}.` : undefined,
        variant: 'success',
      });
    },
    onError: (err) => {
      addToast({
        title: 'Could not save the Claude key',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const removeClaudeKeyMutation = useMutation({
    mutationFn: () => {
      if (!claudeKeyUser) throw new Error('No user');
      return usersApi.removeClaudeKey(claudeKeyUser.id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      setClaudeKeyUser((current) => (current ? { ...current, claude_key_hint: null } : current));
      addToast({ title: 'Claude API key removed', variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not remove the Claude key',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const generateLcnMutation = useMutation({
    mutationFn: () => {
      if (!lcnUser) throw new Error('No user');
      return usersApi.generateLcnKey(lcnUser.id);
    },
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      setIssuedLcnKey(data.api_key);
      setLcnCopied(false);
      setLcnUser((current) => (current ? { ...current, lcn_key_prefix: data.prefix } : current));
    },
    onError: (err) => {
      addToast({
        title: 'Could not generate the LCN key',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  const createDeptMutation = useMutation({
    mutationFn: () =>
      usersApi.createDepartment({
        code: deptCode.trim(),
        name: deptName.trim(),
        description: deptDesc.trim() || null,
      }),
    onSuccess: (d) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.departments });
      setDeptDialogOpen(false);
      setDeptCode('');
      setDeptName('');
      setDeptDesc('');
      addToast({ title: 'Department created', description: `${d.code} — ${d.name}`, variant: 'success' });
    },
    onError: (err) => {
      addToast({
        title: 'Could not create department',
        description: isApiError(err) ? err.message : 'Unexpected error',
        variant: 'error',
      });
    },
  });

  const openClaudeKey = (u: UserOut) => {
    setClaudeKeyUser(u);
    setClaudeKeyValue('');
  };

  const openLcnKey = (u: UserOut) => {
    setLcnUser(u);
    setIssuedLcnKey(null);
    setLcnCopied(false);
  };

  const openEditUser = (u: UserOut) => {
    setEditingUser(u);
    setEditPassword('');
    setEditDisplayName(u.display_name);
    setEditEmail(u.email);
    setEditDeptCode(u.department?.code ?? '');
    setEditActive(u.is_active);
    setEditBudget(u.monthly_budget_usd ?? '');
    setEditRoles(u.roles as RoleName[]);
    setEditEligibility(
      (u.claude_access_eligible as ClaudeEligibilityStatus) || 'PENDING',
    );
    setEditEligibilityNote(u.claude_eligibility_note ?? '');
  };

  const toggleRole = (list: RoleName[], setList: (next: RoleName[]) => void, role: RoleName) => {
    setList(list.includes(role) ? list.filter((r) => r !== role) : [...list, role]);
  };

  const columns: ColumnDef<UserOut>[] = [
    {
      key: 'user',
      header: 'User',
      cell: (u) => (
        <Link to={`/admin/users/${u.id}`} className="block hover:underline">
          <div className="font-medium text-foreground">{u.display_name}</div>
          <div className="font-mono text-xs text-muted-foreground">
            @{u.username} · {u.employee_id}
          </div>
        </Link>
      ),
    },
    {
      key: 'email',
      header: 'Email',
      cell: (u) => <span className="text-xs">{u.email}</span>,
    },
    {
      key: 'dept',
      header: 'Department',
      cell: (u) =>
        u.department ? (
          <Badge variant="outline">{u.department.code}</Badge>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: 'roles',
      header: 'Roles',
      cell: (u) => (
        <div className="flex flex-wrap gap-1">
          {u.roles.map((r) => (
            <Badge key={r} variant="secondary" className="text-[11px]">
              {r}
            </Badge>
          ))}
        </div>
      ),
    },
    {
      key: 'budget',
      header: 'Monthly Budget (Est.)',
      cell: (u) => (
        <span className="font-mono text-xs">
          {u.monthly_budget_usd ? formatEstimatedUsd(u.monthly_budget_usd) : 'Default'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      cell: (u) => <StatusBadge status={u.is_active ? 'ACTIVE' : 'INACTIVE'} />,
    },
    {
      key: 'claude_eligibility',
      header: 'Claude Access',
      cell: (u) => (
        <div className="space-y-0.5">
          <StatusBadge status={u.claude_access_eligible || 'PENDING'} />
          {u.claude_eligibility_note && (
            <div className="max-w-[160px] truncate text-[10px] text-muted-foreground" title={u.claude_eligibility_note}>
              {u.claude_eligibility_note}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'claude_key',
      header: 'Claude key',
      cell: (u) =>
        u.claude_key_hint ? (
          <span className="font-mono text-xs">…{u.claude_key_hint}</span>
        ) : (
          <span className="text-xs text-muted-foreground">Not set</span>
        ),
    },
    {
      key: 'lcn_key',
      header: 'LCN key',
      cell: (u) =>
        u.lcn_key_prefix ? (
          <span className="font-mono text-xs">{u.lcn_key_prefix}…</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      key: 'last_login',
      header: 'Last Login',
      cell: (u) => <span className="text-xs text-muted-foreground">{formatShortDate(u.last_login_at)}</span>,
    },
    {
      key: 'id',
      header: 'ID',
      cell: (u) => <CopyId id={u.id} />,
    },
    ...(canWrite
      ? [
          {
            key: 'actions',
            header: '',
            cell: (u: UserOut) => (
              <div className="flex items-center justify-end gap-1.5">
                {u.claude_access_eligible !== 'APPROVED' && (
                  <Button
                    variant="outline"
                    size="xs"
                    className="border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/15 hover:text-emerald-300"
                    aria-label={`Approve ${u.username}`}
                    disabled={approvingUserId === u.id}
                    onClick={() => approveClaudeMutation.mutate(u)}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {approvingUserId === u.id ? 'Approving…' : 'Approve'}
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="xs"
                  aria-label={`Set Claude key for ${u.username}`}
                  onClick={() => openClaudeKey(u)}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Set Claude key
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  aria-label={`Generate LCN key for ${u.username}`}
                  onClick={() => openLcnKey(u)}
                >
                  LCN key
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={`Edit ${u.username}`}
                  onClick={() => openEditUser(u)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  Edit
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    createUserMutation.mutate();
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-[28px] font-semibold tracking-tight">{t('admin.users')}</h1>
          <p className="text-sm text-muted-foreground">
            {canWrite
              ? 'Manage accounts, roles, and each user’s Claude key and Laconic API key.'
              : 'Read-only directory of platform users and departments.'}
          </p>
        </div>
        {canWrite && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setDeptDialogOpen(true)}>
              <Building2 className="h-3.5 w-3.5" />
              New department
            </Button>
            <Button size="sm" onClick={() => setCreateUserOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              Create user
            </Button>
          </div>
        )}
      </div>

      {/* Departments bar */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Departments ({deptsQuery.data?.length ?? 0})</CardTitle>
        </CardHeader>
        <CardContent>
          {deptsQuery.data && deptsQuery.data.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {deptsQuery.data.map((d) => (
                <Badge key={d.id} variant="outline" className="gap-1.5 py-1">
                  <span className="font-mono font-semibold">{d.code}</span>
                  <span>{d.name}</span>
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">No departments created yet.</p>
          )}
        </CardContent>
      </Card>

      {/* Filters */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Directory</CardTitle>
          <CardDescription>Filter by username, email, department, or active state</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Search users"
                placeholder="Search username, email, name…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setOffset(0);
                }}
                className="pl-8"
              />
            </div>
            <SelectNative
              aria-label="Filter by department"
              value={department}
              onChange={(e) => {
                setDepartment(e.target.value);
                setOffset(0);
              }}
            >
              <option value="">All departments</option>
              {(deptsQuery.data ?? []).map((d) => (
                <option key={d.id} value={d.code}>
                  {d.code} — {d.name}
                </option>
              ))}
            </SelectNative>
            <SelectNative
              aria-label="Filter by status"
              value={activeFilter}
              onChange={(e) => {
                setActiveFilter(e.target.value as 'all' | 'true' | 'false');
                setOffset(0);
              }}
            >
              <option value="all">All statuses</option>
              <option value="true">Active only</option>
              <option value="false">Inactive only</option>
            </SelectNative>
          </div>

          <DataTable
            columns={columns}
            items={usersQuery.data?.items ?? []}
            total={usersQuery.data?.total ?? 0}
            limit={PAGE_SIZE}
            offset={offset}
            onPageChange={setOffset}
            getRowKey={(u) => u.id}
            isLoading={usersQuery.isPending}
            error={usersQuery.error}
            onRetry={() => void usersQuery.refetch()}
          />
        </CardContent>
      </Card>

      {/* Create User Dialog */}
      {canWrite && (
        <Dialog open={createUserOpen} onOpenChange={setCreateUserOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Create user</DialogTitle>
              <DialogDescription>
                Provisions the user account and their personal workspace automatically.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleCreateSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="cu-emp" className="text-xs font-medium">
                    Employee ID
                  </label>
                  <Input
                    id="cu-emp"
                    value={newEmpId}
                    onChange={(e) => setNewEmpId(e.target.value)}
                    placeholder="EMP-1001"
                    required
                  />
                  {createErrors.employee_id && (
                    <p className="text-xs text-destructive">{createErrors.employee_id}</p>
                  )}
                </div>
                <div className="space-y-1">
                  <label htmlFor="cu-username" className="text-xs font-medium">
                    Username
                  </label>
                  <Input
                    id="cu-username"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="bob"
                    required
                  />
                  {createErrors.username && (
                    <p className="text-xs text-destructive">{createErrors.username}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="cu-email" className="text-xs font-medium">
                    Email
                  </label>
                  <Input
                    id="cu-email"
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="bob@example.com"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="cu-display" className="text-xs font-medium">
                    Display name
                  </label>
                  <Input
                    id="cu-display"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="Bob Nguyen"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="cu-dept" className="text-xs font-medium">
                    Department
                  </label>
                  <SelectNative
                    id="cu-dept"
                    value={newDeptCode}
                    onChange={(e) => setNewDeptCode(e.target.value)}
                  >
                    <option value="">None</option>
                    {(deptsQuery.data ?? []).map((d) => (
                      <option key={d.id} value={d.code}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </SelectNative>
                </div>
                <div className="space-y-1">
                  <label htmlFor="cu-budget" className="text-xs font-medium">
                    Monthly budget USD (est.)
                  </label>
                  <Input
                    id="cu-budget"
                    type="number"
                    step="0.01"
                    min="0"
                    value={newBudget}
                    onChange={(e) => setNewBudget(e.target.value)}
                    placeholder="Default"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="new-user-password" className="text-xs font-medium">
                  Password
                </label>
                <Input
                  id="new-user-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={7}
                  maxLength={128}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="They cannot sign in without one"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="cu-eligibility" className="text-xs font-medium">
                    Claude access eligibility
                  </label>
                  <SelectNative
                    id="cu-eligibility"
                    value={newEligibility}
                    onChange={(e) => setNewEligibility(e.target.value as ClaudeEligibilityStatus)}
                  >
                    {ELIGIBILITY_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </SelectNative>
                </div>
                <div className="space-y-1">
                  <label htmlFor="cu-eligibility-note" className="text-xs font-medium">
                    Eligibility note
                  </label>
                  <Input
                    id="cu-eligibility-note"
                    value={newEligibilityNote}
                    onChange={(e) => setNewEligibilityNote(e.target.value)}
                    placeholder="e.g. Compliance ticket #123"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-medium">Roles</div>
                <div className="flex flex-wrap gap-3">
                  {ALL_ROLES.map((role) => (
                    <label key={role} className="flex items-center gap-1.5 text-xs">
                      <input
                        type="checkbox"
                        checked={newRoles.includes(role)}
                        onChange={() => toggleRole(newRoles, setNewRoles, role)}
                        disabled={role === 'SUPER_ADMIN' && !canAssignRoles}
                      />
                      {role}
                    </label>
                  ))}
                </div>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={() => setCreateUserOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={createUserMutation.isPending}>
                  {createUserMutation.isPending ? 'Creating…' : 'Create user'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {/* Edit User Dialog */}
      {canWrite && (
        <Dialog open={Boolean(editingUser)} onOpenChange={(o) => !o && setEditingUser(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Edit @{editingUser?.username}</DialogTitle>
              <DialogDescription>Update profile, status, budget, and roles.</DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateUserMutation.mutate();
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="eu-display" className="text-xs font-medium">
                    Display name
                  </label>
                  <Input
                    id="eu-display"
                    value={editDisplayName}
                    onChange={(e) => setEditDisplayName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="eu-email" className="text-xs font-medium">
                    Email
                  </label>
                  <Input
                    id="eu-email"
                    type="email"
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="eu-dept" className="text-xs font-medium">
                    Department
                  </label>
                  <SelectNative
                    id="eu-dept"
                    value={editDeptCode}
                    onChange={(e) => setEditDeptCode(e.target.value)}
                  >
                    <option value="">None</option>
                    {(deptsQuery.data ?? []).map((d) => (
                      <option key={d.id} value={d.code}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </SelectNative>
                </div>
                <div className="space-y-1">
                  <label htmlFor="eu-budget" className="text-xs font-medium">
                    Monthly budget USD (est.)
                  </label>
                  <Input
                    id="eu-budget"
                    type="number"
                    step="0.01"
                    min="0"
                    value={editBudget}
                    onChange={(e) => setEditBudget(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="edit-user-password" className="text-xs font-medium">
                  Set a new password
                </label>
                <Input
                  id="edit-user-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={7}
                  maxLength={128}
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder="Leave empty to keep the current one"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="eu-eligibility" className="text-xs font-medium">
                    Claude access eligibility
                  </label>
                  <SelectNative
                    id="eu-eligibility"
                    value={editEligibility}
                    onChange={(e) => setEditEligibility(e.target.value as ClaudeEligibilityStatus)}
                  >
                    {ELIGIBILITY_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </SelectNative>
                </div>
                <div className="space-y-1">
                  <label htmlFor="eu-eligibility-note" className="text-xs font-medium">
                    Eligibility note
                  </label>
                  <Input
                    id="eu-eligibility-note"
                    value={editEligibilityNote}
                    onChange={(e) => setEditEligibilityNote(e.target.value)}
                    placeholder="Reason / compliance ticket"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                />
                Account active
              </label>

              {canAssignRoles && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium">Roles</div>
                  <div className="flex flex-wrap gap-3">
                    {ALL_ROLES.map((role) => (
                      <label key={role} className="flex items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={editRoles.includes(role)}
                          onChange={() => toggleRole(editRoles, setEditRoles, role)}
                        />
                        {role}
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <DialogFooter>
                <Button variant="outline" onClick={() => setEditingUser(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={updateUserMutation.isPending}>
                  {updateUserMutation.isPending ? 'Saving…' : 'Save changes'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {canWrite && (
        <Dialog
          open={Boolean(claudeKeyUser)}
          onOpenChange={(o) => {
            if (!o) {
              setClaudeKeyUser(null);
              setClaudeKeyValue('');
            }
          }}
        >
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>Set Claude key for @{claudeKeyUser?.username}</DialogTitle>
              <DialogDescription>
                The real Anthropic key used when this account calls Claude. It is stored encrypted and is never
                shown again.
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (claudeKeyValue.trim()) saveClaudeKeyMutation.mutate();
              }}
              className="space-y-3"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Current key</span>
                <span className="font-mono">
                  {claudeKeyUser?.claude_key_hint ? `…${claudeKeyUser.claude_key_hint}` : 'Not set'}
                </span>
              </div>
              <div className="space-y-1">
                <label htmlFor="admin-claude-key" className="text-xs font-medium">
                  Claude API key
                </label>
                <Input
                  id="admin-claude-key"
                  type="password"
                  autoComplete="off"
                  value={claudeKeyValue}
                  onChange={(e) => setClaudeKeyValue(e.target.value)}
                  placeholder="sk-ant-…"
                />
              </div>
              <DialogFooter>
                {claudeKeyUser?.claude_key_hint && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={removeClaudeKeyMutation.isPending}
                    onClick={() => removeClaudeKeyMutation.mutate()}
                  >
                    {removeClaudeKeyMutation.isPending ? 'Removing…' : 'Remove'}
                  </Button>
                )}
                <Button type="submit" disabled={!claudeKeyValue.trim() || saveClaudeKeyMutation.isPending}>
                  {saveClaudeKeyMutation.isPending ? 'Saving…' : 'Save key'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {canWrite && (
        <Dialog
          open={Boolean(lcnUser)}
          onOpenChange={(o) => {
            if (!o) {
              setLcnUser(null);
              setIssuedLcnKey(null);
              setLcnCopied(false);
            }
          }}
        >
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>LCN key for @{lcnUser?.username}</DialogTitle>
              <DialogDescription>
                Give this key to the user once. They send it to Laconic; Laconic calls Claude with the real Claude
                key. Generating a new key stops the previous one.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Stored prefix</span>
                <span className="font-mono">
                  {lcnUser?.lcn_key_prefix ? `${lcnUser.lcn_key_prefix}…` : 'Not generated'}
                </span>
              </div>
              {issuedLcnKey ? (
                <div className="space-y-2">
                  <label htmlFor="issued-lcn-key" className="text-xs font-medium">
                    Copy this key now. It will not be shown again.
                  </label>
                  <Input id="issued-lcn-key" readOnly value={issuedLcnKey} className="font-mono text-xs" />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      void copyToClipboard(issuedLcnKey).then((ok) => setLcnCopied(ok));
                    }}
                  >
                    {lcnCopied ? 'Copied' : 'Copy key'}
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  disabled={generateLcnMutation.isPending}
                  onClick={() => generateLcnMutation.mutate()}
                >
                  {generateLcnMutation.isPending
                    ? 'Generating…'
                    : lcnUser?.lcn_key_prefix
                      ? 'Regenerate LCN key'
                      : 'Generate LCN key'}
                </Button>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}

      {/* Create Department Dialog */}
      {canWrite && (
        <Dialog open={deptDialogOpen} onOpenChange={setDeptDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>New department</DialogTitle>
              <DialogDescription>Add an organizational department code and name.</DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (deptCode.trim() && deptName.trim()) createDeptMutation.mutate();
              }}
              className="space-y-3"
            >
              <div className="space-y-1">
                <label htmlFor="dept-code" className="text-xs font-medium">
                  Code
                </label>
                <Input
                  id="dept-code"
                  value={deptCode}
                  onChange={(e) => setDeptCode(e.target.value)}
                  placeholder="ENG"
                  required
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="dept-name" className="text-xs font-medium">
                  Name
                </label>
                <Input
                  id="dept-name"
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                  placeholder="Engineering"
                  required
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="dept-desc" className="text-xs font-medium">
                  Description <span className="text-muted-foreground">(optional)</span>
                </label>
                <Input
                  id="dept-desc"
                  value={deptDesc}
                  onChange={(e) => setDeptDesc(e.target.value)}
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDeptDialogOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={createDeptMutation.isPending}>
                  {createDeptMutation.isPending ? 'Creating…' : 'Create'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
