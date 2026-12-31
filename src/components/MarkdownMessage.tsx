import { memo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

function CodeBlock({ language, code }: { language?: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-white/10 bg-[#090909]">
      <div className="flex items-center justify-between border-b border-white/8 bg-[#121212] px-3 py-1.5 text-[11px] text-[#A0A0A0]">
        <span className="font-mono">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 hover:text-white transition-colors"
        >
          {copied ? <Check className="h-3 w-3 text-[#E32636]" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 text-xs leading-relaxed text-white/90 font-mono">
        <code>{code}</code>
      </pre>
    </div>
  );
}

interface MarkdownMessageProps {
  content: string;
}

export const MarkdownMessage = memo(function MarkdownMessage({ content }: MarkdownMessageProps) {
  return (
    <div className="text-sm leading-relaxed text-white/95 space-y-2 break-words">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 className="text-lg font-semibold text-white mt-3 mb-1.5">{children}</h1>,
          h2: ({ children }) => <h2 className="text-base font-semibold text-white mt-3 mb-1">{children}</h2>,
          h3: ({ children }) => <h3 className="text-sm font-semibold text-white mt-2.5 mb-1">{children}</h3>,
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          ul: ({ children }) => <ul className="list-disc pl-5 space-y-1">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal pl-5 space-y-1">{children}</ol>,
          li: ({ children }) => <li className="text-white/90">{children}</li>,
          a: ({ href, children }) => {
            const safe = href && (href.startsWith('https://') || href.startsWith('http://'));
            return safe ? (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#ff5966] underline underline-offset-2 hover:text-white"
              >
                {children}
              </a>
            ) : (
              <span>{children}</span>
            );
          },
          blockquote: ({ children }) => (
            <blockquote className="rounded-lg border border-white/10 bg-white/[0.03] px-3.5 py-2 text-[#A0A0A0]">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto rounded-lg border border-white/10">
              <table className="w-full text-left text-xs">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-white/5 text-white">{children}</thead>,
          th: ({ children }) => <th className="px-3 py-2 font-medium border-b border-white/10">{children}</th>,
          td: ({ children }) => <td className="px-3 py-2 border-b border-white/6 text-white/85">{children}</td>,
          code: ({ className, children }) => {
            const match = /language-(\w+)/.exec(className || '');
            const text = String(children).replace(/\n$/, '');
            const isBlock = Boolean(match) || text.includes('\n');
            if (isBlock) {
              return <CodeBlock language={match?.[1]} code={text} />;
            }
            return (
              <code className="rounded bg-white/10 px-1.5 py-0.5 text-[12px] font-mono text-white">
                {children}
              </code>
            );
          },
          pre: ({ children }) => <>{children}</>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
