import { describe, expect, it } from 'vitest';
import type { MergedToolItem, TimelineItem } from '@/stores/sessionEvents';
import { formatEditCount, groupChatTimeline, summarizeEdits } from './editSummary';
import { linkifyChatFiles } from './linkifyChatFiles';

function editTool(id: string, path: string, added: string, removed = ''): MergedToolItem {
  return {
    kind: 'tool',
    key: `tool-${id}`,
    tool_use_id: id,
    name: removed ? 'Edit' : 'Write',
    input: removed
      ? { file_path: path, old_string: removed, new_string: added }
      : { file_path: path, content: added },
    status: 'completed',
    createdAt: '2026-12-23T00:00:00Z',
    children: [],
  };
}

describe('Claude-style chat file summaries', () => {
  it('groups edits in one turn and counts added and removed lines', () => {
    const items: TimelineItem[] = [
      editTool('1', 'screen-specifications.md', 'a\nb\nc'),
      editTool('2', 'navigation-system.md', 'new', 'old'),
      {
        kind: 'event',
        key: 'done',
        event: {
          event_id: 'done',
          session_id: 's1',
          sequence: 3,
          type: 'assistant_message',
          data: { content: 'Done' },
          created_at: '2026-12-23T00:00:01Z',
        },
      },
    ];
    const grouped = groupChatTimeline(items);
    expect(grouped[0]?.kind).toBe('edits');
    if (grouped[0]?.kind !== 'edits') throw new Error('expected edits');
    const summary = summarizeEdits(grouped[0].tools);
    expect(summary.files).toHaveLength(2);
    expect(summary.added).toBe(4);
    expect(summary.removed).toBe(1);
    expect(formatEditCount(4000)).toBe('4k');
  });

  it('turns bare file names into markdown links', () => {
    expect(linkifyChatFiles('- PetCare-Practice-Report.docx')).toBe(
      '- [PetCare-Practice-Report.docx](PetCare-Practice-Report.docx)',
    );
    expect(linkifyChatFiles('See `hello.py` and [report](report.pdf)')).toBe(
      'See `hello.py` and [report](report.pdf)',
    );
    expect(linkifyChatFiles('Saved D:\\work\\a.txt')).toBe('Saved [D:\\work\\a.txt](D:/work/a.txt)');
  });

  it('leaves web addresses whole', () => {
    for (const text of ['**https://zenichub.com/en**', 'http://localhost:3000/index.html', 'www.example.com/a.pdf']) {
      expect(linkifyChatFiles(text)).toBe(text);
    }
  });
});
