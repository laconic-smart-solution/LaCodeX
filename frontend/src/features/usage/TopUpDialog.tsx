import { useQuery } from '@tanstack/react-query';
import { usageApi } from '@/api/endpoints';
import { queryKeys } from '@/api/queryKeys';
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
import { openExternalLink, pricingUrl } from '@/lib/externalLinks';
import { formatCreditUsd } from '@/lib/utils';
import { useUiStore } from '@/stores/ui';

export function TopUpDialog() {
  const { t } = useI18n();
  const open = useUiStore((s) => s.topUpOpen);
  const setOpen = useUiStore((s) => s.setTopUpOpen);
  const topUpUrl = pricingUrl();
  const credit = useQuery({
    queryKey: queryKeys.usageCredit,
    queryFn: () => usageApi.credit(),
    enabled: open,
    staleTime: 0,
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('topUp.title')}</DialogTitle>
          <DialogDescription>{t(topUpUrl ? 'topUp.body' : 'topUp.askAdmin')}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
          <span className="text-sm text-muted-foreground">{t('topUp.balance')}</span>
          <span className="text-xl font-semibold tabular-nums">
            {formatCreditUsd(credit.data?.credit_balance_usd)}
          </span>
        </div>
        {topUpUrl && <p className="text-xs text-muted-foreground">{t('topUp.confirmNote')}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            {t('topUp.later')}
          </Button>
          {topUpUrl && (
            <Button
              onClick={() => {
                openExternalLink(topUpUrl);
                setOpen(false);
              }}
            >
              {t('topUp.action')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
