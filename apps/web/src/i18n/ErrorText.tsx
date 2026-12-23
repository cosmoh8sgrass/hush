import { EngineError } from '../engine';
import { SampleError } from '../pages/tool/samples';
import { useCommon } from './common';
import { PageError } from './said';
import { useWords } from './tool';

/** What went wrong, in the language of the page. What only the browser or the engine could word stays in English, marked as such. */
export function ErrorText({ error }: { error: unknown }) {
  const { errors } = useCommon().engine;
  const t = useWords();
  if (error instanceof PageError) return <>{error.say(t)}</>;
  if (error instanceof SampleError) return <>{t.page.sampleFailed(error.status)}</>;
  const said = error instanceof Error && error.message !== '' ? error.message : String(error);
  const own = error instanceof EngineError && error.code !== null ? errors[error.code](said) : null;
  return own === null ? <span lang="en">{said}</span> : <>{own}</>;
}
