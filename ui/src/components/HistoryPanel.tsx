import { useMemo, useState } from 'react';
import type { AppSnapshot } from '../types';
import { bridge } from '../bridge';
import { resolveAvatarSrc } from '../lib/avatars';
import { formatBytes, formatRelativeTime } from '../lib/format';
import { IconCopy, IconFile, IconFolder, IconTrash } from './Icons';

interface Props {
  data: AppSnapshot;
  onNotify: (msg: string) => void;
}

export function HistoryPanel({ data, onNotify }: Props) {
  const [filter, setFilter] = useState<'all' | 'receive' | 'send'>('all');

  const receivedCount = useMemo(() => data.history.filter((h) => h.direction === 'receive').length, [data.history]);
  const sentCount = useMemo(() => data.history.filter((h) => h.direction === 'send').length, [data.history]);

  const items = useMemo(() => {
    if (filter === 'all') return data.history;
    return data.history.filter((h) => h.direction === filter);
  }, [data.history, filter]);

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Transfer History</h1>
          <p className="section-sub">
            {data.history.length} item{data.history.length === 1 ? '' : 's'} recorded ({receivedCount} received | {sentCount} sent)
          </p>
        </div>
        <div className="row-gap">
          <button className={`btn btn-sm${filter === 'all' ? ' btn-primary' : ''}`} onClick={() => setFilter('all')}>
            All ({data.history.length})
          </button>
          <button className={`btn btn-sm${filter === 'receive' ? ' btn-primary' : ''}`} onClick={() => setFilter('receive')}>
            Received ({receivedCount})
          </button>
          <button className={`btn btn-sm${filter === 'send' ? ' btn-primary' : ''}`} onClick={() => setFilter('send')}>
            Sent ({sentCount})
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
          {items.map((entry) => {
            const labelName = entry.fileNames.length === 1
              ? entry.fileNames[0]
              : `${entry.fileNames[0] || 'File'} (+${entry.fileNames.length - 1} more)`;
            const locationText = entry.savedPath || entry.savedFolder || '';
            return (
              <div key={entry.id} className="list-row" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <img className="avatar-img sm" src={resolveAvatarSrc(entry.peerAvatar)} alt={entry.peerAlias} />
                <div className="list-row-main" style={{ minWidth: 200 }}>
                  <div className="row-gap" style={{ gap: 6 }}>
                    <span className={`tag ${entry.status === 'done' ? 'ok' : entry.status === 'failed' ? 'err' : ''}`}>
                      {entry.direction === 'receive' ? 'Received' : 'Sent'}
                    </span>
                    <span className="list-row-title">{labelName}</span>
                    {entry.category && <span className="tag">{entry.category}</span>}
                    {entry.batchLabel && <span className="tag">{entry.batchLabel}</span>}
                  </div>
                  <div className="list-row-sub">
                    {entry.direction === 'receive' ? 'From' : 'To'} <strong>{entry.peerAlias}</strong> ({entry.peerIp}) | {formatBytes(entry.totalBytes)} | {formatRelativeTime(entry.timestamp)} | {entry.status}
                  </div>
                  {entry.textPreview && (
                    <div className="card-grad" style={{ marginTop: 6, padding: '8px 10px', borderRadius: 10, fontSize: 12.5, wordBreak: 'break-word' }}>
                      {entry.textPreview}
                    </div>
                  )}
                  {locationText && (
                    <div className="list-row-sub mono" style={{ marginTop: 5, wordBreak: 'break-all', color: 'var(--text-secondary)' }}>
                      Location: {locationText}
                    </div>
                  )}
                </div>
                <div className="row-gap" style={{ alignSelf: 'center' }}>
                  {entry.textPreview && (
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        bridge.copyText(entry.textPreview!);
                        onNotify('Copied message text');
                      }}
                    >
                      <IconCopy size={13} /> Copy Text
                    </button>
                  )}
                  {locationText && (
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        bridge.copyText(locationText);
                        onNotify('Copied file location');
                      }}
                    >
                      <IconCopy size={13} /> Copy Path
                    </button>
                  )}
                  {entry.status === 'done' && (
                    <>
                      <button className="btn btn-primary btn-sm" onClick={() => bridge.openHistoryItem(entry.id)}>
                        <IconFile size={13} /> Open
                      </button>
                      <button className="btn btn-sm" onClick={() => bridge.openHistoryFolder(entry.id)}>
                        <IconFolder size={13} /> Folder
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
