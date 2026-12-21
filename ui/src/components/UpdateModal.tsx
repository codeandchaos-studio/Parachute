import type { UpdateState } from '../types';
import { bridge } from '../bridge';
import { formatBytes } from '../lib/format';
import { IconRefresh, IconUpload, IconX } from './Icons';

export function UpdateModal({ update, currentVersion }: { update: UpdateState; currentVersion: string }) {
  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <div className="row-gap" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div className="row-gap">
            <img src="./brand/symbol.png" alt="Parachute" style={{ width: 42, height: 42, borderRadius: 12 }} />
            <div>
              <div className="identity-label">Update Available</div>
              <h2 style={{ margin: '2px 0 0', fontSize: 19 }}>
                Parachute v{update.latestVersion} is ready
              </h2>
              <div className="peer-meta">
                Current: v{currentVersion}
                {update.downloadSizeBytes > 0 ? ` | Download: ${formatBytes(update.downloadSizeBytes)}` : ''}
              </div>
            </div>
          </div>
          {!update.downloading && (
            <button className="btn btn-icon btn-sm" title="Close" onClick={() => bridge.dismissUpdate()}>
              <IconX size={15} />
            </button>
          )}
        </div>

        <div className="card-grad" style={{ padding: 12, maxHeight: 190, overflowY: 'auto' }}>
          <div className="label" style={{ marginBottom: 4 }}>What is new</div>
          <div style={{ fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap', color: 'var(--text-primary)' }}>
            {update.releaseNotes || 'A newer version of Parachute is available with improvements and fixes.'}
          </div>
        </div>

        <div className="peer-meta">
          All your settings, avatar, favorites, history, and downloaded files stay safely untouched.
        </div>

        {update.downloading && (
          <div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${Math.min(100, Math.max(0, update.progress))}%` }} />
            </div>
            <div className="row-gap" style={{ justifyContent: 'space-between', marginTop: 6 }}>
              <span className="peer-meta">{update.statusMessage || 'Downloading update...'}</span>
              <span className="peer-meta mono">{update.progress}%</span>
            </div>
          </div>
        )}

        {update.error && (
          <div className="tag err" style={{ padding: '8px 10px' }}>{update.error}</div>
        )}

        <div className="row-gap" style={{ justifyContent: 'flex-end' }}>
          {!update.downloading && (
            <button className="btn" onClick={() => bridge.dismissUpdate()}>
              Do It Later
            </button>
          )}
          <button
            className="btn btn-primary"
            disabled={update.downloading}
            onClick={() => bridge.installUpdate()}
          >
            {update.downloading ? (
              <>
                <IconRefresh size={14} /> Updating...
              </>
            ) : (
              <>
                <IconUpload size={14} /> Update Now
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
