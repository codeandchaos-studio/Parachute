import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import type { AppSnapshot } from '../types';
import { bridge } from '../bridge';
import { renderParachuteQrToCanvas } from '../lib/qr';
import { IconCamera, IconCopy, IconRefresh, IconShield, IconX } from './Icons';

interface Props {
  data: AppSnapshot;
  onNotify: (msg: string) => void;
}

export function QrDropPanel({ data, onNotify }: Props) {
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [codeInput, setCodeInput] = useState('');
  const [scanningCam, setScanningCam] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [qrReady, setQrReady] = useState(false);
  const [logoReady, setLogoReady] = useState(false);

  const rotatingRef = useRef(false);
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const logoImgRef = useRef<HTMLImageElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  // Preload Parachute symbol once for the halftone-dot QR background
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      logoImgRef.current = img;
      setLogoReady(true);
    };
    img.onerror = () => {
      logoImgRef.current = null;
      setLogoReady(true);
    };
    img.src = './brand/symbol.png';
  }, []);

  // Draw QR whenever URL or logo load state changes
  useEffect(() => {
    if (!data.qrShare.enabled || !data.qrShare.url || scanningCam) return;
    const canvas = qrCanvasRef.current;
    if (!canvas) return;
    const ok = renderParachuteQrToCanvas(canvas, data.qrShare.url, logoImgRef.current);
    setQrReady(ok);
  }, [data.qrShare.enabled, data.qrShare.url, logoReady, scanningCam]);

  // Sync countdown accurately from server expiry with a single-fire rotation guard
  useEffect(() => {
    rotatingRef.current = false;
    const tick = () => {
      const rem = Math.max(0, Math.ceil((data.qrShare.expiresAt - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem === 0 && data.qrShare.enabled && !rotatingRef.current) {
        rotatingRef.current = true;
        bridge.rotateQr();
      }
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [data.qrShare.expiresAt, data.qrShare.enabled, data.qrShare.token]);

  const stopCamera = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setScanningCam(false);
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  const startCameraScan = async () => {
    setCamError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError('Camera access is not available on this device.');
      return;
    }
    try {
      const preferFacing = data.platform === 'android' ? 'environment' : 'user';
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: preferFacing }, width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      streamRef.current = stream;
      setScanningCam(true);

      window.setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.setAttribute('playsinline', 'true');
        void video.play();

        const scanFrame = () => {
          const v = videoRef.current;
          const c = canvasRef.current;
          if (!v || !c || !streamRef.current) return;
          if (v.readyState === v.HAVE_ENOUGH_DATA) {
            c.width = v.videoWidth;
            c.height = v.videoHeight;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imgData = ctx.getImageData(0, 0, c.width, c.height);
              const found = jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'dontInvert' });
              if (found?.data) {
                const decoded = found.data.trim();
                stopCamera();
                bridge.connectQrCode(decoded);
                onNotify('QR detected! Connecting to device...');
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };
        rafRef.current = requestAnimationFrame(scanFrame);
      }, 60);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Camera permission was denied.';
      setCamError(`Could not open camera: ${msg}`);
      stopCamera();
    }
  };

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
            {data.platform === 'android'
              ? 'Scan your PC screen or let nearby devices scan this code'
              : 'Show your rotating 60-second code, or scan with your front camera'}
          </p>
        </div>
        <div className="row-gap">
          <button
            className="btn btn-primary"
            onClick={() => (scanningCam ? stopCamera() : void startCameraScan())}
          >
            {scanningCam ? <IconX size={15} /> : <IconCamera size={15} />}
            {scanningCam ? 'Close Scanner' : data.platform === 'android' ? 'Scan QR' : 'Scan QR (Front Cam)'}
          </button>
          <button className="btn" onClick={() => bridge.rotateQr()}>
            <IconRefresh size={15} /> Rotate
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

      {camError && (
        <div className="tag err" style={{ marginBottom: 12, padding: '8px 12px' }}>{camError}</div>
      )}

      <div className="radar-layout">
        <div
          className="card-grad"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 14,
            textAlign: 'center',
            padding: 20,
          }}
        >
          {scanningCam ? (
            <div style={{ width: '100%', maxWidth: 420 }}>
              <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 8 }}>
                {data.platform === 'android'
                  ? 'Point your camera at the PC QR code'
                  : 'Show your phone QR code to the front camera'}
              </div>
              <div style={{ position: 'relative', borderRadius: 16, overflow: 'hidden', border: '2px solid var(--purple-primary)', background: '#120922' }}>
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  style={{
                    width: '100%',
                    display: 'block',
                    maxHeight: 300,
                    objectFit: 'cover',
                    transform: data.platform === 'windows' ? 'scaleX(-1)' : undefined,
                  }}
                />
                <canvas ref={canvasRef} style={{ display: 'none' }} />
              </div>
              <div className="row-gap" style={{ justifyContent: 'center', marginTop: 12 }}>
                <button className="btn btn-danger btn-sm" onClick={stopCamera}>
                  <IconX size={14} /> Stop Camera
                </button>
              </div>
            </div>
          ) : data.qrShare.enabled && data.qrShare.url ? (
            <>
              <div className="qr-box">
                <canvas
                  ref={qrCanvasRef}
                  width={760}
                  height={760}
                  className="qr-canvas"
                  aria-label="Parachute QR Drop code"
                />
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
                <div className="list-row-main mono" style={{ fontSize: 12, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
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
              {!qrReady && (
                <div className="tag warn">Link is too long for a compact QR code</div>
              )}
              <div className="peer-meta" style={{ maxWidth: 340 }}>
                Scan with the other device's Parachute QR scanner or phone camera to grab {data.staged.length} queued item
                {data.staged.length === 1 ? '' : 's'} immediately. Expired codes stop working after 60 seconds.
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
              <label className="label" htmlFor="qr-join">Or Paste QR Link Manually</label>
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
              {data.platform === 'android'
                ? 'Paste the link shown on your PC if you prefer not to use the camera.'
                : 'If your PC has no webcam, paste the link shown on the other device.'}
            </div>
          </div>

          <div className="card">
            <div className="label">Security Guarantee</div>
            <div className="list-stack" style={{ marginTop: 6 }}>
              <div className="list-row">
                <div className="list-row-main">
                  <div className="list-row-title">60-Second Token Lifetime</div>
                  <div className="list-row-sub">Each code expires automatically after one minute.</div>
                </div>
              </div>
              <div className="list-row">
                <div className="list-row-main">
                  <div className="list-row-title">Offline Camera Decoding</div>
                  <div className="list-row-sub">QR scanning runs locally on your device with zero internet.</div>
                </div>
              </div>
              <div className="list-row">
                <div className="list-row-main">
                  <div className="list-row-title">Optional PIN Layer</div>
                  <div className="list-row-sub">Pair with Settings PIN code on crowded shared Wi-Fi.</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
