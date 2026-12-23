import { useEffect, useRef, useState } from 'react';
import { DownloadIcon, FilmIcon } from '../components/icons';
import { Notice } from '../components/Notice';
import { shareOrSave } from '../lib/download';
import type { ToolWords } from '../i18n/tool';
import type { Film } from './movie';
import { endingOf, recordingType } from './recording';

type State =
  | { is: 'idle' }
  | { is: 'recording'; seconds: number; of: number }
  | { is: 'ready'; video: Blob; url: string; name: string }
  | { is: 'failed'; message: string };

interface SaveVideoProps {
  words: ToolWords['video'];
  /** Called in the click: what to record, as the replay stands now. */
  film: () => Film;
  /** The side whose motors will be in it, or null for a silent video. */
  heard: string | null;
  /** Without its ending. */
  fileName: string;
}

/** The replay as a video to pass on. Nothing at all where the browser cannot record one. */
export function SaveVideo({ words: t, film, heard, fileName }: SaveVideoProps) {
  const [state, setState] = useState<State>({ is: 'idle' });
  const recording = useRef<AbortController | null>(null);
  const url = state.is === 'ready' ? state.url : null;
  useEffect(() => () => recording.current?.abort(), []);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  const box = useRef<HTMLDivElement | null>(null);
  const shown = useRef(state.is);
  useEffect(() => {
    if (shown.current === state.is) return;
    shown.current = state.is;
    // The button that was pressed is gone, and the keyboard's place with it.
    if (document.activeElement === document.body) box.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [state.is]);
  const type = recordingType(heard !== null);
  if (type === null) return null;

  const start = async (): Promise<void> => {
    const wanted = film();
    const stop = (recording.current = new AbortController());
    setState({ is: 'recording', seconds: 0, of: 1 });
    try {
      const { record } = await import('./movie');
      const video = await record(wanted, type, stop.signal, (seconds, of) =>
        setState((now) => (now.is === 'recording' && Math.floor(now.seconds * 4) === Math.floor(seconds * 4) && now.of === of ? now : { is: 'recording', seconds, of })),
      );
      setState({ is: 'ready', video, url: URL.createObjectURL(video), name: `${fileName}.${endingOf(video.type)}` });
    } catch (error) {
      if (stop.signal.aborted) return;
      setState({ is: 'failed', message: error instanceof Error && error.message !== '' ? error.message : String(error) });
    }
  };
  const cancel = (): void => {
    recording.current?.abort();
    setState({ is: 'idle' });
  };

  if (state.is === 'recording') {
    const left = Math.ceil(state.of - state.seconds);
    return (
      <div className="save-video" ref={box}>
        <p role="status">{t.takes}</p>
        <div className="progress" role="progressbar" aria-label={t.making} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((100 * state.seconds) / state.of)}>
          <div className="progress__fill" style={{ width: `${(100 * state.seconds) / state.of}%` }} />
        </div>
        <div className="save-video__buttons">
          <button type="button" className="button button--small" onClick={cancel}>
            {t.stop}
          </button>
          <p aria-hidden="true">{state.of > 1 ? t.left(left) : ''}</p>
        </div>
      </div>
    );
  }
  if (state.is === 'ready') {
    const { video, name } = state;
    return (
      <div className="save-video" ref={box}>
        <video src={state.url} controls playsInline preload="auto" aria-label={t.ready(name)} />
        <div className="save-video__buttons">
          <button type="button" className="button button--small button--primary" onClick={() => void shareOrSave(video, name, '')}>
            <DownloadIcon size={18} /> {t.keep(video.size)}
          </button>
          <button type="button" className="button button--small" onClick={() => setState({ is: 'idle' })}>
            {t.discard}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="save-video" ref={box}>
      <button type="button" className="button button--small" onClick={() => void start()}>
        <FilmIcon size={18} /> {t.save}
      </button>
      <p>{heard === null ? t.silent : t.heard(heard)}</p>
      {state.is === 'failed' ? <Notice tone="error">
          {t.failed} <span lang="en">{state.message}</span>
        </Notice> : null}
    </div>
  );
}
