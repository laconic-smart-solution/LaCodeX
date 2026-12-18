import { FileQuestion } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';

export function NotFoundPage() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <FileQuestion className="mb-3 h-10 w-10 text-muted-foreground" />
      <h1 className="text-xl font-semibold">{t('notFound.title')}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t('notFound.body')}</p>
      <Button asChild variant="outline" className="mt-5">
        <Link to="/">{t('notFound.home')}</Link>
      </Button>
    </div>
  );
}
