import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import type * as ShikiModule from 'shiki';
import { cn, copyToClipboard } from '@/lib/utils';

type ShikiTokens = {
  code: string;
  lang: string;
  tokens: Array<Array<{ content: string; color?: string }>>;
  bg?: string;
};

let shikiPromise: Promise<typeof ShikiModule> | null = null;
function loadShiki() {
  if (!shikiPromise) {
    shikiPromise = import('shiki');
  }
  return shikiPromise;
}

const SUPPORTED_LANGS = new Set([
  'ts',
  'tsx',
  'typescript',
  'js',
  'jsx',
  'javascript',
  'python',
  'py',
  'json',
  'bash',
  'sh',
  'powershell',
  'ps1',
  'sql',
  'html',
  'css',
  'yaml',
  'yml',
  'markdown',
  'md',
  'diff',
  'go',
  'rust',
  'java',
  'c',
  'cpp',
  'csharp',
  'xml',
  'toml',
]);

export interface CodeBlockProps {
  code: string;
  language?: string;
  className?: string;
}

/**
 * Renders syntax-highlighted code using Shiki token arrays (pure React nodes — no dangerouslySetInnerHTML).
 */
export function CodeBlock({ code, language, className }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [highlighted, setHighlighted] = useState<ShikiTokens | null>(null);
  const normalizedLang = (language ?? '').toLowerCase().replace(/^language-/, '');

  const canHighlight =
    Boolean(normalizedLang) && SUPPORTED_LANGS.has(normalizedLang) && code.length <= 20_000;

  useEffect(() => {
    let cancelled = false;
    if (!canHighlight) return;
    loadShiki()
      .then((shiki) =>
        shiki.codeToTokens(code, {
          lang: normalizedLang as Parameters<typeof shiki.codeToTokens>[1]['lang'],
          theme: 'github-dark-default',
        }),
      )
      .then((res) => {
        if (!cancelled) {
          setHighlighted({ code, lang: normalizedLang, tokens: res.tokens, bg: res.bg });
        }
      })
      .catch(() => {
        if (!cancelled) setHighlighted(null);
      });
    return () => {
      cancelled = true;
    };
  }, [canHighlight, code, normalizedLang]);

  const activeHighlight =
    canHighlight && highlighted?.code === code && highlighted?.lang === normalizedLang
      ? highlighted
      : null;

  const handleCopy = async () => {
    if (await copyToClipboard(code)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <div
      className={cn(
        'group relative my-2 overflow-hidden rounded-md border border-border bg-[#0d1117] text-slate-100',
        className,
      )}
    >
      <div data-copy-skip className="flex items-center justify-between border-b border-slate-800 bg-slate-900/80 px-3 py-1 text-[11px] text-slate-400">
        <span className="font-mono">{normalizedLang || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-300 hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
        {activeHighlight ? (
          <code>
            {activeHighlight.tokens.map((line, lineIdx) => (
              <span key={lineIdx} data-code-line className="block">
                {line.length === 0
                  ? '\n'
                  : line.map((token, tokIdx) => (
                      <span key={tokIdx} style={token.color ? { color: token.color } : undefined}>
                        {token.content}
                      </span>
                    ))}
              </span>
            ))}
          </code>
        ) : (
          <code>{code}</code>
        )}
      </pre>
    </div>
  );
}
