import type { Components } from 'react-markdown';
import type { MouseEvent, ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { CodeBlock } from '@/components/shared/CodeBlock';
import { useChatPreview } from '@/features/preview/ChatPreviewContext';
import { filePathFromHref, isHttpUrl } from '@/features/preview/previewUrl';
import { linkifyChatFiles } from './linkifyChatFiles';

function ChatLink({ href, children, ...props }: { href?: string; children?: ReactNode }) {
  const { onOpenFile, onOpenLink } = useChatPreview();
  const isExternal = href ? isHttpUrl(href) : false;
  const filePath = href ? filePathFromHref(href) : null;

  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!href || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey) return;
    if (isExternal && onOpenLink) {
      event.preventDefault();
      onOpenLink(href);
      return;
    }
    if (filePath && onOpenFile) {
      event.preventDefault();
      onOpenFile(filePath);
    }
  };

  return (
    <a
      href={href}
      target={isExternal && !onOpenLink ? '_blank' : undefined}
      rel={isExternal ? 'noopener noreferrer' : undefined}
      className="text-primary underline underline-offset-2 hover:opacity-80"
      {...props}
      onClick={onClick}
    >
      {children}
    </a>
  );
}

const components: Components = {
  a: ChatLink,
  pre({ children }) {
    return <>{children}</>;
  },
  code({ className, children, ...props }) {
    const match = /language-([\w-]+)/.exec(className || '');
    const raw = String(children).replace(/\n$/, '');
    const isBlock = Boolean(match) || raw.includes('\n');
    if (isBlock) {
      return <CodeBlock code={raw} language={match?.[1]} />;
    }
    return (
      <code className={className} {...props}>
        {children}
      </code>
    );
  },
};

export function MarkdownMessage({ content }: { content: string }) {
  return (
    <div className="prose-chat break-words text-sm leading-relaxed text-foreground">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={components}
      >
        {linkifyChatFiles(content)}
      </ReactMarkdown>
    </div>
  );
}
