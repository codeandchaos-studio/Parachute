import { useRef, useState } from 'react';
import type { AppSnapshot, QuickSaveMode } from '../types';
import { bridge } from '../bridge';
import { BUILTIN_AVATARS, resolveAvatarSrc } from '../lib/avatars';
import { generateAlias, shortFingerprint } from '../lib/format';
import { IconFolder, IconRefresh, IconUpload } from './Icons';

interface Props {
  data: AppSnapshot;
  onNotify: (msg: string) => void;
  onOpenGuide: () => void;
}

export function SettingsPanel({ data, onNotify, onOpenGuide }: Props) {
  const { settings } = data;
  const [aliasDraft, setAliasDraft] = useState(settings.alias);
  const [portDraft, setPortDraft] = useState(String(settings.port));
  const [multicastDraft, setMulticastDraft] = useState(settings.multicastAddress);
  const [pinDraft, setPinDraft] = useState(settings.pinCode);
  const [avatarTab, setAvatarTab] = useState<'Boys' | 'Girls'>('Boys');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const saveIdentity = () => {
    const clean = aliasDraft.trim();
    if (!clean) return;
    bridge.updateSettings({ alias: clean });
    onNotify('Device name updated');
  };

  const handleUploadAvatar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 128;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        const dataUrl = canvas.toDataURL('image/png', 0.9);
        bridge.updateSettings({ avatar: dataUrl });
        onNotify('Custom avatar saved');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const saveNetwork = () => {
    const p = Number.parseInt(portDraft, 10);
    if (!Number.isFinite(p) || p < 1024 || p > 65535) {
      onNotify('Enter a port between 1024 and 65535');
      return;
    }
    bridge.updateSettings({
      port: p,
      multicastAddress: multicastDraft.trim() || '224.0.0.167',
    });
    onNotify('Network settings updated');
  };

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Settings</h1>
          <p className="section-sub">
            Parachute v{data.version} {data.portableMode ? '(Portable Mode)' : ''} | Files, Free to Fly.
          </p>
        </div>
      </div>

      <div className="settings-grid">
        <div className="card-grad" style={{ gridColumn: '1 / -1' }}>
          <div className="label">Device Identity & Avatar</div>
          <div className="row-gap" style={{ alignItems: 'center', marginBottom: 14 }}>
            <img className="avatar-img lg" src={resolveAvatarSrc(settings.avatar)} alt={settings.alias} />
            <div style={{ flex: '1 1 240px' }}>
              <div className="row-gap" style={{ flexWrap: 'nowrap' }}>
                <input
                  className="input"
                  value={aliasDraft}
                  onChange={(e) => setAliasDraft(e.target.value)}
                  placeholder="Enter any device name"
                />
                <button
                  className="btn btn-icon"
                  title="Pick a random name"
                  onClick={() => {
                    const next = generateAlias();
                    setAliasDraft(next);
                    bridge.updateSettings({ alias: next });
                  }}
                >
                  <IconRefresh size={15} />
                </button>
                <button className="btn btn-primary" onClick={saveIdentity}>Save</button>
              </div>
              <div className="row-gap" style={{ marginTop: 8 }}>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={handleUploadAvatar}
                />
                <button
                  className="btn btn-sm"
                  onClick={() => fileRef.current?.click()}
                >
                  <IconUpload size={14} /> Upload Custom Photo
                </button>
                <span className="peer-meta">
                  Shown alongside your name on other Parachute devices
                </span>
              </div>
            </div>
          </div>

          <div className="row-gap" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
            <div className="row-gap">
              <button
                className={`btn btn-sm${avatarTab === 'Boys' ? ' btn-primary' : ''}`}
                onClick={() => setAvatarTab('Boys')}
              >
                Boys Avatars (16)
              </button>
              <button
                className={`btn btn-sm${avatarTab === 'Girls' ? ' btn-primary' : ''}`}
                onClick={() => setAvatarTab('Girls')}
              >
                Girls Avatars (10)
              </button>
            </div>
            <span className="tag mono">Key {shortFingerprint(data.fingerprint)}</span>
          </div>

          <div className="avatar-grid">
            {BUILTIN_AVATARS.filter((a) => a.group === avatarTab).map((a) => (
              <button
                key={a.id}
                className={`avatar-option${settings.avatar === a.id ? ' selected' : ''}`}
                title={a.label}
                onClick={() => {
                  bridge.updateSettings({ avatar: a.id });
                  onNotify(`Avatar updated to ${a.label}`);
                }}
              >
                <img src={resolveAvatarSrc(a.id)} alt={a.label} />
              </button>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="label">Receiving & Smart Storage</div>
          <div className="setting-row">
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 700 }}>
                {data.platform === 'android' ? 'Saved Files Location' : 'Default Download Folder'}
              </div>
              <div className="list-row-sub" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {settings.downloadFolder}
              </div>
            </div>
            {data.platform !== 'android' && (
              <button className="btn btn-sm" onClick={() => bridge.pickDownloadFolder()}>
                <IconFolder size={14} /> Change
              </button>
            )}
          </div>

          <div className="setting-row">
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>Smart Auto-Sort</div>
              <div className="list-row-sub">
                {data.platform === 'android'
                  ? 'Sorts into Pictures, Movies, Music, Documents, Programs & Compressed'
                  : 'Sorts into Pictures, Videos, Music, Documents, Programs & Compressed'}
              </div>
            </div>
            <button
              className={`toggle${settings.smartAutoSort ? ' on' : ''}`}
              onClick={() => bridge.updateSettings({ smartAutoSort: !settings.smartAutoSort })}
            >
              <span className="toggle-knob" />
            </button>
          </div>

          <div className="setting-row">
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>Quick Save</div>
              <div className="list-row-sub">Skip the prompt when files arrive</div>
            </div>
            <select
              className="select"
              style={{ width: 'auto' }}
              value={settings.quickSave}
              onChange={(e) => bridge.updateSettings({ quickSave: e.target.value as QuickSaveMode })}
            >
              <option value="off">Ask Every Time</option>
              <option value="favorites">Favorites Only</option>
              <option value="all">Accept All</option>
            </select>
          </div>

          <div className="setting-row">
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>Save Text to History</div>
              <div className="list-row-sub">Keep received notes inside History</div>
            </div>
            <button
              className={`toggle${settings.saveTextToHistory ? ' on' : ''}`}
              onClick={() => bridge.updateSettings({ saveTextToHistory: !settings.saveTextToHistory })}
            >
              <span className="toggle-knob" />
            </button>
          </div>
        </div>

        <div className="card">
          <div className="label">Security & PIN</div>
          <div className="setting-row">
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>Encrypted Transfers (HTTPS)</div>
              <div className="list-row-sub">Protect every file stream across shared Wi-Fi</div>
            </div>
            <button
              className={`toggle${settings.protocol === 'https' ? ' on' : ''}`}
              onClick={() =>
                bridge.updateSettings({
                  protocol: settings.protocol === 'https' ? 'http' : 'https',
                })
              }
            >
              <span className="toggle-knob" />
            </button>
          </div>

          <div className="setting-row">
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>Require PIN Code</div>
              <div className="list-row-sub">Ask senders for this code before saving</div>
            </div>
            <button
              className={`toggle${settings.requirePin ? ' on' : ''}`}
              onClick={() => bridge.updateSettings({ requirePin: !settings.requirePin })}
            >
              <span className="toggle-knob" />
            </button>
          </div>

          {settings.requirePin && (
            <div style={{ marginTop: 10 }}>
              <label className="label" htmlFor="pin-setting">PIN Code</label>
              <div className="row-gap" style={{ flexWrap: 'nowrap' }}>
                <input
                  id="pin-setting"
                  className="input mono"
                  value={pinDraft}
                  onChange={(e) => setPinDraft(e.target.value)}
                  placeholder="Enter PIN"
                />
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    bridge.updateSettings({ pinCode: pinDraft.trim() });
                    onNotify('PIN saved');
                  }}
                >
                  Save
                </button>
              </div>
            </div>
          )}

          <div className="setting-row" style={{ marginTop: 6 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>Shared Clipboard Sync</div>
              <div className="list-row-sub">Sync copied text and images with online Favorites</div>
            </div>
            <button
              className={`toggle${settings.clipboardAutoSync ? ' on' : ''}`}
              onClick={() => bridge.updateSettings({ clipboardAutoSync: !settings.clipboardAutoSync })}
            >
              <span className="toggle-knob" />
            </button>
          </div>
        </div>

        <div className="card">
          <div className="label">
            {data.platform === 'android' ? 'Network & Android Shortcuts' : 'Network & OS Integration'}
          </div>
          <div className="grid-2" style={{ marginBottom: 10 }}>
            <div>
              <label className="label" htmlFor="net-port">Port (TCP & UDP)</label>
              <input
                id="net-port"
                className="input mono"
                value={portDraft}
                onChange={(e) => setPortDraft(e.target.value)}
              />
            </div>
            <div>
              <label className="label" htmlFor="net-mcast">Discovery Group</label>
              <input
                id="net-mcast"
                className="input mono"
                value={multicastDraft}
                onChange={(e) => setMulticastDraft(e.target.value)}
              />
            </div>
          </div>
          <div className="row-gap" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
            <span className="list-row-sub">Mode: {data.directLink.modeLabel}</span>
            <button className="btn btn-primary btn-sm" onClick={saveNetwork}>Apply Network</button>
          </div>

          {data.platform === 'windows' && (
            <>
              <div className="setting-row">
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>Explorer Right-Click Menu</div>
                  <div className="list-row-sub">Show "Send with Parachute" on files and folders</div>
                </div>
                <button
                  className={`toggle${settings.contextMenuEnabled ? ' on' : ''}`}
                  onClick={() => bridge.updateSettings({ contextMenuEnabled: !settings.contextMenuEnabled })}
                >
                  <span className="toggle-knob" />
                </button>
              </div>
              <div className="setting-row">
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>Start Silently at Windows Boot</div>
                  <div className="list-row-sub">Run in tray at startup using minimal memory</div>
                </div>
                <button
                  className={`toggle${settings.autoStart ? ' on' : ''}`}
                  onClick={() => bridge.updateSettings({ autoStart: !settings.autoStart })}
                >
                  <span className="toggle-knob" />
                </button>
              </div>
              <div className="setting-row">
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>Minimize to System Tray</div>
                  <div className="list-row-sub">Unloads the interface when closed so RAM stays low</div>
                </div>
                <button
                  className={`toggle${settings.minimizeToTray ? ' on' : ''}`}
                  onClick={() => bridge.updateSettings({ minimizeToTray: !settings.minimizeToTray })}
                >
                  <span className="toggle-knob" />
                </button>
              </div>
            </>
          )}

          {data.platform === 'android' && (
            <>
              <div className="setting-row">
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>Quick Settings Tile</div>
                  <div className="list-row-sub">Pull down your phone shade and tap Edit to add Parachute for instant access</div>
                </div>
                <span className="tag ok">Ready</span>
              </div>
              <div className="setting-row">
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700 }}>Android Share Sheet</div>
                  <div className="list-row-sub">Share photos, videos, APKs, or links from any app directly to Parachute</div>
                </div>
                <span className="tag ok">Enabled</span>
              </div>
            </>
          )}
        </div>

        <div className="card-grad" style={{ gridColumn: '1 / -1' }}>
          <div className="row-gap" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
            <div>
              <div className="label" style={{ marginBottom: 2 }}>Software Updates</div>
              <div style={{ fontSize: 15, fontWeight: 800 }}>
                {data.updateState.available
                  ? `Parachute v${data.updateState.latestVersion} is available`
                  : `Parachute v${data.version}`}
              </div>
              <div className="list-row-sub" style={{ marginTop: 2 }}>
                {data.updateState.error
                  ? data.updateState.error
                  : data.updateState.statusMessage || 'Check GitHub Releases for the latest version without losing any data.'}
              </div>
            </div>
            <div className="row-gap">
              {data.updateState.available && (
                <button className="btn btn-primary" onClick={() => bridge.installUpdate()}>
                  Update Now
                </button>
              )}
              <button
                className={data.updateState.available ? 'btn' : 'btn btn-primary'}
                disabled={data.updateState.checking || data.updateState.downloading}
                onClick={() => bridge.checkUpdates(true)}
              >
                <IconRefresh size={15} />
                {data.updateState.checking ? 'Checking...' : 'Check for Updates'}
              </button>
            </div>
          </div>

          <div className="setting-row" style={{ marginTop: 10, paddingBottom: 0 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>Check Automatically on Startup</div>
              <div className="list-row-sub">Stays silent when up to date; shows a popup only when a newer version exists</div>
            </div>
            <button
              className={`toggle${settings.autoCheckUpdates ? ' on' : ''}`}
              onClick={() => bridge.updateSettings({ autoCheckUpdates: !settings.autoCheckUpdates })}
            >
              <span className="toggle-knob" />
            </button>
          </div>
        </div>

        <div className="card" style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
          <img className="brand-lockup-banner" src="./brand/lockup.png" alt="Parachute - Files, Free to Fly." />
          <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>CODE &amp; CHAOS</div>
            <div className="peer-meta">we build stuff. | Free forever, zero tracking, local-first</div>
            <div className="row-gap" style={{ justifyContent: 'flex-end' }}>
              <button className="btn btn-sm" onClick={onOpenGuide}>How to Connect</button>
              <span className="tag mono">v{data.version}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
