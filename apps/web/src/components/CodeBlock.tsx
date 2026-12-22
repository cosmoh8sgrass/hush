import { useCopy } from '../lib/hooks';
import { CopyIcon } from './icons';

/** Lines to type or paste somewhere else, with a button that copies them. */
export function CodeBlock({ lines, label }: { lines: string[]; label: string }) {
  const [state, copy] = useCopy();
  return (
    <div className="code-block">
      <pre aria-label={label}>
        <code>{lines.join('\n')}</code>
      </pre>
      <button type="button" className="button button--quiet button--small" onClick={() => copy(lines.join('\n'))}>
        <CopyIcon size={16} /> {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy blocked' : 'Copy'}
      </button>
    </div>
  );
}
