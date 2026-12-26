import { ArrowLeft, ArrowRight, ExternalLink, RotateCw } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { openExternalLink } from '@/lib/externalLinks';
import { getDesktop } from '@/platform/desktop';
import { addressToUrl, safeHttpUrl } from './previewUrl';

const OVERLAY = '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]';

/** The desktop app draws the web page above everything, so it steps aside for menus and boxes. */
function useOverlayOpen(enabled: boolean): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const check = () => setOpen(document.querySelector(OVERLAY) !== null);
    // Radix puts menus and dialogs straight into the body.
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, [enabled]);
  return enabled && open;
}

/** The Browser panel: opens chat links and any address typed at the top. */
export function LinkPreviewPane({
  url,
  active,
  onNavigate,
}: {
  url: string | null;
  active: boolean;
  onNavigate: (url: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const desktopPreview = getDesktop()?.preview;
  const safeUrl = url ? safeHttpUrl(url) : null;
  const [address, setAddress] = useState(safeUrl ?? '');
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [frameKey, setFrameKey] = useState(0);
  const overlayOpen = useOverlayOpen(Boolean(desktopPreview) && active);
  const visible = active && !overlayOpen;

  const go = (event: FormEvent) => {
    event.preventDefault();
    const next = addressToUrl(address);
    if (!next) return;
    setAddress(next);
    if (next !== safeUrl) onNavigate(next);
    else if (desktopPreview) void desktopPreview.open(next);
    else setFrameKey((n) => n + 1);
  };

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
      if (!visible || !host) {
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
  }, [desktopPreview, visible, safeUrl]);

  useEffect(() => {
    return () => {
      void desktopPreview?.close();
    };
  }, [desktopPreview]);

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
              disabled={!safeUrl}
              onClick={() => void desktopPreview.reload()}
            >
              <RotateCw className="h-3.5 w-3.5" />
            </Button>
          </>
        )}
        <form onSubmit={go} className="min-w-0 flex-1">
          <Input
            aria-label="Address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            onFocus={(e) => e.target.select()}
            placeholder="Search or enter an address"
            spellCheck={false}
            autoComplete="off"
            className="h-7 rounded-full px-3 text-xs"
          />
        </form>
        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7"
          aria-label="Open in your own browser"
          title="Open in your own browser"
          disabled={!safeUrl}
          onClick={() => {
            const target = addressToUrl(address) ?? safeUrl;
            if (target) openExternalLink(target);
          }}
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </Button>
      </div>
      {!safeUrl ? (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
          Type an address above, or click a link in the chat.
        </div>
      ) : desktopPreview ? (
        <div ref={hostRef} className="min-h-0 w-full flex-1 bg-white" aria-label="Link preview" />
      ) : (
        <iframe
          key={frameKey}
          title="Link preview"
          src={safeUrl}
          className="min-h-0 flex-1 border-0 bg-white"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
          referrerPolicy="no-referrer"
        />
      )}
      {!desktopPreview && safeUrl && (
        <p className="shrink-0 border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
          Some sites block being shown here. If the page stays blank, open it in your own browser.
        </p>
      )}
    </div>
  );
}
