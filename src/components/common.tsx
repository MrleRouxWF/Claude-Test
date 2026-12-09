import { useEffect, useRef, useState, type ReactNode } from 'react';
import { initials } from '../lib/format';
import { cachedUrl, signedUrl } from '../lib/photoUrls';
import { setState, useApp } from '../lib/store';
import type { Profile } from '../lib/types';
import { Icon, type IconName } from './Icon';

export function Avatar({ profile, size }: { profile: Profile | undefined; size?: 'sm' | 'lg' }) {
  const name = profile?.display_name ?? '?';
  return (
    <span className={`avatar slot-${profile?.colour_slot ?? 1}${size ? ` ${size}` : ''}`} aria-hidden="true" title={name}>
      {initials(name)}
    </span>
  );
}

/** A person's colour key + name; the name stays in the text colour. */
export function Person({ profile, small }: { profile: Profile | undefined; small?: boolean }) {
  return (
    <span className="row" style={{ gap: 6, minWidth: 0 }}>
      <Avatar profile={profile} size={small ? 'sm' : undefined} />
      <span className="ellipsis">{profile?.display_name ?? 'Someone'}</span>
    </span>
  );
}

export function useSignedUrl(path: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() => (path && path !== 'pending' ? cachedUrl(path) : null));
  useEffect(() => {
    if (!path || path === 'pending') {
      setUrl(null);
      return;
    }
    let live = true;
    const hit = cachedUrl(path);
    if (hit) setUrl(hit);
    else void signedUrl(path).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [path]);
  return url;
}

/** Square photo thumbnail; falls back to a glass icon. */
export function Thumb({
  path,
  local,
  size = 56,
  alt = '',
}: {
  path?: string | null;
  local?: string;
  size?: number;
  alt?: string;
}) {
  const remote = useSignedUrl(local ? null : path);
  const src = local ?? remote;
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  return (
    <span className="thumb" style={{ width: size, height: size }}>
      {src && !broken ? (
        <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setBroken(true)} />
      ) : (
        <Icon name={path === null || path === undefined ? 'glass' : 'image'} />
      )}
    </span>
  );
}

export function Lightbox({ path, local, onClose }: { path?: string | null; local?: string; onClose: () => void }) {
  const remote = useSignedUrl(local ? null : path);
  const src = local ?? remote;
  useEscape(onClose);
  return (
    <div className="lightbox" role="dialog" aria-label="Photo" onClick={onClose}>
      {src ? <img src={src} alt="" /> : <span className="muted">Loading…</span>}
      <button
        className="icon-btn"
        style={{ position: 'absolute', top: 'calc(var(--safe-t) + 10px)', right: 10, color: '#fff' }}
        aria-label="Close"
      >
        <Icon name="x" />
      </button>
    </div>
  );
}

export function useEscape(onClose: () => void) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && ref.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function Sheet({ title, onClose, children }: { title?: string; onClose: () => void; children: ReactNode }) {
  useEscape(onClose);
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="grabber" />
        {title && (
          <div className="spread" style={{ marginBottom: 12 }}>
            <h2>{title}</h2>
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <Icon name="x" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function Confirm({
  title,
  text,
  confirm,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  text: ReactNode;
  confirm: string;
  danger?: boolean;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={title} onClose={busy ? () => {} : onClose}>
      <div className="stack">
        <div className="muted">{text}</div>
        <button
          className={`btn block ${danger ? 'danger' : 'primary'}`}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Working…' : confirm}
        </button>
        <button className="btn block ghost" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
    </Sheet>
  );
}

export function Banner({ kind, icon, children }: { kind: 'good' | 'bad' | 'warn' | 'info'; icon?: IconName; children: ReactNode }) {
  const name: IconName = icon ?? (kind === 'good' ? 'checkCircle' : kind === 'info' ? 'info' : 'alert');
  return (
    <div className={`banner ${kind}`} role={kind === 'bad' ? 'alert' : 'status'}>
      <Icon name={name} />
      <div className="grow">{children}</div>
    </div>
  );
}

export function Empty({ icon = 'glass', title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} />
      <p style={{ fontWeight: 600, color: 'var(--ink)', margin: '8px 0 4px' }}>{title}</p>
      {children && <div className="small">{children}</div>}
    </div>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  if (!toasts.length) return null;
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast ${t.kind}`}
          onClick={() => setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) }))}
        >
          <Icon name={t.kind === 'good' ? 'checkCircle' : t.kind === 'bad' ? 'alert' : 'info'} />
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}

export function Topbar({ title, back, children }: { title: ReactNode; back?: () => void; children?: ReactNode }) {
  return (
    <header className="topbar">
      {back && (
        <button className="icon-btn" onClick={back} aria-label="Back" style={{ marginLeft: -10 }}>
          <Icon name="back" />
        </button>
      )}
      <h1 className="ellipsis">{title}</h1>
      {children}
    </header>
  );
}

export function SyncDot() {
  const sync = useApp((s) => s.sync);
  const pending = useApp((s) => s.outbox.length);
  const cls = sync.busy ? 'busy' : sync.offline ? 'off' : '';
  const label = sync.busy
    ? 'Syncing'
    : sync.offline
      ? pending
        ? `Offline: ${pending} waiting to upload`
        : 'Offline'
      : pending
        ? `${pending} waiting to upload`
        : 'Up to date';
  return (
    <span className="row small muted" title={label} aria-label={label}>
      <span className={`sync-dot ${cls}`} />
      {sync.offline && <span>Offline</span>}
    </span>
  );
}
