import { useQuery } from '@tanstack/react-query';
import { FileText, Paperclip, X } from 'lucide-react';
import { useRef } from 'react';
import { filesApi } from '@/api/endpoints';
import { Button } from '@/components/ui/button';
import { formatBytes } from '@/lib/utils';
import type { MessageAttachment } from '@/realtime/types';
import { imageType, type PendingAttachment, sentPreviews } from './useAttachments';

export function AttachButton({
  onFiles,
  disabled,
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="attach-input"
        onChange={(e) => {
          onFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="h-7 w-7 shrink-0"
        aria-label="Add files or photos"
        title="Add files or photos"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <Paperclip className="h-4 w-4" />
      </Button>
    </>
  );
}

function Chip({
  name,
  size,
  preview,
  onRemove,
}: {
  name: string;
  size: number;
  preview?: string;
  onRemove?: () => void;
}) {
  return (
    <div className="flex max-w-56 items-center gap-2 rounded-lg border border-border bg-secondary p-1.5 text-secondary-foreground">
      {preview ? (
        <img src={preview} alt="" className="h-10 w-10 shrink-0 rounded-md object-cover" />
      ) : (
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted">
          <FileText className="h-4 w-4" />
        </span>
      )}
      <span className="min-w-0 text-left text-[11px]">
        <span className="block truncate font-medium" title={name}>
          {name}
        </span>
        <span className="block opacity-70">{formatBytes(size)}</span>
      </span>
      {onRemove && (
        <button
          type="button"
          aria-label={`Remove ${name}`}
          onClick={onRemove}
          className="rounded p-1 hover:bg-muted"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

export function PendingAttachments({
  items,
  onRemove,
}: {
  items: PendingAttachment[];
  onRemove: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2 p-1">
      {items.map((i) => (
        <Chip
          key={i.id}
          name={i.file.name}
          size={i.file.size}
          preview={i.preview}
          onRemove={() => onRemove(i.id)}
        />
      ))}
    </div>
  );
}

function SentAttachment({ file, projectId }: { file: MessageAttachment; projectId?: string }) {
  const known = sentPreviews.get(file.path);
  const type = imageType(file.name);
  const { data } = useQuery({
    queryKey: ['attachment', projectId, file.path],
    queryFn: () => filesApi.dataUrl(projectId!, file.path, type!),
    enabled: Boolean(!known && type && projectId),
    staleTime: Infinity,
    retry: false,
  });
  return <Chip name={file.name} size={file.size} preview={known ?? data} />;
}

export function SentAttachments({
  files,
  projectId,
}: {
  files: MessageAttachment[];
  projectId?: string;
}) {
  return (
    <div className="mb-1.5 flex flex-wrap justify-end gap-2">
      {files.map((f) => (
        <SentAttachment key={f.path} file={f} projectId={projectId} />
      ))}
    </div>
  );
}
