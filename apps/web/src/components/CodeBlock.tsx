import { useCopy } from '../lib/hooks';
import { CopyIcon } from './icons';

const WORDS = { copy: 'Copy', copied: 'Copied', blocked: 'Copy blocked' };

/** Lines to type or paste somewhere else, with a button that copies them. */
export function CodeBlock({ lines, label, words = WORDS }: { lines: string[]; label: string; words?: typeof WORDS }) {
  const [state, copy] = useCopy();
  return (
    <div className="code-block">
      <pre aria-label={label}>
        <code>{lines.join('\n')}</code>
      </pre>
      <button type="button" className="button button--quiet button--small" onClick={() => copy(lines.join('\n'))}>
        <CopyIcon size={16} /> {state === 'copied' ? words.copied : state === 'failed' ? words.blocked : words.copy}
      </button>
    </div>
  );
}
