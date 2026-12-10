import { useQuery } from '@tanstack/react-query';
import { FileSearch, Search } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { filesApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
import { ErrorState } from '@/components/shared/ErrorState';
import { LoadingState } from '@/components/shared/LoadingState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export interface FileSearchPaneProps {
  projectId: string;
  onSelectResult: (path: string, line?: number | null) => void;
}

export function FileSearchPane({ projectId, onSelectResult }: FileSearchPaneProps) {
  const [queryInput, setQueryInput] = useState('');
  const [globInput, setGlobInput] = useState('');
  const [regex, setRegex] = useState(false);
  const [submitted, setSubmitted] = useState<{ q: string; regex: boolean; glob: string } | null>(
    null,
  );

  const searchQuery = useQuery({
    queryKey: queryKeys.fileSearch(
      projectId,
      submitted?.q ?? '',
      submitted?.regex ?? false,
      submitted?.glob ?? '',
    ),
    queryFn: () =>
      filesApi.search({
        projectId,
        q: submitted!.q,
        regex: submitted!.regex,
        glob: submitted!.glob || undefined,
      }),
    enabled: Boolean(submitted?.q),
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const q = queryInput.trim();
    if (!q) return;
    setSubmitted({ q, regex, glob: globInput.trim() });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <form onSubmit={handleSubmit} className="space-y-2 border-b border-border p-2">
        <div className="flex gap-1">
          <Input
            aria-label="Search files"
            placeholder="Search text or filename…"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            className="h-8 text-xs"
          />
          <Button type="submit" size="icon" className="h-8 w-8 shrink-0" aria-label="Run search">
            <Search className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Input
            aria-label="Glob filter"
            placeholder="Glob (e.g. *.py)"
            value={globInput}
            onChange={(e) => setGlobInput(e.target.value)}
            className="h-7 text-xs"
          />
          <label className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
            <input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} />
            Regex
          </label>
        </div>
      </form>

      <div className="min-h-0 flex-1 overflow-y-auto p-1">
        {!submitted ? (
          <div className="flex flex-col items-center justify-center px-3 py-8 text-center text-xs text-muted-foreground">
            <FileSearch className="mb-2 h-6 w-6 opacity-50" />
            Search file names and contents across the project.
          </div>
        ) : searchQuery.isPending ? (
          <LoadingState label="Searching…" />
        ) : searchQuery.error ? (
          <ErrorState error={searchQuery.error} onRetry={() => void searchQuery.refetch()} />
        ) : searchQuery.data.results.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-muted-foreground">
            No matches for &ldquo;{submitted.q}&rdquo; ({searchQuery.data.files_scanned} files
            scanned).
          </div>
        ) : (
          <div className="space-y-0.5">
            <div className="flex items-center justify-between px-2 py-1 text-[11px] text-muted-foreground">
              <span>{searchQuery.data.results.length} matches</span>
              {searchQuery.data.truncated && <Badge variant="warning">Truncated</Badge>}
            </div>
            {searchQuery.data.results.map((hit, idx) => (
              <button
                key={`${hit.path}:${hit.line ?? 'name'}:${idx}`}
                type="button"
                onClick={() => onSelectResult(hit.path, hit.line)}
                className="block w-full rounded px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono font-medium text-foreground">{hit.path}</span>
                  {hit.line != null ? (
                    <span className="shrink-0 font-mono text-[11px] text-primary">:{hit.line}</span>
                  ) : (
                    <Badge variant="secondary" className="text-[10px]">
                      file
                    </Badge>
                  )}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                  {hit.preview}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
