import type { AppSettings, AppSnapshot, FavoriteDevice, PeerDevice } from './types';
import { generateAlias } from './lib/format';

declare global {
  interface Window {
    chrome?: {
      webview?: {
        postMessage: (message: unknown) => void;
        addEventListener: (type: string, listener: (ev: { data: unknown }) => void) => void;
      };
    };
    ParachuteAndroid?: {
      postMessage: (json: string) => void;
    };
    __parachuteReceive?: (payload: string | AppSnapshot) => void;
  }
}

type SnapshotListener = (snapshot: AppSnapshot) => void;
const listeners = new Set<SnapshotListener>();

function randomToken(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 8; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

let previewState: AppSnapshot = {
  version: '1.0.0',
  platform: 'preview',
  portableMode: false,
  localIp: '192.168.1.42',
  allIps: ['192.168.1.42'],
  fingerprint: 'A4F9C201B7E8431290D16E7C84F2A15D334901BC4451E289F00123456789ABCD',
  serverRunning: true,
  scanning: false,
  settings: {
    alias: generateAlias(),
    avatar: 'boy_01.png',
    deviceModel: 'Windows PC',
    deviceType: 'desktop',
    port: 53317,
    multicastAddress: '224.0.0.167',
    protocol: 'https',
    downloadFolder: 'C:\\Users\\Downloads\\Parachute',
    quickSave: 'off',
    smartAutoSort: true,
    requirePin: false,
    pinCode: '',
    minimizeToTray: true,
    autoStart: false,
    contextMenuEnabled: true,
    clipboardAutoSync: false,
    autoCheckUpdates: true,
    webShareEnabled: true,
    saveTextToHistory: true,
    hasSeenWelcome: true,
  },
  peers: [
    {
      id: 'preview-phone-1',
      alias: 'Velvet Harbor',
      avatar: 'girl_03.png',
      version: '2.0',
      deviceModel: 'Android Phone',
      deviceType: 'mobile',
      fingerprint: 'D123456789ABCDEF123456789ABCDEF123456789ABCDEF123456789ABCDEF01',
      ip: '192.168.1.58',
      port: 53317,
      protocol: 'https',
      download: true,
      lastSeen: Date.now() - 4000,
      favorite: true,
      verified: true,
    },
    {
      id: 'preview-desk-2',
      alias: 'Crisp Beacon',
      avatar: 'boy_07.png',
      version: '2.0',
      deviceModel: 'Windows PC',
      deviceType: 'desktop',
      fingerprint: 'E987654321FEDCBA987654321FEDCBA987654321FEDCBA987654321FEDCBA02',
      ip: '192.168.1.63',
      port: 53317,
      protocol: 'https',
      download: false,
      lastSeen: Date.now() - 12000,
      favorite: false,
    },
  ],
  favorites: [
    {
      id: 'preview-phone-1',
      alias: 'Velvet Harbor',
      avatar: 'girl_03.png',
      ip: '192.168.1.58',
      port: 53317,
      protocol: 'https',
      deviceType: 'mobile',
      deviceModel: 'Android Phone',
      fingerprint: 'D123456789ABCDEF123456789ABCDEF123456789ABCDEF123456789ABCDEF01',
      verified: true,
    },
  ],
  staged: [],
  history: [],
  incoming: null,
  activeTransfer: null,
  qrShare: {
    enabled: true,
    token: randomToken(),
    url: 'https://192.168.1.42:53317/q/DEMO4298',
    expiresAt: Date.now() + 60_000,
    secondsLeft: 60,
    pinRequired: false,
    fileCount: 0,
  },
  directLink: {
    hotspotDetected: false,
    modeLabel: 'Local Wi-Fi',
    localIp: '192.168.1.42',
    hint: 'For router-free transfers, turn on Mobile Hotspot on Windows or Wi-Fi Direct on Android and connect the other device.',
  },
  updateState: {
    checking: false,
    downloading: false,
    progress: 0,
    available: false,
    showPopup: false,
    latestVersion: '',
    releaseNotes: '',
    downloadSizeBytes: 0,
    lastCheckedAt: 0,
    statusMessage: 'Ready to check for updates',
  },
};

function emit(snapshot: AppSnapshot) {
  for (const fn of listeners) fn(snapshot);
}

function attachNativeListeners() {
  if (typeof window === 'undefined') return;
  window.__parachuteReceive = (payload) => {
    try {
      const data = typeof payload === 'string' ? JSON.parse(payload) : payload;
      if (data && data.type === 'state' && data.payload) {
        emit(data.payload as AppSnapshot);
      } else if (data && data.settings && data.peers) {
        emit(data as AppSnapshot);
      }
    } catch {
      // ignore malformed native event
    }
  };
  window.chrome?.webview?.addEventListener('message', (ev) => {
    const msg = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
    if (msg && msg.type === 'state' && msg.payload) {
      emit(msg.payload as AppSnapshot);
    }
  });
}

attachNativeListeners();

function hasNativeHost(): boolean {
  return Boolean(window.chrome?.webview || window.ParachuteAndroid);
}

export function subscribeState(listener: SnapshotListener): () => void {
  listeners.add(listener);
  if (!hasNativeHost()) {
    listener(previewState);
  } else {
    sendAction('getState');
  }
  return () => listeners.delete(listener);
}

export function sendAction(action: string, payload: Record<string, unknown> = {}) {
  const envelope = { action, payload };
  if (window.chrome?.webview) {
    window.chrome.webview.postMessage(JSON.stringify(envelope));
    return;
  }
  if (window.ParachuteAndroid) {
    window.ParachuteAndroid.postMessage(JSON.stringify(envelope));
    return;
  }

  switch (action) {
    case 'updateSettings':
      previewState = {
        ...previewState,
        settings: { ...previewState.settings, ...(payload as Partial<AppSettings>) },
      };
      break;
    case 'rotateQr': {
      const tok = randomToken();
      previewState = {
        ...previewState,
        qrShare: {
          ...previewState.qrShare,
          token: tok,
          url: `${previewState.settings.protocol}://${previewState.localIp}:${previewState.settings.port}/q/${tok}`,
          expiresAt: Date.now() + 60_000,
          secondsLeft: 60,
        },
      };
      break;
    }
    case 'setQrShare':
      previewState = {
        ...previewState,
        settings: { ...previewState.settings, webShareEnabled: Boolean(payload.enabled) },
        qrShare: { ...previewState.qrShare, enabled: Boolean(payload.enabled) },
      };
      break;
    case 'scan':
      previewState = { ...previewState, scanning: true };
      emit(previewState);
      setTimeout(() => {
        previewState = { ...previewState, scanning: false };
        emit(previewState);
      }, 800);
      return;
    case 'addText': {
      const text = String(payload.text ?? '').trim();
      if (text) {
        previewState = {
          ...previewState,
          staged: [
            ...previewState.staged,
            {
              id: `txt-${Date.now()}`,
              fileName: `Message-${previewState.staged.length + 1}.txt`,
              size: new TextEncoder().encode(text).length,
              fileType: 'text/plain',
              isText: true,
              preview: text,
            },
          ],
        };
      }
      break;
    }
    case 'removeStaged':
      previewState = { ...previewState, staged: previewState.staged.filter((s) => s.id !== payload.id) };
      break;
    case 'clearStaged':
      previewState = { ...previewState, staged: [] };
      break;
    case 'toggleFavorite': {
      const peer = payload.peer as PeerDevice;
      if (peer) {
        const exists = previewState.favorites.some((f) => f.ip === peer.ip && f.port === peer.port);
        const favorites: FavoriteDevice[] = exists
          ? previewState.favorites.filter((f) => !(f.ip === peer.ip && f.port === peer.port))
          : [...previewState.favorites, {
              id: peer.id,
              alias: peer.alias,
              avatar: peer.avatar,
              ip: peer.ip,
              port: peer.port,
              protocol: peer.protocol,
              deviceType: peer.deviceType,
              deviceModel: peer.deviceModel,
              fingerprint: peer.fingerprint,
              verified: peer.verified,
            }];
        previewState = {
          ...previewState,
          favorites,
          peers: previewState.peers.map((p) =>
            p.ip === peer.ip && p.port === peer.port ? { ...p, favorite: !exists } : p,
          ),
        };
      }
      break;
    }
    case 'removeFavorite':
      previewState = { ...previewState, favorites: previewState.favorites.filter((f) => f.id !== payload.id) };
      break;
    case 'clearHistory':
      previewState = { ...previewState, history: [] };
      break;
    case 'checkUpdates':
      previewState = {
        ...previewState,
        updateState: {
          ...previewState.updateState,
          checking: false,
          lastCheckedAt: Date.now(),
          statusMessage: 'You are up to date (v1.0.0)',
        },
      };
      break;
    case 'dismissUpdate':
      previewState = {
        ...previewState,
        updateState: { ...previewState.updateState, showPopup: false },
      };
      break;
    default:
      break;
  }
  emit(previewState);
}

export const bridge = {
  refreshPeers: () => sendAction('scan'),
  pickFiles: () => sendAction('pickFiles'),
  pickFolder: () => sendAction('pickFolder'),
  pickAvatarImage: () => sendAction('pickAvatarImage'),
  sendLatestScreenshot: () => sendAction('sendLatestScreenshot'),
  pasteClipboard: () => sendAction('pasteClipboard'),
  addText: (text: string) => sendAction('addText', { text }),
  removeStaged: (id: string) => sendAction('removeStaged', { id }),
  clearStaged: () => sendAction('clearStaged'),
  sendToPeer: (peer: PeerDevice) => sendAction('sendToPeer', {
    peerId: peer.id,
    ip: peer.ip,
    port: peer.port,
    protocol: peer.protocol,
  }),
  addManualPeer: (ip: string, port: number, protocol: string) => sendAction('addManualPeer', { ip, port, protocol }),
  connectQrCode: (codeOrUrl: string) => sendAction('connectQrCode', { codeOrUrl }),
  rotateQr: () => sendAction('rotateQr'),
  setQrShare: (enabled: boolean) => sendAction('setQrShare', { enabled }),
  respondIncoming: (sessionId: string, accept: boolean, pin?: string) => sendAction('respondIncoming', { sessionId, accept, pin: pin ?? '' }),
  pauseTransfer: (sessionId: string) => sendAction('pauseTransfer', { sessionId }),
  resumeTransfer: (sessionId: string) => sendAction('resumeTransfer', { sessionId }),
  cancelTransfer: (sessionId: string) => sendAction('cancelTransfer', { sessionId }),
  dismissTransfer: () => sendAction('dismissTransfer'),
  toggleFavorite: (peer: PeerDevice) => sendAction('toggleFavorite', { peer }),
  removeFavorite: (id: string) => sendAction('removeFavorite', { id }),
  pickDownloadFolder: () => sendAction('pickDownloadFolder'),
  openDownloadFolder: () => sendAction('openDownloadFolder'),
  openHistoryItem: (id: string) => sendAction('openHistoryItem', { id }),
  openHistoryFolder: (id: string) => sendAction('openHistoryFolder', { id }),
  clearHistory: () => sendAction('clearHistory'),
  updateSettings: (patch: Partial<AppSettings>) => sendAction('updateSettings', patch as Record<string, unknown>),
  checkUpdates: (manual = true) => sendAction('checkUpdates', { manual }),
  installUpdate: () => sendAction('installUpdate'),
  dismissUpdate: () => sendAction('dismissUpdate'),
  copyText: (text: string) => sendAction('copyText', { text }),
  windowControl: (cmd: 'minimize' | 'maximize' | 'close' | 'drag') => sendAction('windowControl', { cmd }),
};
