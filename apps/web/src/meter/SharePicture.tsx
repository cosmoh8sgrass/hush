import { useEffect, useMemo, useRef, useState } from 'react';
import { DownloadIcon } from '../components/icons';
import { Notice } from '../components/Notice';
import { saveBlob } from '../lib/download';
import { drawPicture, loadPictureFonts } from './drawPicture';
import type { Picture } from './picture';

const canShareFiles = (): boolean => {
  const probe = new File([''], 'probe.png', { type: 'image/png' });
  return typeof navigator.canShare === 'function' && navigator.canShare({ files: [probe] });
};

/** The result as a picture, drawn on this device. */
export function SharePicture({ picture, name }: { picture: Picture; name: string }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const shares = useMemo(canShareFiles, []);

  useEffect(() => {
    if (!open) return;
    let current = true;
    // A font that does not load is no reason to have no picture.
    void loadPictureFonts()
      .catch(() => undefined)
      .then(() => {
        if (!current || !canvas.current) return;
        try {
          drawPicture(canvas.current, picture);
          setReady(true);
        } catch (error) {
          setProblem(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      current = false;
    };
  }, [open, picture]);

  const withFile = (use: (file: File) => void): void => {
    canvas.current?.toBlob((blob) => (blob ? use(new File([blob], name, { type: 'image/png' })) : setProblem('The picture could not be made. Take a screenshot of it instead.')), 'image/png');
  };
  const share = (file: File): void => {
    // Closing the share sheet is not a failure.
    navigator.share({ files: [file] }).catch((error: unknown) => (error instanceof Error && error.name === 'AbortError' ? undefined : setProblem('This phone did not open its share menu. Save the picture instead.')));
  };

  if (!open) {
    return (
      <button type="button" className="button button--large" onClick={() => setOpen(true)}>
        Make a picture to share
      </button>
    );
  }
  return (
    <div className="hm-picture">
      <canvas ref={canvas} role="img" aria-label={picture.alt} data-picture={ready ? 'ready' : 'drawing'} />
      <div className="hm-actions">
        {shares ? (
          <button type="button" className="button button--primary button--large" disabled={!ready} onClick={() => withFile(share)}>
            Share the picture
          </button>
        ) : null}
        <button type="button" className="button button--large" disabled={!ready} onClick={() => withFile((file) => saveBlob(file, file.name))}>
          <DownloadIcon size={18} /> Save the picture
        </button>
      </div>
      {problem ? <Notice tone="error">{problem}</Notice> : null}
    </div>
  );
}
