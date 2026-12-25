import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';

export function ImageLightbox({
  src,
  alt,
  open,
  onOpenChange,
}: {
  src: string;
  alt: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/85 animate-fade-in" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex items-center justify-center p-8 focus:outline-none"
          onClick={() => onOpenChange(false)}
        >
          <DialogPrimitive.Title className="sr-only">{alt}</DialogPrimitive.Title>
          <DialogPrimitive.Close
            aria-label="Close image"
            className="absolute right-4 top-4 rounded-full p-2 text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            onClick={(event) => event.stopPropagation()}
          >
            <X className="h-5 w-5" />
          </DialogPrimitive.Close>
          <img
            src={src}
            alt={alt}
            className="max-h-[90vh] max-w-[92vw] rounded-md object-contain shadow-[0_24px_80px_rgb(0_0_0/0.55)]"
            onClick={(event) => event.stopPropagation()}
          />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
