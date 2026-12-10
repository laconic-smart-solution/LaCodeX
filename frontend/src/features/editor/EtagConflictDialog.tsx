import { AlertTriangle, FileDiff, RefreshCw, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface EtagConflictDialogProps {
  open: boolean;
  filePath: string;
  requestId?: string | null;
  loading?: boolean;
  onReloadTheirs: () => void;
  onOverwriteMine: () => void;
  onViewDiff: () => void;
  onCancel: () => void;
}

export function EtagConflictDialog({
  open,
  filePath,
  requestId,
  loading = false,
  onReloadTheirs,
  onOverwriteMine,
  onViewDiff,
  onCancel,
}: EtagConflictDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
            <AlertTriangle className="h-5 w-5" />
            Save conflict detected
          </DialogTitle>
          <DialogDescription>
            <code className="font-mono text-foreground">{filePath}</code> was modified on disk
            (ETag mismatch) since you opened it. Choose how to resolve the conflict.
          </DialogDescription>
        </DialogHeader>

        {requestId && (
          <p className="text-[11px] font-mono text-muted-foreground">Request ID: {requestId}</p>
        )}

        <div className="grid gap-2 pt-1">
          <Button
            variant="outline"
            className="justify-start gap-2"
            disabled={loading}
            onClick={onViewDiff}
          >
            <FileDiff className="h-4 w-4 text-primary" />
            Compare mine vs. server in Diff Editor
          </Button>
          <Button
            variant="outline"
            className="justify-start gap-2"
            disabled={loading}
            onClick={onReloadTheirs}
          >
            <RefreshCw className="h-4 w-4 text-sky-500" />
            Reload server version (discard my unsaved edits)
          </Button>
          <Button
            variant="destructive"
            className="justify-start gap-2"
            disabled={loading}
            onClick={onOverwriteMine}
          >
            <Upload className="h-4 w-4" />
            Overwrite server version with mine
          </Button>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
