export type DeviceType = 'desktop' | 'mobile' | 'web' | 'headless' | 'server';
export type QuickSaveMode = 'off' | 'favorites' | 'all';
export type ProtocolMode = 'https' | 'http';
export type NavTab = 'radar' | 'send' | 'qr' | 'favorites' | 'history' | 'settings';

export interface PeerDevice {
  id: string;
  alias: string;
  avatar: string; // e.g. "boy_01.png" or "data:image/..."
  version: string;
  deviceModel: string;
  deviceType: DeviceType;
  fingerprint: string;
  ip: string;
  port: number;
  protocol: ProtocolMode;
  download: boolean;
  lastSeen: number;
  favorite?: boolean;
  verified?: boolean;
  directHotspot?: boolean;
}

export interface StagedItem {
  id: string;
  fileName: string;
  size: number;
  fileType: string;
  isText: boolean;
  preview?: string;
  thumbDataUrl?: string; // base64 JPEG/PNG thumbnail for image preview before accept
  pageCount?: number; // PDF page count hint
  lastModifiedMs?: number;
  localPath?: string;
}

export interface IncomingRequest {
  sessionId: string;
  peer: PeerDevice;
  files: StagedItem[];
  totalSize: number;
  requiresPin: boolean;
  receivedAt: number;
}

export interface TransferFileProgress {
  id: string;
  fileName: string;
  size: number;
  transferred: number;
  status: 'pending' | 'active' | 'paused' | 'done' | 'failed' | 'cancelled';
  error?: string;
  verifiedChunks?: number;
  totalChunks?: number;
}

export interface ActiveTransfer {
  sessionId: string;
  direction: 'send' | 'receive';
  peerAlias: string;
  peerAvatar?: string;
  peerIp: string;
  status: 'waiting' | 'active' | 'paused' | 'done' | 'declined' | 'cancelled' | 'error';
  totalBytes: number;
  transferredBytes: number;
  speedBytesPerSec: number;
  resumable?: boolean;
  files: TransferFileProgress[];
  error?: string;
  savedFolder?: string;
}

export interface HistoryEntry {
  id: string;
  direction: 'send' | 'receive';
  peerAlias: string;
  peerAvatar?: string;
  peerIp: string;
  fileNames: string[];
  totalBytes: number;
  status: 'done' | 'failed' | 'cancelled' | 'declined';
  timestamp: number;
  savedPath?: string;
  savedFolder?: string;
  savedUri?: string;
  category?: string;
  fileType?: string;
  batchLabel?: string; // e.g. "1 of 10"
  textPreview?: string;
}

export interface FavoriteDevice {
  id: string;
  alias: string;
  avatar?: string;
  ip: string;
  port: number;
  protocol: ProtocolMode;
  deviceType: DeviceType;
  deviceModel: string;
  fingerprint: string;
  verified?: boolean;
}

export interface AppSettings {
  alias: string;
  avatar: string;
  deviceModel: string;
  deviceType: DeviceType;
  port: number;
  multicastAddress: string;
  protocol: ProtocolMode;
  downloadFolder: string;
  quickSave: QuickSaveMode;
  smartAutoSort: boolean;
  requirePin: boolean;
  pinCode: string;
  minimizeToTray: boolean;
  autoStart: boolean;
  contextMenuEnabled: boolean;
  clipboardAutoSync: boolean;
  autoCheckUpdates: boolean;
  webShareEnabled: boolean;
  saveTextToHistory: boolean;
  hasSeenWelcome?: boolean;
}

export interface UpdateState {
  checking: boolean;
  downloading: boolean;
  progress: number; // 0..100
  available: boolean;
  showPopup: boolean;
  latestVersion: string;
  releaseNotes: string;
  downloadSizeBytes: number;
  lastCheckedAt: number;
  statusMessage: string;
  error?: string;
}

export interface QrShareState {
  enabled: boolean;
  token: string;
  url: string;
  expiresAt: number; // unix ms
  secondsLeft: number;
  pinRequired: boolean;
  fileCount: number;
}

export interface DirectLinkState {
  hotspotDetected: boolean;
  modeLabel: string;
  localIp: string;
  hint: string;
}

export interface AppSnapshot {
  version: string;
  platform: 'windows' | 'android' | 'preview';
  portableMode: boolean;
  localIp: string;
  allIps: string[];
  fingerprint: string;
  serverRunning: boolean;
  serverError?: string;
  scanning: boolean;
  settings: AppSettings;
  peers: PeerDevice[];
  favorites: FavoriteDevice[];
  staged: StagedItem[];
  history: HistoryEntry[];
  incoming?: IncomingRequest | null;
  activeTransfer?: ActiveTransfer | null;
  qrShare: QrShareState;
  directLink: DirectLinkState;
  updateState: UpdateState;
}
