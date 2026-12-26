import { Bookmark } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useI18n } from '@/i18n';
import type { Chapter } from '@/stores/chapters';

/** Pinned messages of this chat. Shown only when there is at least one. */
export function ChaptersMenu({
  chapters,
  onJump,
}: {
  chapters: Chapter[];
  onJump: (chapter: Chapter) => void;
}) {
  const { t } = useI18n();
  if (chapters.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="xs" variant="secondary" className="absolute right-4 top-2 z-10 shadow-md">
          <Bookmark className="h-3 w-3" />
          {t('message.chapters', { count: chapters.length })}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-h-80 w-72 overflow-y-auto"
        // Focus goes to the message that was picked, not back to this button.
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <DropdownMenuLabel>{t('message.jumpTo')}</DropdownMenuLabel>
        {chapters.map((chapter) => (
          <DropdownMenuItem key={chapter.key} onSelect={() => onJump(chapter)}>
            <span className="truncate">{chapter.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
