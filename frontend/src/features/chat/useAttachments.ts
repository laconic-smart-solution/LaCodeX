import { type ClipboardEvent, type DragEvent, useCallback, useState } from 'react';
import { formatBytes } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

export const imageType = (name: string) => IMAGE_TYPES[name.split('.').pop()?.toLowerCase() ?? ''];

/** A file name that is valid on Windows and inside the server's sandbox. */
export function safeFileName(name: string): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .slice(-100);
  if (!cleaned) return 'file';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

export interface PendingAttachment {
  id: string;
  file: File;
  preview?: string;
}

/** Thumbnails of images sent from this page, by stored path. */
export const sentPreviews = new Map<string, string>();

export function rememberPreview(path: string, preview: string | undefined): void {
  if (preview) sentPreviews.set(path, preview);
}

/** Files picked, pasted or dropped on a composer and not yet sent. */
export function useAttachments(enabled: boolean, initial: PendingAttachment[] = []) {
  const [items, setItems] = useState(initial);
  const addToast = useUiStore((s) => s.addToast);
  const held = items.length;

  const add = useCallback(
    (files: Iterable<File>) => {
      let room = MAX_ATTACHMENTS - held;
      for (const file of files) {
        if (file.size > MAX_ATTACHMENT_BYTES || room <= 0) {
          addToast({
            title: `Could not attach ${file.name}`,
            description: `Up to ${MAX_ATTACHMENTS} files of ${formatBytes(MAX_ATTACHMENT_BYTES)} each.`,
            variant: 'warning',
          });
          continue;
        }
        room -= 1;
        const item: PendingAttachment = { id: crypto.randomUUID(), file };
        setItems((all) => [...all, item]);
        if (imageType(file.name)) {
          const reader = new FileReader();
          reader.onload = () =>
            setItems((all) =>
              all.map((i) => (i.id === item.id ? { ...i, preview: String(reader.result) } : i)),
            );
          reader.readAsDataURL(file);
        }
      }
    },
    [addToast, held],
  );

  const remove = useCallback((id: string) => setItems((all) => all.filter((i) => i.id !== id)), []);
  const clear = useCallback(() => setItems([]), []);

  const onPaste = (e: ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files);
    // Office puts a picture of the copied cells next to the text: paste the text, not the picture.
    if (!enabled || files.length === 0 || e.clipboardData.types.includes('text/plain')) return;
    e.preventDefault();
    add(files);
  };
  const dropProps = {
    onDragOver: (e: DragEvent) => {
      if (enabled && e.dataTransfer.types.includes('Files')) e.preventDefault();
    },
    onDrop: (e: DragEvent) => {
      if (!enabled || e.dataTransfer.files.length === 0) return;
      e.preventDefault();
      add(Array.from(e.dataTransfer.files));
    },
  };

  return { items, add, remove, clear, setItems, onPaste, dropProps };
}
