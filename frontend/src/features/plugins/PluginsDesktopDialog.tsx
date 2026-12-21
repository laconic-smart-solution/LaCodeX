import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useI18n } from '@/i18n';

export function PluginsDesktopDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('plugins.desktopTitle')}</DialogTitle>
          <DialogDescription>{t('plugins.desktopBody')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('plugins.desktopClose')}
          </Button>
          <Button
            type="button"
            onClick={() => {
              onOpenChange(false);
              navigate('/download');
            }}
          >
            {t('nav.downloadApp')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
