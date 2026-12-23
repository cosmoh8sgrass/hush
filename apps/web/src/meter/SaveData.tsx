import { CSV_COLUMNS, type Recording } from '@u1-hush/acoustics';
import { DownloadIcon } from '../components/icons';
import { downloadRecording } from './files';

/** The recording as a file, for a spreadsheet or to be opened here again. */
export function SaveData({ recordings, labels }: { recordings: Recording[]; labels: string[] }) {
  return (
    <details className="disclosure hm-save">
      <summary>Save the data</summary>
      <p>Levels only, no audio. Both files open here again under "Open a saved recording".</p>
      {recordings.map((recording, i) => (
        <div key={i}>
          {recordings.length > 1 ? <h4>{labels[i]}</h4> : null}
          <div className="hm-actions">
            <button type="button" className="button" onClick={() => downloadRecording(recording, labels[i] ?? 'recording', 'csv')}>
              <DownloadIcon size={18} /> Table for a spreadsheet (CSV)
            </button>
            <button type="button" className="button" onClick={() => downloadRecording(recording, labels[i] ?? 'recording', 'json')}>
              <DownloadIcon size={18} /> Small file (JSON)
            </button>
          </div>
        </div>
      ))}
      <h4>What the columns of the table hold</h4>
      <dl className="hm-save__columns">
        {CSV_COLUMNS.map((column) => (
          <div key={column.name}>
            <dt className="mono">{column.name}</dt>
            <dd>{column.text}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
