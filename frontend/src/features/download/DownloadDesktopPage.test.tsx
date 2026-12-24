import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { DownloadDesktopPage } from './DownloadDesktopPage';

it('shows the version of each available installer during a partial release', () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const names = ['01.00.01-win-x64.exe', '01.00.00-mac-universal.dmg', '01.00.01-linux-x64.AppImage'];
  client.setQueryData(['desktop-installers'], names.map((name) => ({
    originalFileName: 'Laconic-AI-Workspace-' + name,
    relativePath: 'lacodex/desktop/123/' + name,
    size: 100,
  })));
  render(<QueryClientProvider client={client}><DownloadDesktopPage /></QueryClientProvider>);
  for (const name of names) {
    expect(screen.getByTitle('Laconic-AI-Workspace-' + name)).toHaveTextContent(name.slice(0, 8));
  }
});
