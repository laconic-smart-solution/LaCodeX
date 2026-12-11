import { FolderLock, FolderPlus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { getDesktop } from './desktop';

/** Desktop app only: which folders and drives on this computer Claude may ask to use. */
export function FolderAccess() {
  const pc = getDesktop()?.pc;
  const [folders, setFolders] = useState<string[]>([]);

  useEffect(() => {
    void pc?.folders().then(setFolders);
  }, [pc]);

  if (!pc) return null;

  return (
    <DropdownMenu onOpenChange={(open) => open && void pc.folders().then(setFolders)}>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="xs" variant="outline">
          <FolderLock className="h-3 w-3" />
          PC folders{folders.length > 0 && ` (${folders.length})`}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Claude can ask to use these. You approve each request.
        </DropdownMenuLabel>
        {folders.map((folder) => (
          <DropdownMenuItem
            key={folder}
            aria-label={`Stop sharing ${folder}`}
            onSelect={(event) => {
              event.preventDefault();
              void pc.removeFolder(folder).then(setFolders);
            }}
          >
            <span className="min-w-0 flex-1 truncate font-mono text-xs" title={folder}>
              {folder}
            </span>
            <X className="h-3 w-3" />
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void pc.addFolder().then(setFolders)}>
          <FolderPlus className="h-3.5 w-3.5" />
          Add folder or drive…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
