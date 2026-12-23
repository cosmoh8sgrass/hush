import { useEffect, useState } from 'react';
import type { Recording } from '@u1-hush/acoustics';
import { Notice } from '../components/Notice';
import { formatClockWithDay, formatDuration, runtimeUtcOffset } from '../lib/format';
import { deleteDraft, listDrafts, readDraft, type Draft } from './store';

export interface OpenDraft {
  draft: Draft;
  recording: Recording;
}

/** Recordings the page was dropped from: a phone that ran empty, a browser that needed the memory. */
export function Drafts({ onShow, onGoOn }: { onShow: (open: OpenDraft) => void; onGoOn: (open: OpenDraft) => void }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    // No storage means nothing was kept, and nothing to offer.
    listDrafts().then(setDrafts, () => undefined);
  }, []);

  const open = (draft: Draft, use: (open: OpenDraft) => void): void => {
    readDraft(draft).then(
      (recording) => use({ draft, recording }),
      () => setBroken(true),
    );
  };
  const drop = (draft: Draft): void => {
    void deleteDraft(draft.id).then(() => setDrafts((all) => all.filter((d) => d.id !== draft.id)));
  };

  const now = Date.now();
  const clock = (at: number): string => formatClockWithDay(at, now, runtimeUtcOffset(at));
  return (
    <>
      {drafts.map((draft) => (
        <Notice key={draft.id} tone="info" title={draft.kind === 'night' ? 'A night log was not finished.' : 'A measurement was not finished.'}>
          <p>
            It began at {clock(draft.startedAt)} and was last saved at {clock(draft.updatedAt)}, {formatDuration((now - draft.updatedAt) / 1000)} ago. If it is still
            running in another tab, leave it alone.
          </p>
          <div className="hm-actions">
            <button type="button" className="button button--small" onClick={() => open(draft, onShow)}>
              Show what there is
            </button>
            {draft.kind === 'night' ? (
              <button type="button" className="button button--small" onClick={() => open(draft, onGoOn)}>
                Go on with it
              </button>
            ) : null}
            <button type="button" className="button button--quiet button--small" onClick={() => drop(draft)}>
              Delete it
            </button>
          </div>
        </Notice>
      ))}
      {broken ? <Notice tone="error">The saved pieces could not be read.</Notice> : null}
    </>
  );
}
