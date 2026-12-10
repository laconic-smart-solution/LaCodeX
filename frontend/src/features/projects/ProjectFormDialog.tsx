import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { extractFieldErrors, isApiError } from '@/api/client';
import { projectsApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import type { ProjectOut } from '@/api/types';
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
import { Textarea } from '@/components/ui/textarea';
import { useUiStore } from '@/stores/ui';

const projectSchema = z.object({
  name: z.string().trim().min(1, 'Project name is required').max(120, 'Maximum 120 characters'),
  description: z.string().max(1000, 'Maximum 1000 characters').optional(),
  instructions: z.string().max(20_000, 'Maximum 20,000 characters').optional(),
});

type ProjectFormValues = z.infer<typeof projectSchema>;

export function ProjectFormDialog({
  open,
  onOpenChange,
  project,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project?: ProjectOut | null;
  onSaved?: (saved: ProjectOut) => void;
}) {
  const queryClient = useQueryClient();
  const addToast = useUiStore((s) => s.addToast);
  const isEdit = Boolean(project);

  const form = useForm<ProjectFormValues>({
    resolver: zodResolver(projectSchema),
    defaultValues: {
      name: project?.name ?? '',
      description: project?.description ?? '',
      instructions: project?.instructions ?? '',
    },
  });

  useEffect(() => {
    if (open) {
      form.reset({
        name: project?.name ?? '',
        description: project?.description ?? '',
        instructions: project?.instructions ?? '',
      });
    }
  }, [open, project, form]);

  const mutation = useMutation({
    mutationFn: (values: ProjectFormValues) => {
      const payload = {
        name: values.name,
        description: values.description?.trim() || null,
        instructions: values.instructions?.trim() || null,
      };
      return project ? projectsApi.update(project.id, payload) : projectsApi.create(payload);
    },
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['projects'] });
      if (project) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.project(project.id) });
      }
      addToast({
        title: isEdit ? 'Project updated' : 'Project created',
        description: saved.name,
        variant: 'success',
      });
      onOpenChange(false);
      onSaved?.(saved);
    },
    onError: (err) => {
      const fieldErrors = extractFieldErrors(err);
      for (const [key, msg] of Object.entries(fieldErrors)) {
        if (key === 'name' || key === 'description' || key === 'instructions') {
          form.setError(key, { message: msg });
        }
      }
      addToast({
        title: isEdit ? 'Failed to update project' : 'Failed to create project',
        description: isApiError(err) ? err.message : 'Unexpected error',
        requestId: isApiError(err) ? err.requestId : null,
        variant: 'error',
      });
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? 'Edit project' : 'New project'}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? 'Update project metadata and custom instructions appended to Claude Code.'
              : 'Create a new project directory in your personal workspace.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="project-name" className="text-sm font-medium">
              Name
            </label>
            <Input
              id="project-name"
              placeholder="e.g. billing-service"
              {...form.register('name')}
            />
            {form.formState.errors.name && (
              <p className="text-xs text-destructive">{form.formState.errors.name.message}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="project-description" className="text-sm font-medium">
              Description
            </label>
            <Input
              id="project-description"
              placeholder="Short summary of this project"
              {...form.register('description')}
            />
            {form.formState.errors.description && (
              <p className="text-xs text-destructive">
                {form.formState.errors.description.message}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="project-instructions" className="text-sm font-medium">
              Agent instructions <span className="text-xs text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id="project-instructions"
              rows={5}
              placeholder="Coding conventions, test commands, or architectural notes appended to the Claude Code system prompt..."
              {...form.register('instructions')}
            />
            {form.formState.errors.instructions && (
              <p className="text-xs text-destructive">
                {form.formState.errors.instructions.message}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving…' : isEdit ? 'Save changes' : 'Create project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
