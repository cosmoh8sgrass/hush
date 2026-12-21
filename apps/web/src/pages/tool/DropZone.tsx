import { useRef, useState, type DragEvent } from 'react';
import { FileIcon, UploadIcon } from '../../components/icons';
import type { FileInfo } from '../../engine';
import { formatBytes } from '../../lib/format';
import { SAMPLE_PRINTS, sampleDetail, type SamplePrint } from './samples';

interface DropZoneProps {
  onFile: (file: File) => void;
  onSample: (sample: SamplePrint) => void;
  /** File name of the sample being fetched, or null. */
  loadingSample: string | null;
  /** Highlight while a file is dragged anywhere over the page. */
  dragging: boolean;
}

export function DropZone({ onFile, onSample, loadingSample, dragging }: DropZoneProps) {
  const input = useRef<HTMLInputElement | null>(null);
  const [over, setOver] = useState(false);

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    setOver(false);
    const file = event.dataTransfer.files[0];
    if (file) onFile(file);
  };

  return (
    <div className="file-start">
      <div
        className={`dropzone${over || dragging ? ' dropzone--over' : ''}`}
        onDragEnter={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={onDrop}
      >
        <UploadIcon size={28} className="dropzone__icon" />
        <p className="dropzone__title">Drop your sliced file here</p>
        <p className="dropzone__hint">
          A <code>.gcode</code> or <code>.gcode.3mf</code> file from Snapmaker Orca. It is read on this device and is
          never uploaded.
        </p>
        <div className="dropzone__actions">
          <button type="button" className="button button--primary" onClick={() => input.current?.click()}>
            Choose a file
          </button>
        </div>
        <input
          ref={input}
          type="file"
          hidden
          accept=".gcode,.3mf"
          onChange={(event) => {
            const file = event.target.files?.[0];
            // Cleared so that picking the same file again still fires a change.
            event.target.value = '';
            if (file) onFile(file);
          }}
        />
      </div>

      <div className="samples" role="group" aria-labelledby="samples-title" aria-describedby="samples-note">
        <p id="samples-title" className="samples__title">
          No file to hand? Try a sample print.
        </p>
        <div className="samples__list">
          {SAMPLE_PRINTS.map((sample) => (
            <button
              key={sample.fileName}
              type="button"
              className="sample-button"
              disabled={loadingSample !== null}
              onClick={() => onSample(sample)}
            >
              <span className="sample-button__name">{loadingSample === sample.fileName ? 'Loading the sample' : sample.title}</span>
              <span className="sample-button__detail">{sampleDetail(sample)}</span>
            </button>
          ))}
        </div>
        <p id="samples-note" className="samples__note">
          Test prints this project sliced for the U1 with Snapmaker Orca. They load from this site.
        </p>
      </div>
    </div>
  );
}

interface FileCardProps {
  file: File;
  info: FileInfo | null;
  status: 'reading' | 'ready' | 'failed';
  /** With sample data there is no real file, so its size would be a meaningless number. */
  sample: boolean;
  /** True when the file is one of the bundled sample prints, not the visitor's own. */
  samplePrint: boolean;
  onReplace: () => void;
  onCancel: () => void;
}

export function FileCard({ file, info, status, sample, samplePrint, onReplace, onCancel }: FileCardProps) {
  const plates = info?.plates.length ?? 0;
  return (
    <div className="file-card">
      <FileIcon size={24} className="file-card__icon" />
      <div className="file-card__body">
        <p className="file-card__name">
          {file.name} {samplePrint ? <span className="tag">Sample print</span> : null}
        </p>
        <p className="file-card__meta" role="status">
          {sample ? 'Sample data' : formatBytes(file.size)}
          {status === 'reading' ? ' · Opening the file' : null}
          {status === 'ready' && info
            ? ` · ${info.kind === 'gcode3mf' ? 'Sliced 3MF' : 'G-code'} · ${plates} ${plates === 1 ? 'plate' : 'plates'}`
            : null}
          {status === 'failed' ? ' · Could not be opened' : null}
        </p>
      </div>
      {status === 'reading' ? (
        <button type="button" className="button button--quiet button--small" onClick={onCancel}>
          Cancel
        </button>
      ) : (
        <button type="button" className="button button--quiet button--small" onClick={onReplace}>
          Choose another file
        </button>
      )}
    </div>
  );
}
