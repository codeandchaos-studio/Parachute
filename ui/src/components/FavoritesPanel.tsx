import { useState } from 'react';
import type { AppSnapshot } from '../types';
import { bridge } from '../bridge';
import { resolveAvatarSrc } from '../lib/avatars';
import { IconPlus, IconSend, IconTrash } from './Icons';

interface Props {
  data: AppSnapshot;
  onNotify: (msg: string) => void;
  onGoSend: () => void;
}

export function FavoritesPanel({ data, onNotify, onGoSend }: Props) {
  const [ip, setIp] = useState('');
  const [port, setPort] = useState(String(data.settings.port));

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ip.trim()) return;
    bridge.addManualPeer(ip.trim(), Number.parseInt(port, 10) || data.settings.port, data.settings.protocol);
    onNotify(`Searching for ${ip.trim()}`);
    setIp('');
  };

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Favorites</h1>
          <p className="section-sub">Trusted devices pinned for instant sending, clipboard sync, and right-click sharing</p>
        </div>
      </div>

      <div className="card-grad" style={{ marginBottom: 14 }}>
        <form onSubmit={handleAdd} className="row-gap" style={{ alignItems: 'flex-end' }}>
          <div style={{ flex: '2 1 200px' }}>
            <label className="label" htmlFor="fav-ip">Device IP Address</label>
            <input
              id="fav-ip"
              className="input mono"
              placeholder="192.168.1.40"
              value={ip}
              onChange={(e) => setIp(e.target.value)}
            />
          </div>
          <div style={{ flex: '0 1 110px' }}>
            <label className="label" htmlFor="fav-port">Port</label>
            <input
              id="fav-port"
              className="input mono"
              value={port}
              onChange={(e) => setPort(e.target.value)}
            />
          </div>
          <button className="btn btn-primary" type="submit">
            <IconPlus size={15} /> Find & Pin
          </button>
        </form>
      </div>

      {data.favorites.length === 0 ? (
        <div className="card">
          <div className="peer-meta">
            No saved devices yet. Tap the star icon on any device card inside Nearby Radar to pin it here.
          </div>
        </div>
      ) : (
        <div className="peer-grid">
          {data.favorites.map((fav) => {
            const livePeer = data.peers.find((p) => p.ip === fav.ip && p.port === fav.port);
            return (
              <div key={fav.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="peer-head">
                  <img className="avatar-img" src={resolveAvatarSrc(livePeer?.avatar || fav.avatar)} alt={fav.alias} />
                  <span className={`tag ${livePeer ? 'ok' : ''}`}>{livePeer ? 'Online' : 'Saved'}</span>
                </div>
                <div>
                  <div className="peer-name">{fav.alias}</div>
                  <div className="peer-meta mono">{fav.ip}:{fav.port}</div>
                </div>
                <div className="row-gap" style={{ justifyContent: 'space-between', marginTop: 4 }}>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={() => {
                      if (data.staged.length === 0) {
                        onGoSend();
                        onNotify(`Queue items to send to ${fav.alias}`);
                        return;
                      }
                      bridge.sendToPeer(
                        livePeer ?? {
                          ...fav,
                          avatar: fav.avatar || 'boy_01.png',
                          version: '2.0',
                          download: false,
                          lastSeen: Date.now(),
                        },
                      );
                    }}
                  >
                    <IconSend size={13} /> Send
                  </button>
                  <button
                    className="btn btn-danger btn-sm btn-icon"
                    title="Remove favorite"
                    onClick={() => bridge.removeFavorite(fav.id)}
                  >
                    <IconTrash size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
