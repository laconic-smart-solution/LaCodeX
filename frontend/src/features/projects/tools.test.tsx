import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DockTabStrip } from './DockTabStrip';
import { TOOL_IDS, type ToolId, useToolKeys } from './tools';

function strip(props: Partial<Parameters<typeof DockTabStrip>[0]> = {}) {
  return (
    <DockTabStrip
      tools={[]}
      editorTabs={[]}
      activeId={null}
      maximized={false}
      onSelect={vi.fn()}
      onClose={vi.fn()}
      onAddTool={vi.fn()}
      onToggleMaximized={vi.fn()}
      onHide={vi.fn()}
      {...props}
    />
  );
}

it('lists Changes, Browser, Files and Terminal with line counts and shortcuts', async () => {
  const onAddTool = vi.fn();
  const onOpenMenu = vi.fn();
  render(strip({ onAddTool, onOpenMenu, changes: { additions: 1414, deletions: 545 } }));
  await userEvent.click(screen.getByRole('button', { name: 'Open a panel' }));
  expect(onOpenMenu).toHaveBeenCalledOnce();
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
    'Changes+1,414−545Ctrl+Shift+D',
    'Browser',
    'FilesCtrl+Shift+F',
    'TerminalCtrl+`',
  ]);
  await userEvent.click(screen.getByRole('menuitem', { name: 'Browser' }));
  expect(onAddTool).toHaveBeenCalledWith('preview');
});

it('shows no counts when nothing changed', async () => {
  render(strip({ changes: { additions: 0, deletions: 0 } }));
  await userEvent.click(screen.getByRole('button', { name: 'Open a panel' }));
  expect(screen.getByRole('menuitem', { name: /Changes/ })).toHaveTextContent(/^ChangesCtrl/);
});

function Keys({ open, available }: { open: (tool: ToolId) => void; available?: readonly ToolId[] }) {
  useToolKeys(open, available);
  return <textarea aria-label="message" />;
}

it('opens panels from the keyboard, also while typing', () => {
  const open = vi.fn();
  const { rerender } = render(<Keys open={open} />);
  const box = screen.getByLabelText('message');
  fireEvent.keyDown(box, { key: 'D', code: 'KeyD', ctrlKey: true, shiftKey: true });
  fireEvent.keyDown(box, { key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true });
  fireEvent.keyDown(box, { key: '`', code: 'Backquote', ctrlKey: true });
  fireEvent.keyDown(box, { key: 'f', code: 'KeyF', ctrlKey: true });
  expect(open.mock.calls.flat()).toEqual(['changes', 'files', 'terminal']);

  open.mockClear();
  rerender(<Keys open={open} available={TOOL_IDS.filter((id) => id !== 'terminal')} />);
  fireEvent.keyDown(box, { key: '`', code: 'Backquote', ctrlKey: true });
  expect(open).not.toHaveBeenCalled();
});
