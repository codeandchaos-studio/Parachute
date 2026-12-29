import { useState } from 'react';
import { IconQr, IconRadar, IconShield, IconWifi, IconX } from './Icons';

interface Props {
  platform: 'windows' | 'android' | 'preview';
  onFinish: () => void;
}

export function WelcomeModal({ platform, onFinish }: Props) {
  const [step, setStep] = useState(0);
  const isAndroid = platform === 'android';

  const totalSteps = 3;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Welcome to Parachute">
      <div className="modal-card" style={{ maxWidth: 480 }}>
        <div className="row-gap" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div className="row-gap">
            <img src="./brand/symbol.png" alt="Parachute" style={{ width: 42, height: 42, borderRadius: 12 }} />
            <div>
              <div className="identity-label">Quick Guide ({step + 1} of {totalSteps})</div>
              <h2 style={{ margin: '2px 0 0', fontSize: 19 }}>
                {step === 0 && 'Welcome to Parachute'}
                {step === 1 && 'How to Connect Devices'}
                {step === 2 && 'Easy Ways to Send'}
              </h2>
            </div>
          </div>
          <button className="btn btn-icon btn-sm" title="Close" onClick={onFinish}>
            <IconX size={15} />
          </button>
        </div>

        {/* Step progress bar */}
        <div className="row-gap" style={{ gap: 6 }}>
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              style={{
                flex: 1,
                height: 5,
                borderRadius: 4,
                background: i <= step ? 'var(--purple-primary)' : 'rgba(124, 58, 237, 0.16)',
                transition: 'background 0.18s ease',
              }}
            />
          ))}
        </div>

        {step === 0 && (
          <div className="list-stack">
            <div className="card-grad" style={{ padding: 14 }}>
              <div style={{ fontSize: 14.5, fontWeight: 700, marginBottom: 4 }}>
                Files, Free to Fly.
              </div>
              <div className="list-row-sub" style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--text-primary)' }}>
                Move photos, videos, APKs, folders, and copied text straight between your Windows PC and Android phone with zero cables, zero accounts, and zero cloud uploads.
              </div>
            </div>
            <div className="list-row">
              <IconShield size={18} />
              <div className="list-row-main">
                <div className="list-row-title">100% Private & Free Forever</div>
                <div className="list-row-sub">Everything travels directly between your devices. Nothing is sent over the internet.</div>
              </div>
            </div>
            <div className="list-row">
              <IconRadar size={18} />
              <div className="list-row-main">
                <div className="list-row-title">One Exact Intact File</div>
                <div className="list-row-sub">Large videos, archives, and APKs arrive complete and unchanged in one piece.</div>
              </div>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="list-stack">
            <div className="list-row" style={{ background: '#ecfdf5', borderColor: 'rgba(4, 120, 87, 0.25)' }}>
              <IconWifi size={18} />
              <div className="list-row-main">
                <div className="list-row-title" style={{ color: 'var(--success)' }}>Same Wi-Fi (Best & Fastest)</div>
                <div className="list-row-sub">Connect your laptop and phone to the same Wi-Fi router. Both show up automatically in Nearby Radar.</div>
              </div>
            </div>
            <div className="list-row" style={{ background: '#f5f0ff', borderColor: 'var(--border-strong)' }}>
              <IconWifi size={18} />
              <div className="list-row-main">
                <div className="list-row-title" style={{ color: 'var(--purple-royal)' }}>No Wi-Fi? Use Mobile Hotspot</div>
                <div className="list-row-sub">
                  {isAndroid
                    ? 'Turn on Mobile Hotspot on this phone and connect your laptop to it. Mobile data can stay OFF.'
                    : 'Turn on Mobile Hotspot on your phone (or PC) and connect the other device. No internet needed.'}
                </div>
              </div>
            </div>
            <div className="list-row" style={{ background: '#fff1f2', borderColor: 'rgba(190, 18, 60, 0.25)' }}>
              <IconX size={18} />
              <div className="list-row-main">
                <div className="list-row-title" style={{ color: 'var(--danger)' }}>Different Networks Do Not Connect</div>
                <div className="list-row-sub">A phone on 4G/5G and a PC on separate Wi-Fi cannot connect because Parachute never uses cloud servers.</div>
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="list-stack">
            <div className="list-row">
              <IconRadar size={18} />
              <div className="list-row-main">
                <div className="list-row-title">1. Nearby Radar</div>
                <div className="list-row-sub">Pick files or text, then tap the other device to send at full Wi-Fi speed.</div>
              </div>
            </div>
            <div className="list-row">
              <IconQr size={18} />
              <div className="list-row-main">
                <div className="list-row-title">2. Rotating 60-Second QR Drop</div>
                <div className="list-row-sub">
                  {isAndroid
                    ? 'If a device does not show up on Wi-Fi, scan the QR code shown on your PC.'
                    : 'If a device does not show up on Wi-Fi, show your QR Drop code or scan with your webcam.'}
                </div>
              </div>
            </div>
            <div className="list-row">
              <IconShield size={18} />
              <div className="list-row-main">
                <div className="list-row-title">3. {isAndroid ? 'Share Sheet & Quick Settings' : 'Explorer Menu & PIN Security'}</div>
                <div className="list-row-sub">
                  {isAndroid
                    ? 'Share from any app into Parachute, or add the Parachute tile to Quick Settings. On public Wi-Fi, turn on Require PIN in Settings.'
                    : 'Right-click any file in Windows Explorer and pick Send with Parachute. On public Wi-Fi, turn on Require PIN in Settings.'}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="row-gap" style={{ justifyContent: 'space-between', marginTop: 2 }}>
          <button
            className="btn btn-sm"
            onClick={() => (step === 0 ? onFinish() : setStep(step - 1))}
          >
            {step === 0 ? 'Skip' : 'Back'}
          </button>
          <div className="row-gap">
            {step < totalSteps - 1 ? (
              <button className="btn btn-primary" onClick={() => setStep(step + 1)}>
                Next
              </button>
            ) : (
              <button className="btn btn-primary" onClick={onFinish}>
                Got it, Start Sharing
              </button>
            )}
          </div>
        </div>

        <div className="peer-meta" style={{ textAlign: 'center' }}>
          This guide shows only once. You can reopen it anytime in Settings.
        </div>
      </div>
    </div>
  );
}
