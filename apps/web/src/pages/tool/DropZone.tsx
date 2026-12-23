import { useRef, useState, type DragEvent } from 'react';
import { FileIcon, UploadIcon } from '../../components/icons';
import { useInstall } from '../../lib/install';
import { canUseFolders } from '../../lib/folder';
import type { FileInfo, PrintShape } from '../../engine';
import { saveBlob } from '../../lib/download';
import { useWords } from '../../i18n/tool';
import { PrintPicture } from '../../player/PrintPicture';
import { SAMPLE_PRINTS, type SamplePrint } from './samples';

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
  const { drop: t, format } = useWords();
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
        <p className="dropzone__title">{t.title}</p>
        <p className="dropzone__hint">{t.hint}</p>
        <div className="dropzone__actions">
          <button type="button" className="button button--light button--large" onClick={() => input.current?.click()}>
            {t.choose}
          </button>
          {canUseFolders() ? (
            <button type="button" className="button button--glass" onClick={() => onFolder(lastFolder ?? undefined)}>
              {lastFolder ? t.watchAgain(lastFolder.name) : t.watch}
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
          {canUseFolders() ? t.watchNote : ''}
          {format.gap}
          {lastFolder
            ? t.watchOther((words) => (
                <button type="button" className="link-button" onClick={() => onFolder()}>
                  {words}
                </button>
              ))
            : null}
          {format.gap}
          {install
            ? t.install((words) => (
                <button type="button" className="link-button" onClick={install}>
                  {words}
                </button>
              ))
            : null}
        </p>
      ) : null}

      <div className="samples" role="group" aria-labelledby="samples-title" aria-describedby="samples-note">
        <p id="samples-title" className="samples__title">
          {t.samples}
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
              <span className="sample-button__name">{loadingSample === sample.fileName ? t.loading : t.sampleNames[sample.id]}</span>
              <span className="sample-button__detail">{t.sample(sample.layers, sample.toolChanges)}</span>
            </button>
          ))}
        </div>
        <p id="samples-note" className="samples__note">
          {t.samplesNote}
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
  const { file: t, format } = useWords();
  const plates = info?.plates.length ?? 0;
  const name = info?.fileName ?? file.name;
  const sliced = info?.sliced;
  return (
    <div className="file-card">
      <span className="file-card__icon">{shape ? <PrintPicture shape={shape} size={48} /> : <FileIcon size={22} />}</span>
      <p className="file-card__name" title={name}>{name}</p>
      <p className="file-card__meta">{t.about({ sample: samplePrint, restored: Boolean(sliced), size: format.bytes(sliced?.size ?? file.size), plates })}</p>
      <span className="file-card__actions">
        {sliced ? (
          <button type="button" className="button button--glass button--small" onClick={() => saveBlob(sliced, name)}>
            {t.saveSliced}
          </button>
        ) : null}
        <button type="button" className="button button--glass button--small" onClick={onReplace}>
          {t.another}
        </button>
      </span>
    </div>
  );
}
