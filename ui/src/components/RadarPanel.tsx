import { useState } from 'react';
import type { AppSnapshot, PeerDevice } from '../types';
import { bridge } from '../bridge';
import { resolveAvatarSrc } from '../lib/avatars';
import { formatBytes, shortFingerprint } from '../lib/format';
import {
  IconCamera,
  IconClipboard,
  IconCopy,
  IconFile,
  IconFolder,
  IconQr,
  IconRefresh,
  IconSend,
  IconShield,
  IconStar,
  IconWifi,
} from './Icons';

interface Props {
  data: AppSnapshot;
  onNotify: (msg: string) => void;
  onGoSend: () => void;
  onGoQr: () => void;
}

export function RadarPanel({ data, onNotify, onGoSend, onGoQr }: Props) {
  const [pinInput, setPinInput] = useState('');
  const [manualIp, setManualIp] = useState('');
  const [dragOver, setDragOver] = useState(false);

  const handlePeerClick = (peer: PeerDevice) => {
    if (data.staged.length === 0) {
      onGoSend();
      onNotify(`Pick files or text to send to ${peer.alias}`);
      return;
    }
    bridge.sendToPeer(peer);
  };

  const handleConnectManual = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = manualIp.trim();
    if (!raw) return;
    const [ipPart, portPart] = raw.split(':');
    const port = portPart ? Number.parseInt(portPart, 10) || data.settings.port : data.settings.port;
    bridge.addManualPeer(ipPart.trim(), port, data.settings.protocol);
    setManualIp('');
    onNotify(`Searching for ${ipPart.trim()}:${port}`);
  };

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Nearby Radar</h1>
          <p className="section-sub">
            {data.peers.length > 0
              ? `${data.peers.length} device${data.peers.length === 1 ? '' : 's'} ready on your Wi-Fi`
              : 'Waiting for nearby devices running Parachute'}
          </p>
        </div>
        <div className="row-gap">
          <button className="btn" onClick={() => bridge.refreshPeers()} disabled={data.scanning}>
            <IconRefresh size={15} />
            {data.scanning ? 'Scanning...' : 'Scan Network'}
          </button>
          <button className="btn" onClick={onGoQr}>
            <IconQr size={15} /> QR Drop
          </button>
          <button className="btn btn-primary" onClick={onGoSend}>
            <IconSend size={15} />
            Send Files{data.staged.length > 0 ? ` (${data.staged.length})` : ''}
          </button>
        </div>
      </div>

      {data.serverError && (
        <div className="incoming-card" style={{ marginBottom: 14, borderColor: 'var(--danger)' }}>
          <strong>Receiver port unavailable</strong>
          <span className="list-row-sub">{data.serverError}</span>
        </div>
      )}

      {data.incoming && (
        <div className="incoming-card" style={{ marginBottom: 16 }}>
          <div className="row-gap" style={{ justifyContent: 'space-between' }}>
            <div className="row-gap">
              <img className="avatar-img" src={resolveAvatarSrc(data.incoming.peer.avatar)} alt={data.incoming.peer.alias} />
              <div>
                <div className="identity-label">Incoming Transfer</div>
                <div style={{ fontSize: 16, fontWeight: 800, marginTop: 1 }}>
                  {data.incoming.peer.alias} wants to send {data.incoming.files.length} item
                  {data.incoming.files.length === 1 ? '' : 's'}
                </div>
                <div className="peer-meta">
                  {data.incoming.peer.ip} | {formatBytes(data.incoming.totalSize)}
                  {data.settings.smartAutoSort ? ' | Smart Auto-Sort On' : ''}
                </div>
              </div>
            </div>
            <span className="tag">
              <IconShield size={12} /> {data.incoming.peer.protocol.toUpperCase()}
            </span>
          </div>

          <div className="list-stack">
            {data.incoming.files.slice(0, 5).map((f) => (
              <div key={f.id} className="list-row" style={{ padding: '8px 11px' }}>
                {f.thumbDataUrl && (
                  <img className="thumb-img" src={f.thumbDataUrl} alt={f.fileName} />
                )}
                <div className="list-row-main">
                  <div className="list-row-title">{f.isText ? (f.preview || f.fileName) : f.fileName}</div>
                  <div className="list-row-sub">
                    {f.isText ? 'Text message' : formatBytes(f.size)}
                    {f.pageCount ? ` | ${f.pageCount} page${f.pageCount === 1 ? '' : 's'}` : ''}
                    {f.fileType.startsWith('video/') ? ' | Video' : ''}
                    {f.fileType.startsWith('image/') && !f.thumbDataUrl ? ' | Photo' : ''}
                  </div>
                </div>
              </div>
            ))}
            {data.incoming.files.length > 5 && (
              <div className="peer-meta">And {data.incoming.files.length - 5} more items</div>
            )}
          </div>

          {data.incoming.requiresPin && (
            <div>
              <label className="label" htmlFor="incoming-pin">Enter receiver PIN to accept</label>
              <input
                id="incoming-pin"
                className="input mono"
                type="password"
                placeholder="PIN code"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
              />
            </div>
          )}

          <div className="row-gap">
            <button
              className="btn btn-primary"
              onClick={() => {
                bridge.respondIncoming(data.incoming!.sessionId, true, pinInput);
                setPinInput('');
              }}
            >
              Accept & Save
            </button>
            <button
              className="btn btn-danger"
              onClick={() => {
                bridge.respondIncoming(data.incoming!.sessionId, false);
                setPinInput('');
              }}
            >
              Decline
            </button>
          </div>
        </div>
      )}

      <div className="radar-layout">
        <div
          className={`radar-stage${dragOver ? ' drag-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            onGoSend();
            onNotify('Drop files in the Send Deck to queue them');
          }}
        >
          <div className="radar-bg">
            <div className="radar-ring r1" />
            <div className="radar-ring r2" />
            <div className="radar-ring r3" />
            <div className={`radar-pulse${data.scanning ? ' scanning' : ''}`} />
          </div>

          <div className="row-gap" style={{ position: 'relative', zIndex: 3, justifyContent: 'space-between' }}>
            <span className="tag ok">{data.serverRunning ? 'Visible & Ready' : 'Offline'}</span>
            <span className="tag mono">
              <IconWifi size={12} /> {data.directLink.modeLabel}
            </span>
          </div>

          {data.peers.length === 0 ? (
            <div className="radar-center">
              <img className="avatar-img lg" src={resolveAvatarSrc(data.settings.avatar)} alt={data.settings.alias} />
              <div style={{ fontSize: 18, fontWeight: 800, marginTop: 4 }}>{data.settings.alias}</div>
              <div className="section-sub" style={{ maxWidth: 330 }}>
                Open Parachute on your other Windows PC or Android phone on the same Wi-Fi, or use QR Drop for instant pairing.
              </div>
              <div className="row-gap" style={{ marginTop: 6 }}>
                <button className="btn btn-sm" onClick={() => bridge.refreshPeers()}>
                  <IconRefresh size={14} /> Refresh
                </button>
                <button className="btn btn-sm" onClick={onGoQr}>
                  <IconQr size={14} /> Show QR Drop
                </button>
                <button
                  className="btn btn-sm"
                  onClick={() => {
                    bridge.copyText(`${data.localIp}:${data.settings.port}`);
                    onNotify('Copied device address');
                  }}
                >
                  <IconCopy size={14} /> Copy Address
                </button>
              </div>
            </div>
          ) : (
            <div className="peer-grid" style={{ marginTop: 18, marginBottom: 'auto' }}>
              {data.peers.map((peer) => (
                <div key={peer.id} className="peer-card" role="button" tabIndex={0} onClick={() => handlePeerClick(peer)}>
                  <div className="peer-head">
                    <img className="avatar-img" src={resolveAvatarSrc(peer.avatar)} alt={peer.alias} />
                    <button
                      className="btn btn-icon btn-sm"
                      title={peer.favorite ? 'Remove from favorites' : 'Save to favorites'}
                      onClick={(e) => {
                        e.stopPropagation();
                        bridge.toggleFavorite(peer);
                      }}
                    >
                      <IconStar size={15} filled={Boolean(peer.favorite)} />
                    </button>
                  </div>
                  <div>
                    <div className="peer-name">{peer.alias}</div>
                    <div className="peer-meta">{peer.deviceModel || peer.deviceType}</div>
                  </div>
                  <div className="row-gap" style={{ justifyContent: 'space-between', marginTop: 2 }}>
                    <span className="peer-meta mono">{peer.ip}</span>
                    <span className="tag">{data.staged.length > 0 ? 'Send Now' : peer.protocol.toUpperCase()}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="row-gap" style={{ position: 'relative', zIndex: 3, marginTop: 16, justifyContent: 'space-between' }}>
            <span className="peer-meta">
              Key <span className="mono">{shortFingerprint(data.fingerprint)}</span>
            </span>
            <span className="peer-meta">
              Quick Save: <strong style={{ color: 'var(--text-secondary)' }}>{data.settings.quickSave.toUpperCase()}</strong>
            </span>
          </div>
        </div>

        <div className="dock-stack">
          <div className="card-grad">
            <div className="label">Quick Actions</div>
            <div className="list-stack" style={{ marginTop: 8 }}>
              <button className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => bridge.pickFiles()}>
                <IconFile size={16} /> Pick Files to Send
              </button>
              {data.platform !== 'android' && (
                <button className="btn" style={{ justifyContent: 'flex-start' }} onClick={() => bridge.pickFolder()}>
                  <IconFolder size={16} /> Pick a Folder
                </button>
              )}
              <button
                className="btn"
                style={{ justifyContent: 'flex-start' }}
                onClick={() => {
                  bridge.sendLatestScreenshot();
                  onNotify('Queued latest screenshot');
                }}
              >
                <IconCamera size={16} /> Send Latest Screenshot
              </button>
              <button
                className="btn"
                style={{ justifyContent: 'flex-start' }}
                onClick={() => {
                  bridge.pasteClipboard();
                  onNotify('Added clipboard content to Send Deck');
                }}
              >
                <IconClipboard size={16} /> Grab Clipboard (Text / Image)
              </button>
            </div>
          </div>

          <div className="card">
            <form onSubmit={handleConnectManual}>
              <label className="label" htmlFor="manual-ip">Connect by IP Address</label>
              <div className="row-gap" style={{ flexWrap: 'nowrap' }}>
                <input
                  id="manual-ip"
                  className="input mono"
                  placeholder="192.168.1.50"
                  value={manualIp}
                  onChange={(e) => setManualIp(e.target.value)}
                />
                <button className="btn btn-primary" type="submit">Find</button>
              </div>
            </form>
            <div className="list-row-sub" style={{ marginTop: 8 }}>
              {data.directLink.hint}
            </div>
          </div>

          <div className="card">
            <div className="setting-row" style={{ paddingTop: 0, borderBottom: 'none' }}>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>Quick Save Mode</div>
                <div className="list-row-sub">Accept incoming files without asking</div>
              </div>
              <button
                className={`toggle${data.settings.quickSave !== 'off' ? ' on' : ''}`}
                aria-label="Toggle quick save"
                onClick={() =>
                  bridge.updateSettings({
                    quickSave: data.settings.quickSave === 'off' ? 'all' : 'off',
                  })
                }
              >
                <span className="toggle-knob" />
              </button>
            </div>
            <div className="row-gap" style={{ marginTop: 10 }}>
              <button className="btn btn-sm" onClick={() => bridge.openDownloadFolder()}>
                <IconFolder size={14} /> {data.platform === 'android' ? 'Open Saved Files' : 'Open Downloads'}
              </button>
              {data.directLink.hotspotDetected && (
                <span className="tag ok">Direct Hotspot Ready</span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
