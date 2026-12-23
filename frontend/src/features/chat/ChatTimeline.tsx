import type { TimelineItem } from '@/stores/sessionEvents';
import { ChatEventItem, type ChatEventItemProps } from './ChatEventItem';
import { EditedFilesCard } from './EditedFilesCard';
import { groupChatTimeline } from './editSummary';

export function ChatTimeline({
  items,
  onOpenFile,
  projectId,
  pendingApprovals,
  submittingApproval,
  onDecideApproval,
}: {
  items: TimelineItem[];
} & Omit<ChatEventItemProps, 'item'>) {
  return (
    <>
      {groupChatTimeline(items).map((item) =>
        item.kind === 'edits' ? (
          <EditedFilesCard key={item.key} tools={item.tools} onOpenFile={onOpenFile} />
        ) : (
          <ChatEventItem
            key={item.key}
            item={item}
            onOpenFile={onOpenFile}
            projectId={projectId}
            pendingApprovals={pendingApprovals}
            submittingApproval={submittingApproval}
            onDecideApproval={onDecideApproval}
          />
        ),
      )}
    </>
  );
}
