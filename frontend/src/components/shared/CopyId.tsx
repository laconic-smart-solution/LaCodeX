import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { cn, copyToClipboard, truncateId } from '@/lib/utils';

export interface CopyIdProps {
  id: string | null | undefined;
  length?: number;
  className?: string;
}

export function CopyId({ id, length = 8, className }: CopyIdProps) {
  const [copied, setCopied] = useState(false);

  if (!id) return <span className="text-muted-foreground">—</span>;

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await copyToClipboard(id);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <span className={cn('inline-flex items-center gap-1 font-mono text-xs', className)} title={id}>
      <span>{truncateId(id, length)}</span>
      <button
        type="button"
        onClick={handleCopy}
        aria-label={`Copy ID ${id}`}
        className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
      >
        {copied ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
      </button>
    </span>
  );
}
