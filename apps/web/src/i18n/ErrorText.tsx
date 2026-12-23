import { EngineErrorText } from './EngineErrorText';
import { PageError } from './said';
import { useWords } from './tool';

/** What went wrong, in the language of the page. */
export function ErrorText({ error }: { error: unknown }) {
  const t = useWords();
  return error instanceof PageError ? <>{error.say(t)}</> : <EngineErrorText error={error} />;
}
