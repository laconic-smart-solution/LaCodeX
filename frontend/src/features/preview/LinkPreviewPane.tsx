import { ArrowLeft, ArrowRight, ExternalLink, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { openExternalLink } from '@/lib/externalLinks';
import { getDesktop } from '@/platform/desktop';
import { safeHttpUrl } from './previewUrl';

export function LinkPreviewPane({ url, active }: { url: string | null; active: boolean }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const desktopPreview = getDesktop()?.preview;
  const safeUrl = url ? safeHttpUrl(url) : null;
  const [address, setAddress] = useState(safeUrl ?? '');
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);

  useEffect(() => {
    setAddress(safeUrl ?? '');
  }, [safeUrl]);

  useEffect(() => {
    if (!desktopPreview) return;
    return desktopPreview.onState((state) => {
      setAddress(state.url);
      setCanGoBack(state.canGoBack);
      setCanGoForward(state.canGoForward);
    });
  }, [desktopPreview]);

  useEffect(() => {
    if (!desktopPreview || !safeUrl) return;
    void desktopPreview.open(safeUrl);
  }, [desktopPreview, safeUrl]);

  useEffect(() => {
    if (!desktopPreview) return;
    const host = hostRef.current;
    const sendBounds = () => {
      if (!active || !host) {
        void desktopPreview.setBounds({ x: 0, y: 0, width: 0, height: 0 });
        return;
      }
      const rect = host.getBoundingClientRect();
      void desktopPreview.setBounds({
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
    };
    sendBounds();
    const frame = window.requestAnimationFrame(sendBounds);
    const observer = host ? new ResizeObserver(sendBounds) : null;
    if (host && observer) observer.observe(host);
    window.addEventListener('resize', sendBounds);
    window.visualViewport?.addEventListener('resize', sendBounds);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', sendBounds);
      window.visualViewport?.removeEventListener('resize', sendBounds);
      void desktopPreview.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    };
  }, [desktopPreview, active, safeUrl]);

  useEffect(() => {
    return () => {
      void desktopPreview?.close();
    };
  }, [desktopPreview]);

  if (!safeUrl) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center text-xs text-muted-foreground">
        Click a link in the chat to open it here.
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border bg-card px-2">
        {desktopPreview && (
          <>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              aria-label="Back"
              disabled={!canGoBack}
              onClick={() => void desktopPreview.back()}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              aria-label="Forward"
              disabled={!canGoForward}
              onClick={() => void desktopPreview.forward()}
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              aria-label="Reload"
              onClick={() => void desktopPreview.reload()}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
        <div className="min-w-0 flex-1 truncate px-1 font-mono text-[11px] text-muted-foreground" title={address}>
          {address}
        </div>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => openExternalLink(address || safeUrl)}
        >
          <ExternalLink className="h-3 w-3" />
          Browser
        </Button>
      </div>
      {desktopPreview ? (
        <div ref={hostRef} className="min-h-0 w-full flex-1 bg-white" aria-label="Link preview" />
      ) : (
        <iframe
          title="Link preview"
          src={safeUrl}
          className="min-h-0 flex-1 border-0 bg-white"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
        />
      )}
      {!desktopPreview && (
        <p className="shrink-0 border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
          Some sites block this preview. Use Browser if the page stays blank.
        </p>
      )}
    </div>
  );
}
