import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useI18n } from '@/i18n';
import { isApiError } from '@/api/client';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  downloadInstaller,
  formatInstallerSize,
  latestInstaller,
  listInstallers,
  type InstallerFile,
  type PlatformId,
} from '@/features/download/installers';

const PLATFORMS: {
  id: PlatformId;
  extensions: string[];
  name: 'download.windows' | 'download.mac' | 'download.linux';
  hint: 'download.windowsHint' | 'download.macHint' | 'download.linuxHint';
}[] = [
  { id: 'windows', extensions: ['.exe'], name: 'download.windows', hint: 'download.windowsHint' },
  { id: 'mac', extensions: ['.dmg', '.zip'], name: 'download.mac', hint: 'download.macHint' },
  { id: 'linux', extensions: ['.appimage', '.deb'], name: 'download.linux', hint: 'download.linuxHint' },
];

export function DownloadDesktopPage() {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ['desktop-installers'],
    queryFn: listInstallers,
  });

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t('download.title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('download.subtitle')}</p>
      </div>

      {query.isLoading ? (
        <LoadingState label={t('download.title')} />
      ) : query.isError ? (
        <ErrorState error={query.error} />
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {PLATFORMS.map((platform) => {
            const file = latestInstaller(query.data ?? [], platform.extensions);
            return (
              <PlatformCard
                key={platform.id}
                name={t(platform.name)}
                hint={t(platform.hint)}
                file={file}
                action={t('download.action')}
                empty={t('download.empty')}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function PlatformCard({
  name,
  hint,
  file,
  action,
  empty,
}: {
  name: string;
  hint: string;
  file?: InstallerFile;
  action: string;
  empty: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function onDownload() {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    try {
      await downloadInstaller(file);
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Download failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{name}</CardTitle>
        <CardDescription>{hint}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {file ? (
          <>
            <p className="truncate text-sm text-foreground" title={file.originalFileName}>
              {file.originalFileName}
            </p>
            <p className="text-xs text-muted-foreground">{formatInstallerSize(file.size)}</p>
            <Button type="button" disabled={busy} onClick={() => void onDownload()}>
              <Download className="h-4 w-4" />
              {action}
            </Button>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{empty}</p>
        )}
      </CardContent>
    </Card>
  );
}
