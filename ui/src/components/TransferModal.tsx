import type { ActiveTransfer } from '../types';
import { bridge } from '../bridge';
import { resolveAvatarSrc } from '../lib/avatars';
import { formatBytes, formatSpeed } from '../lib/format';
import { IconFolder, IconPause, IconPlay, IconX } from './Icons';

export function TransferModal({ transfer }: { transfer: ActiveTransfer }) {
  const pct =
    transfer.totalBytes > 0
      ? Math.min(100, Math.round((transfer.transferredBytes / transfer.totalBytes) * 100))
      : transfer.status === 'done'
        ? 100
        : 0;

  const isFinished =
    transfer.status === 'done' ||
    transfer.status === 'declined' ||
    transfer.status === 'cancelled' ||
    transfer.status === 'error';

  const heading =
    transfer.status === 'waiting'
      ? `Waiting for ${transfer.peerAlias}...`
      : transfer.status === 'paused'
        ? `Paused (${pct}%)`
        : transfer.status === 'active'
          ? `${transfer.direction === 'send' ? 'Sending to' : 'Receiving from'} ${transfer.peerAlias}`
          : transfer.status === 'done'
            ? transfer.direction === 'send'
              ? 'Transfer Completed'
              : 'Saved Successfully'
            : transfer.status === 'declined'
              ? 'Transfer Declined'
              : transfer.status === 'cancelled'
                ? 'Transfer Cancelled'
                : 'Transfer Failed';

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="row-gap" style={{ justifyContent: 'space-between' }}>
          <div className="row-gap">
            {transfer.peerAvatar && (
              <img className="avatar-img" src={resolveAvatarSrc(transfer.peerAvatar)} alt={transfer.peerAlias} />
            )}
            <div>
              <div className="identity-label">
                {transfer.direction === 'send' ? 'Outgoing' : 'Incoming'} | {transfer.peerIp}
              </div>
              <h2 style={{ margin: '3px 0 0', fontSize: 18 }}>{heading}</h2>
            </div>
          </div>
          {isFinished && (
            <button className="btn btn-icon btn-sm" onClick={() => bridge.dismissTransfer()}>
              <IconX size={15} />
            </button>
          )}
        </div>

        <div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <div className="row-gap" style={{ justifyContent: 'space-between', marginTop: 7 }}>
            <span className="peer-meta">
              {formatBytes(transfer.transferredBytes)} / {formatBytes(transfer.totalBytes)} ({pct}%)
            </span>
            <span className="peer-meta mono">
              {transfer.status === 'active' ? formatSpeed(transfer.speedBytesPerSec) : transfer.status === 'paused' ? 'Resumable' : ''}
            </span>
          </div>
        </div>

        {transfer.error && (
          <div className="tag err" style={{ padding: '8px 10px' }}>{transfer.error}</div>
        )}

        <div className="list-stack" style={{ maxHeight: 210, overflowY: 'auto' }}>
          {transfer.files.map((f) => (
            <div key={f.id} className="list-row" style={{ padding: '8px 11px' }}>
              <div className="list-row-main">
                <div className="list-row-title">{f.fileName}</div>
                <div className="list-row-sub">
                  {formatBytes(f.size)}
                  {f.totalChunks && f.totalChunks > 1
                    ? ` | Verified chunks ${f.verifiedChunks ?? 0}/${f.totalChunks}`
                    : ''}
                </div>
              </div>
              <span className={`tag ${f.status === 'done' ? 'ok' : f.status === 'failed' ? 'err' : f.status === 'paused' ? 'warn' : ''}`}>
                {f.status}
              </span>
            </div>
          ))}
        </div>

        <div className="row-gap" style={{ justifyContent: 'flex-end' }}>
          {transfer.direction === 'receive' && transfer.status === 'done' && (
            <button className="btn" onClick={() => bridge.openDownloadFolder()}>
              <IconFolder size={15} /> Open Folder
            </button>
          )}
          {transfer.status === 'active' && transfer.resumable && (
            <button className="btn" onClick={() => bridge.pauseTransfer(transfer.sessionId)}>
              <IconPause size={14} /> Pause
            </button>
          )}
          {transfer.status === 'paused' && (
            <button className="btn btn-primary" onClick={() => bridge.resumeTransfer(transfer.sessionId)}>
              <IconPlay size={14} /> Resume
            </button>
          )}
          {isFinished ? (
            <button className="btn btn-primary" onClick={() => bridge.dismissTransfer()}>Done</button>
          ) : (
            <button className="btn btn-danger" onClick={() => bridge.cancelTransfer(transfer.sessionId)}>
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
