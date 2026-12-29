import { useEffect, useState } from 'react';
import type { AppSnapshot, NavTab } from './types';
import { bridge, subscribeState } from './bridge';
import { resolveAvatarSrc } from './lib/avatars';
import { shortFingerprint } from './lib/format';
import { RadarPanel } from './components/RadarPanel';
import { SendPanel } from './components/SendPanel';
import { QrDropPanel } from './components/QrDropPanel';
import { FavoritesPanel } from './components/FavoritesPanel';
import { HistoryPanel } from './components/HistoryPanel';
import { SettingsPanel } from './components/SettingsPanel';
import { TransferModal } from './components/TransferModal';
import { UpdateModal } from './components/UpdateModal';
import { WelcomeModal } from './components/WelcomeModal';
import {
  IconCopy,
  IconHistory,
  IconMax,
  IconMin,
  IconQr,
  IconRadar,
  IconSend,
  IconSettings,
  IconStar,
  IconX,
} from './components/Icons';

const NAV_ITEMS: { id: NavTab; label: string; short: string; Icon: (p: { size?: number }) => React.JSX.Element }[] = [
  { id: 'radar', label: 'Nearby Radar', short: 'Radar', Icon: IconRadar },
  { id: 'send', label: 'Send Deck', short: 'Send', Icon: IconSend },
  { id: 'qr', label: 'QR Drop', short: 'QR', Icon: IconQr },
  { id: 'favorites', label: 'Favorites', short: 'Saved', Icon: IconStar },
  { id: 'history', label: 'History', short: 'History', Icon: IconHistory },
  { id: 'settings', label: 'Settings', short: 'Settings', Icon: IconSettings },
];

export function App() {
  const [data, setData] = useState<AppSnapshot | null>(null);
  const [tab, setTab] = useState<NavTab>('radar');
  const [toast, setToast] = useState<string | null>(null);
  const [showWelcomeManual, setShowWelcomeManual] = useState(false);

  useEffect(() => {
    return subscribeState((snapshot) => setData(snapshot));
  }, []);

  const notify = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 2400);
  };

  if (!data) {
    return (
      <div className="app-shell" style={{ display: 'grid', placeItems: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
          <img className="brand-lockup-banner" src="./brand/lockup.png" alt="Parachute - Files, Free to Fly." style={{ maxWidth: 280 }} />
          <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--text-secondary)' }}>Starting Parachute...</div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <header
        className="top-deck"
        onMouseDown={(e) => {
          if (data.platform === 'windows' && (e.target as HTMLElement).closest('button') === null) {
            bridge.windowControl('drag');
          }
        }}
      >
        <div className="top-brand">
          <img className="top-symbol" src="./brand/symbol.png" alt="Parachute" />
          <div className="top-wordmark-wrap">
            <div className="top-brand-title">Parachute</div>
            <div className="top-brand-sub">Files, Free to Fly.</div>
          </div>
        </div>

        <div className="top-status">
          <button
            className="status-chip hide-sm"
            title="Copy local address"
            onClick={() => {
              bridge.copyText(`${data.localIp}:${data.settings.port}`);
              notify('Address copied');
            }}
          >
            <span className={`status-dot${data.serverRunning ? '' : ' off'}`} />
            <span className="mono">{data.localIp}:{data.settings.port}</span>
            <IconCopy size={13} />
          </button>

          <button
            className="status-chip"
            title="Toggle Quick Save"
            onClick={() =>
              bridge.updateSettings({
                quickSave: data.settings.quickSave === 'off' ? 'all' : 'off',
              })
            }
          >
            <span className={`status-dot${data.settings.quickSave !== 'off' ? '' : ' warn'}`} />
            Quick Save {data.settings.quickSave !== 'off' ? 'On' : 'Off'}
          </button>

          {data.platform === 'windows' && (
            <div className="win-controls">
              <button className="win-btn" title="Minimize" onClick={() => bridge.windowControl('minimize')}>
                <IconMin />
              </button>
              <button className="win-btn" title="Maximize" onClick={() => bridge.windowControl('maximize')}>
                <IconMax />
              </button>
              <button className="win-btn close" title="Close" onClick={() => bridge.windowControl('close')}>
                <IconX size={15} />
              </button>
            </div>
          )}
        </div>
      </header>

      <div className="workspace">
        <aside className="side-rail">
          <nav className="rail-nav" aria-label="Primary navigation">
            {NAV_ITEMS.map(({ id, label, Icon }) => (
              <button
                key={id}
                className={`nav-item${tab === id ? ' active' : ''}`}
                onClick={() => setTab(id)}
              >
                <Icon size={17} />
                <span>{label}</span>
                {id === 'radar' && data.peers.length > 0 && (
                  <span className="nav-badge">{data.peers.length}</span>
                )}
                {id === 'send' && data.staged.length > 0 && (
                  <span className="nav-badge">{data.staged.length}</span>
                )}
              </button>
            ))}
          </nav>

          <div className="identity-card">
            <div className="identity-row">
              <img className="avatar-img" src={resolveAvatarSrc(data.settings.avatar)} alt={data.settings.alias} />
              <div style={{ minWidth: 0 }}>
                <div className="identity-label">This Device</div>
                <div className="identity-name">{data.settings.alias}</div>
              </div>
            </div>
            <div className="identity-meta">
              <span className="mono">{shortFingerprint(data.fingerprint)}</span>
              <span>v{data.version}</span>
            </div>
          </div>
        </aside>

        <main className="main-view">
          {tab === 'radar' && (
            <RadarPanel
              data={data}
              onNotify={notify}
              onGoSend={() => setTab('send')}
              onGoQr={() => setTab('qr')}
            />
          )}
          {tab === 'send' && (
            <SendPanel data={data} onNotify={notify} onGoQr={() => setTab('qr')} />
          )}
          {tab === 'qr' && <QrDropPanel data={data} onNotify={notify} />}
          {tab === 'favorites' && (
            <FavoritesPanel data={data} onNotify={notify} onGoSend={() => setTab('send')} />
          )}
          {tab === 'history' && <HistoryPanel data={data} onNotify={notify} />}
          {tab === 'settings' && (
            <SettingsPanel
              data={data}
              onNotify={notify}
              onOpenGuide={() => setShowWelcomeManual(true)}
            />
          )}
        </main>
      </div>

      <nav className="bottom-dock" aria-label="Mobile navigation">
        {NAV_ITEMS.map(({ id, short, Icon }) => (
          <button
            key={id}
            className={`bottom-tab${tab === id ? ' active' : ''}`}
            onClick={() => setTab(id)}
          >
            <Icon size={17} />
            <span>{short}</span>
          </button>
        ))}
      </nav>

      {data.activeTransfer && <TransferModal transfer={data.activeTransfer} />}
      {data.updateState?.showPopup && data.updateState.available && (
        <UpdateModal update={data.updateState} currentVersion={data.version} />
      )}
      {(showWelcomeManual || data.settings.hasSeenWelcome === false) && (
        <WelcomeModal
          platform={data.platform}
          onFinish={() => {
            setShowWelcomeManual(false);
            if (data.settings.hasSeenWelcome === false) {
              bridge.updateSettings({ hasSeenWelcome: true });
            }
          }}
        />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

export default App;
