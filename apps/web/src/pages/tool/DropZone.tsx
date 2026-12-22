import { useRef, useState, type DragEvent } from 'react';
import { FileIcon, UploadIcon } from '../../components/icons';
import { useInstall } from '../../lib/install';
import { canUseFolders } from '../../lib/folder';
import type { FileInfo, PrintShape } from '../../engine';
import { saveBlob } from '../../lib/download';
import { formatBytes } from '../../lib/format';
import { PrintPicture } from '../../player/PrintPicture';
import { SAMPLE_PRINTS, sampleDetail, type SamplePrint } from './samples';

interface DropZoneProps {
  onFiles: (files: File[]) => void;
  /** Watch this folder, or ask which one. */
  onFolder: (known?: FileSystemDirectoryHandle) => void;
  /** The one that was watched on an earlier visit. */
  lastFolder: FileSystemDirectoryHandle | null;
  onSample: (sample: SamplePrint) => void;
  /** File name of the sample being fetched, or null. */
  loadingSample: string | null;
  /** Highlight while a file is dragged anywhere over the page. */
  dragging: boolean;
}

export function DropZone({ onFiles, onFolder, lastFolder, onSample, loadingSample, dragging }: DropZoneProps) {
  const input = useRef<HTMLInputElement | null>(null);
  const [over, setOver] = useState(false);
  const install = useInstall();

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.stopPropagation();
    setOver(false);
    if (event.dataTransfer.files.length > 0) onFiles([...event.dataTransfer.files]);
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
          A <code>.gcode</code> or <code>.gcode.3mf</code> file from Snapmaker Orca, or several
        </p>
        <div className="dropzone__actions">
          <button type="button" className="button button--light button--large" onClick={() => input.current?.click()}>
            Choose a file
          </button>
          {canUseFolders() ? (
            <button type="button" className="button button--glass" onClick={() => onFolder(lastFolder ?? undefined)}>
              {lastFolder ? `Watch ${lastFolder.name} again` : 'Watch a folder'}
            </button>
          ) : null}
        </div>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept=".gcode,.3mf"
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            // Cleared so that picking the same file again still fires a change.
            event.target.value = '';
            if (files.length > 0) onFiles(files);
          }}
        />
      </div>

      {canUseFolders() || install ? (
        <p className="file-start__note">
          {canUseFolders() ? 'In a watched folder, every file your slicer exports gets a quiet copy next to it. ' : ''}
          {lastFolder ? (
            <>
              <button type="button" className="link-button" onClick={() => onFolder()}>
                Watch another folder
              </button>
              {'. '}
            </>
          ) : null}
          {install ? (
            <>
              <button type="button" className="link-button" onClick={install}>
                Install Hush as an app
              </button>{' '}
              to open print files with it, also without a connection.
            </>
          ) : null}
        </p>
      ) : null}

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
  shape: PrintShape | undefined;
  /** True when the file is one of the bundled sample prints, not the visitor's own. */
  samplePrint: boolean;
  onReplace: () => void;
}

export function FileCard({ file, info, shape, samplePrint, onReplace }: FileCardProps) {
  const plates = info?.plates.length ?? 0;
  const name = info?.fileName ?? file.name;
  const sliced = info?.sliced;
  return (
    <div className="file-card">
      <span className="file-card__icon">{shape ? <PrintPicture shape={shape} size={48} /> : <FileIcon size={22} />}</span>
      <p className="file-card__name" title={name}>{name}</p>
      <p className="file-card__meta">
        {samplePrint ? 'Sample print, ' : ''}
        {info?.sliced ? 'A quiet file from Hush, back as it was sliced. ' : ''}
        {formatBytes(sliced?.size ?? file.size)}
        {plates > 1 ? `, ${plates} plates` : ''}
      </p>
      <span className="file-card__actions">
        {sliced ? (
          <button type="button" className="button button--glass button--small" onClick={() => saveBlob(sliced, name)}>
            Save the sliced file
          </button>
        ) : null}
        <button type="button" className="button button--glass button--small" onClick={onReplace}>
          Another file
        </button>
      </span>
    </div>
  );
}
