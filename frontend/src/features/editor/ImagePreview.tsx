import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { isApiError } from '@/api/client';
import { filesApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { imageMimeType } from './fileTypes';

export function ImagePreview({ projectId, path }: { projectId: string; path: string }) {
  const image = useQuery({
    queryKey: [...queryKeys.fileContent(projectId, path), 'image'],
    queryFn: () => filesApi.dataUrl(projectId, path, imageMimeType(path) ?? 'image/png'),
    retry: false,
  });

  if (image.isPending) return <LoadingState label={`Opening ${path}…`} />;

  return (
    <div className="flex h-full min-h-0 flex-col items-center gap-3 overflow-auto p-4">
      {image.error ? (
        <p role="alert" className="text-sm text-destructive">
          {isApiError(image.error) ? image.error.message : 'Could not open the image'}
        </p>
      ) : (
        <img
          src={image.data}
          alt={path}
          className="max-h-full min-h-0 max-w-full rounded-lg border border-border object-contain"
        />
      )}
      <Button size="xs" variant="outline" onClick={() => void filesApi.download(projectId, path)}>
        <Download className="h-3 w-3" />
        Download
      </Button>
    </div>
  );
}
