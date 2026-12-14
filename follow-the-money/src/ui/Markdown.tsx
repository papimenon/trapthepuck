import type { ReactNode } from 'react';

/** Tiny Markdown-ish renderer (headings, bullets, blockquotes, **bold**, [[links]]). Output is React elements, never raw HTML. */
function inline(text: string, onLink?: (name: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\[\[[^\]]+\]\])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('**')) out.push(<strong key={i++}>{tok.slice(2, -2)}</strong>);
    else {
      const name = tok.slice(2, -2);
      out.push(onLink ? <button key={i++} type="button" className="linkish" onClick={() => onLink(name)}>{name}</button> : <span key={i++}>{name}</span>);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ source, onLink }: { source: string; onLink?: (name: string) => void }) {
  const blocks = source.split(/\n{2,}/);
  const nodes: ReactNode[] = [];
  let list: string[] = [];
  const flush = (key: string) => {
    if (list.length) {
      nodes.push(<ul key={`ul-${key}`}>{list.map((l, i) => <li key={i}>{inline(l, onLink)}</li>)}</ul>);
      list = [];
    }
  };
  blocks.forEach((b, bi) => {
    const lines = b.split('\n');
    if (lines.every((l) => l.startsWith('- '))) {
      list.push(...lines.map((l) => l.slice(2)));
      // consecutive list blocks merge
      if (!blocks[bi + 1]?.startsWith('- ')) flush(String(bi));
      return;
    }
    flush(String(bi));
    if (b.startsWith('# ')) nodes.push(<h2 key={bi}>{b.slice(2)}</h2>);
    else if (b.startsWith('## ')) nodes.push(<h3 key={bi}>{b.slice(3)}</h3>);
    else if (b.startsWith('> ')) nodes.push(<blockquote key={bi}>{inline(b.slice(2), onLink)}</blockquote>);
    else nodes.push(<p key={bi}>{lines.map((l, i) => <span key={i}>{inline(l, onLink)}{i < lines.length - 1 ? <br /> : null}</span>)}</p>);
  });
  flush('end');
  return <div className="markdown">{nodes}</div>;
}
