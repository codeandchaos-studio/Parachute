import { useEffect, useMemo, useState } from 'react';
import type { AppSnapshot } from '../types';
import { bridge } from '../bridge';
import { renderQrPath } from '../lib/qr';
import { IconCopy, IconRefresh, IconShield } from './Icons';

interface Props {
  data: AppSnapshot;
  onNotify: (msg: string) => void;
}

export function QrDropPanel({ data, onNotify }: Props) {
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [codeInput, setCodeInput] = useState('');

  // Live 1-second countdown + automatic 60-second QR rotation
  useEffect(() => {
    const tick = () => {
      const rem = Math.max(0, Math.ceil((data.qrShare.expiresAt - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem === 0 && data.qrShare.enabled) {
        bridge.rotateQr();
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [data.qrShare.expiresAt, data.qrShare.enabled]);

  const qr = useMemo(
    () => (data.qrShare.enabled && data.qrShare.url ? renderQrPath(data.qrShare.url) : null),
    [data.qrShare.enabled, data.qrShare.url],
  );

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = codeInput.trim();
    if (!trimmed) return;
    bridge.connectQrCode(trimmed);
    onNotify('Connecting using QR Drop code...');
    setCodeInput('');
  };

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">QR Drop</h1>
          <p className="section-sub">
            Private rotating code changes every 60 seconds to keep your Wi-Fi transfers protected
          </p>
        </div>
        <div className="row-gap">
          <button className="btn" onClick={() => bridge.rotateQr()}>
            <IconRefresh size={15} /> Rotate Now
          </button>
          <button
            className={`toggle${data.qrShare.enabled ? ' on' : ''}`}
            aria-label="Toggle QR Drop"
            onClick={() => bridge.setQrShare(!data.qrShare.enabled)}
          >
            <span className="toggle-knob" />
          </button>
        </div>
      </div>

      <div className="radar-layout">
        <div className="card-grad" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, textAlign: 'center', padding: 24 }}>
          {data.qrShare.enabled && qr ? (
            <>
              <div className="qr-box">
                <svg width={212} height={212} viewBox={`0 0 ${qr.size} ${qr.size}`}>
                  <rect width={qr.size} height={qr.size} fill="#FFFFFF" />
                  <path d={qr.path} fill="#3B0764" />
                </svg>
              </div>
              <div className="row-gap" style={{ justifyContent: 'center' }}>
                <span className="tag">
                  <IconShield size={12} /> Code: <span className="mono">{data.qrShare.token}</span>
                </span>
                <span className="tag ok">Rotates in {secondsLeft}s</span>
              </div>
              <div className="progress-track" style={{ maxWidth: 260 }}>
                <div className="progress-fill" style={{ width: `${Math.min(100, Math.round((secondsLeft / 60) * 100))}%` }} />
              </div>
              <div className="list-row" style={{ width: '100%', maxWidth: 380 }}>
                <div className="list-row-main mono" style={{ fontSize: 12, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {data.qrShare.url}
                </div>
                <button
                  className="btn btn-sm btn-icon"
                  title="Copy link"
                  onClick={() => {
                    bridge.copyText(data.qrShare.url);
                    onNotify('QR Drop link copied');
                  }}
                >
                  <IconCopy size={14} />
                </button>
              </div>
              <div className="peer-meta" style={{ maxWidth: 360 }}>
                Scan with your Android camera or another Parachute device to grab {data.staged.length} queued item
                {data.staged.length === 1 ? '' : 's'} right away. Expired codes stop working immediately.
              </div>
            </>
          ) : (
            <div style={{ padding: 26 }}>
              <div style={{ fontSize: 17, fontWeight: 700, marginBottom: 6 }}>QR Drop is turned off</div>
              <div className="peer-meta" style={{ marginBottom: 14 }}>
                Turn it on to show a rotating 60-second QR code for quick phone-to-PC and PC-to-phone transfers.
              </div>
              <button className="btn btn-primary" onClick={() => bridge.setQrShare(true)}>
                Enable QR Drop
              </button>
            </div>
          )}
        </div>

        <div className="dock-stack">
          <div className="card">
            <form onSubmit={handleJoin}>
              <label className="label" htmlFor="qr-join">Receive or Connect via QR Link</label>
              <input
                id="qr-join"
                className="input mono"
                placeholder="https://192.168.1.42:53317/q/AB12CD34"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value)}
              />
              <div className="row-gap" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
                <button className="btn btn-primary btn-sm" type="submit" disabled={!codeInput.trim()}>
                  Connect Device
                </button>
              </div>
            </form>
            <div className="list-row-sub" style={{ marginTop: 10 }}>
              Paste a scanned QR link from another Parachute device to open a direct verified transfer.
            </div>
          </div>

          <div className="card">
            <div className="label">Security Guarantee</div>
            <div className="list-stack" style={{ marginTop: 6 }}>
              <div className="list-row">
                <div className="list-row-main">
                  <div className="list-row-title">60-Second Token Lifetime</div>
                  <div className="list-row-sub">Each QR link expires automatically after one minute.</div>
                </div>
              </div>
              <div className="list-row">
                <div className="list-row-main">
                  <div className="list-row-title">Zero External Servers</div>
                  <div className="list-row-sub">QR codes are generated offline right inside this app.</div>
                </div>
              </div>
              <div className="list-row">
                <div className="list-row-main">
                  <div className="list-row-title">Optional PIN Layer</div>
                  <div className="list-row-sub">Pair with Settings PIN code on crowded public Wi-Fi.</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
