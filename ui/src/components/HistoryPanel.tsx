import { useMemo, useState } from 'react';
import type { AppSnapshot } from '../types';
import { bridge } from '../bridge';
import { resolveAvatarSrc } from '../lib/avatars';
import { formatBytes, formatRelativeTime } from '../lib/format';
import { IconCopy, IconFolder, IconTrash } from './Icons';

interface Props {
  data: AppSnapshot;
  onNotify: (msg: string) => void;
}

export function HistoryPanel({ data, onNotify }: Props) {
  const [filter, setFilter] = useState<'all' | 'receive' | 'send'>('all');

  const items = useMemo(() => {
    if (filter === 'all') return data.history;
    return data.history.filter((h) => h.direction === filter);
  }, [data.history, filter]);

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Transfer History</h1>
          <p className="section-sub">Local log stored strictly on this device</p>
        </div>
        <div className="row-gap">
          <button className={`btn btn-sm${filter === 'all' ? ' btn-primary' : ''}`} onClick={() => setFilter('all')}>
            All
          </button>
          <button className={`btn btn-sm${filter === 'receive' ? ' btn-primary' : ''}`} onClick={() => setFilter('receive')}>
            Received
          </button>
          <button className={`btn btn-sm${filter === 'send' ? ' btn-primary' : ''}`} onClick={() => setFilter('send')}>
            Sent
          </button>
          {data.history.length > 0 && (
            <button className="btn btn-danger btn-sm" onClick={() => bridge.clearHistory()}>
              <IconTrash size={14} /> Clear
            </button>
          )}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="card">
          <div className="peer-meta">No transfers recorded yet.</div>
        </div>
      ) : (
        <div className="list-stack">
          {items.map((entry) => (
            <div key={entry.id} className="list-row">
              <img className="avatar-img sm" src={resolveAvatarSrc(entry.peerAvatar)} alt={entry.peerAlias} />
              <div className="list-row-main">
                <div className="row-gap" style={{ gap: 6 }}>
                  <span className={`tag ${entry.status === 'done' ? 'ok' : entry.status === 'failed' ? 'err' : ''}`}>
                    {entry.direction === 'receive' ? 'Received' : 'Sent'}
                  </span>
                  <span className="list-row-title">
                    {entry.fileNames.slice(0, 2).join(', ')}
                    {entry.fileNames.length > 2 ? ` +${entry.fileNames.length - 2} more` : ''}
                  </span>
                </div>
                <div className="list-row-sub">
                  {entry.peerAlias} ({entry.peerIp}) | {formatBytes(entry.totalBytes)} | {formatRelativeTime(entry.timestamp)} | {entry.status}
                </div>
                {entry.textPreview && (
                  <div className="list-row-sub mono" style={{ marginTop: 4, color: 'var(--text-secondary)' }}>
                    {entry.textPreview}
                  </div>
                )}
              </div>
              <div className="row-gap">
                {entry.textPreview && (
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      bridge.copyText(entry.textPreview!);
                      onNotify('Copied text to clipboard');
                    }}
                  >
                    <IconCopy size={14} /> Copy
                  </button>
                )}
                {entry.direction === 'receive' && entry.status === 'done' && (
                  <button className="btn btn-sm" onClick={() => bridge.openHistoryItem(entry.id)}>
                    <IconFolder size={14} /> Open
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
