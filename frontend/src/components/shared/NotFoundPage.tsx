import { FileQuestion } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

export function NotFoundPage() {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <FileQuestion className="mb-3 h-10 w-10 text-muted-foreground" />
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        The resource you requested does not exist or you do not have access to it.
      </p>
      <Button asChild variant="outline" className="mt-5">
        <Link to="/">Back to home</Link>
      </Button>
    </div>
  );
}
