import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parsePairs } from './mcpForm';
import { McpServersSection } from './McpServersSection';

function withDesktop(mcp: unknown) {
  (window as unknown as { laconicDesktop: unknown }).laconicDesktop = { localAgent: { mcp }, platform: 'win32' };
}
const wrap = (ui: React.ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>
);

describe('McpServersSection', () => {
  afterEach(() => {
    delete (window as unknown as { laconicDesktop?: unknown }).laconicDesktop;
  });

  it('parses name/value lines', () => {
    expect(parsePairs('A=1\nB=x=y\n', '=')).toEqual({ A: '1', B: 'x=y' });
    expect(parsePairs('Authorization: Bearer t', ':')).toEqual({ Authorization: 'Bearer t' });
    expect(parsePairs('oops', '=')).toBeNull();
  });

  it('is hidden when the desktop app has no MCP support', () => {
    withDesktop(undefined);
    const { container } = render(wrap(<McpServersSection />));
    expect(container).toBeEmptyDOMElement();
  });

  it('lists servers without secret values and sends a new one', async () => {
    const add = vi.fn().mockResolvedValue({ ok: true });
    withDesktop({
      list: vi.fn().mockResolvedValue([
        { name: 'tiktok', type: 'stdio', command: 'cmd', args: ['/c', 'npx'], envKeys: ['API_TOKEN'], headerKeys: [] },
      ]),
      add,
      remove: vi.fn(),
    });
    render(wrap(<McpServersSection />));
    expect(await screen.findByText('tiktok')).toBeInTheDocument();
    expect(screen.getByText(/Saved values: API_TOKEN/)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add server' }));
    await user.type(screen.getByLabelText('Server name'), 'files');
    await user.type(screen.getByLabelText('Command'), 'node');
    await user.type(screen.getByLabelText('Environment variables'), 'KEY=abc');
    await user.click(screen.getAllByRole('button', { name: 'Add server' }).at(-1)!);
    await waitFor(() => expect(add).toHaveBeenCalledWith({ name: 'files', type: 'stdio', command: 'node', args: [], env: { KEY: 'abc' } }));
  });
});
