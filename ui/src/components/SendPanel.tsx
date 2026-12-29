import { useMemo, useState } from 'react';
import type { AppSnapshot, PeerDevice } from '../types';
import { bridge } from '../bridge';
import { resolveAvatarSrc } from '../lib/avatars';
import { formatBytes } from '../lib/format';
import {
  IconCamera,
  IconClipboard,
  IconFile,
  IconFolder,
  IconQr,
  IconRefresh,
  IconSend,
  IconTrash,
} from './Icons';

interface Props {
  data: AppSnapshot;
  onNotify: (msg: string) => void;
  onGoQr: () => void;
}

export function SendPanel({ data, onNotify, onGoQr }: Props) {
  const [textDraft, setTextDraft] = useState('');
  const [manualIp, setManualIp] = useState('');
  const [dragActive, setDragActive] = useState(false);

  const totalSize = useMemo(
    () => data.staged.reduce((sum, item) => sum + item.size, 0),
    [data.staged],
  );

  const handleAddText = () => {
    const trimmed = textDraft.trim();
    if (!trimmed) return;
    bridge.addText(trimmed);
    setTextDraft('');
    onNotify('Text message queued');
  };

  const handleSend = (peer: PeerDevice) => {
    if (data.staged.length === 0) {
      onNotify('Add a file, folder, or text message first');
      return;
    }
    bridge.sendToPeer(peer);
  };

  const handleManual = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = manualIp.trim();
    if (!raw) return;
    const [ipPart, portPart] = raw.split(':');
    const port = portPart ? Number.parseInt(portPart, 10) || data.settings.port : data.settings.port;
    bridge.addManualPeer(ipPart.trim(), port, data.settings.protocol);
    setManualIp('');
  };

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Send Deck</h1>
          <p className="section-sub">
            {data.staged.length > 0
              ? `${data.staged.length} item${data.staged.length === 1 ? '' : 's'} queued (${formatBytes(totalSize)})`
              : 'Stage files, folders, screenshots, or clipboard items to share'}
          </p>
        </div>
        <div className="row-gap">
          {data.staged.length > 0 && (
            <button className="btn btn-danger btn-sm" onClick={() => bridge.clearStaged()}>
              <IconTrash size={14} /> Clear Queue
            </button>
          )}
          <button className="btn" onClick={onGoQr}>
            <IconQr size={15} /> Share via QR
          </button>
          <button className="btn" onClick={() => bridge.refreshPeers()} disabled={data.scanning}>
            <IconRefresh size={15} /> {data.scanning ? 'Scanning...' : 'Refresh'}
          </button>
        </div>
      </div>

      <div className="radar-layout">
        <div className="dock-stack">
          <div
            className={`dropzone${dragActive ? ' active' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
            }}
          >
            <div style={{ fontSize: 16.5, fontWeight: 800 }}>Choose what to share</div>
            <div className="section-sub">
              {data.platform === 'android'
                ? 'Pick files, photos, or screenshots, or share straight from any app using the Android Share Sheet'
                : 'Pick files or folders, drop items here, or right-click any file in Windows Explorer'}
            </div>
            <div className="row-gap" style={{ marginTop: 4, justifyContent: 'center' }}>
              <button className="btn btn-primary" onClick={() => bridge.pickFiles()}>
                <IconFile size={16} /> Add Files
              </button>
              {data.platform !== 'android' && (
                <button className="btn" onClick={() => bridge.pickFolder()}>
                  <IconFolder size={16} /> Add Folder
                </button>
              )}
              <button className="btn" onClick={() => { bridge.sendLatestScreenshot(); onNotify('Grabbing latest screenshot'); }}>
                <IconCamera size={16} /> Screenshot
              </button>
              <button className="btn" onClick={() => bridge.pasteClipboard()}>
                <IconClipboard size={16} /> Clipboard
              </button>
            </div>
          </div>

          <div className="card">
            <label className="label" htmlFor="text-compose">Send Text Message</label>
            <textarea
              id="text-compose"
              className="textarea"
              placeholder="Type or paste a link, note, or short message to share..."
              value={textDraft}
              onChange={(e) => setTextDraft(e.target.value)}
            />
            <div className="row-gap" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
              <button className="btn btn-primary btn-sm" onClick={handleAddText} disabled={!textDraft.trim()}>
                Add Text to Queue
              </button>
            </div>
          </div>

          <div className="card">
            <div className="row-gap" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
              <div className="label" style={{ margin: 0 }}>Queued Items ({data.staged.length})</div>
              <span className="peer-meta">{formatBytes(totalSize)}</span>
            </div>
            {data.staged.length === 0 ? (
              <div className="peer-meta">Nothing queued yet.</div>
            ) : (
              <div className="list-stack">
                {data.staged.map((item) => (
                  <div key={item.id} className="list-row">
                    {item.thumbDataUrl && (
                      <img className="thumb-img" src={item.thumbDataUrl} alt={item.fileName} />
                    )}
                    <div className="list-row-main">
                      <div className="list-row-title">{item.isText ? item.preview || item.fileName : item.fileName}</div>
                      <div className="list-row-sub">
                        {item.isText ? 'Text snippet' : item.fileType || 'File'} | {formatBytes(item.size)}
                        {item.pageCount ? ` | ${item.pageCount} pages` : ''}
                      </div>
                    </div>
                    <button
                      className="btn btn-icon btn-sm"
                      title="Remove item"
                      onClick={() => bridge.removeStaged(item.id)}
                    >
                      <IconTrash size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="dock-stack">
          <div className="card-grad">
            <div className="label">Choose Receiver</div>
            {data.peers.length === 0 ? (
              <div className="peer-meta" style={{ marginTop: 6 }}>
                No nearby devices found yet. Refresh, add an IP below, or open QR Drop.
              </div>
            ) : (
              <div className="list-stack" style={{ marginTop: 8 }}>
                {data.peers.map((peer) => (
                  <button
                    key={peer.id}
                    className="list-row"
                    style={{ width: '100%', cursor: 'pointer', textAlign: 'left', background: '#ffffff' }}
                    onClick={() => handleSend(peer)}
                  >
                    <img className="avatar-img sm" src={resolveAvatarSrc(peer.avatar)} alt={peer.alias} />
                    <div className="list-row-main">
                      <div className="list-row-title">{peer.alias}</div>
                      <div className="list-row-sub mono">{peer.ip}:{peer.port}</div>
                    </div>
                    <span className="tag">
                      <IconSend size={12} /> Send
                    </span>
                  </button>
                ))}
              </div>
            )}

            <form onSubmit={handleManual} style={{ marginTop: 12 }}>
              <label className="label" htmlFor="send-manual-ip">Add by IP</label>
              <div className="row-gap" style={{ flexWrap: 'nowrap' }}>
                <input
                  id="send-manual-ip"
                  className="input mono"
                  placeholder="192.168.1.50"
                  value={manualIp}
                  onChange={(e) => setManualIp(e.target.value)}
                />
                <button className="btn btn-sm" type="submit">Add</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
