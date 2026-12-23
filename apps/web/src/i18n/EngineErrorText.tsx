import { EngineError } from '../engine';
import { SampleError } from '../pages/tool/samples';
import { useCommon } from './common';

/** What the engine or the way to a sample says. What only the browser or the engine could word stays in English, marked as such. */
export function EngineErrorText({ error }: { error: unknown }) {
  const { engine, sampleFailed } = useCommon();
  if (error instanceof SampleError) return <>{sampleFailed(error.status)}</>;
  const said = error instanceof Error && error.message !== '' ? error.message : String(error);
  const own = error instanceof EngineError && error.code !== null ? engine.errors[error.code](said) : null;
  return own === null ? <span lang="en">{said}</span> : <>{own}</>;
}
