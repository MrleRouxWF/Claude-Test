import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CAMERA, cameraTrouble, frameToJpeg, grabFrame } from '../lib/camera';
import { Banner, useEscape } from './common';

type State = { kind: 'starting' } | { kind: 'live' } | { kind: 'taking' } | { kind: 'error'; message: string };

/**
 * The camera inside the app, full screen (see lib/camera.ts). `onTaken` gets
 * the photo as a JPEG; `onCameraApp` hands over to the phone's camera app. The
 * camera is off whenever the app is out of sight, and as soon as a photo is taken.
 */
export function CameraView({
  hint,
  onTaken,
  onCameraApp,
  onClose,
}: {
  hint?: string;
  onTaken: (photo: Blob) => void;
  onCameraApp: () => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  // bumped by every stop, so a start still waiting for the camera gives it straight back
  const turn = useRef(0);
  const [state, setState] = useState<State>({ kind: 'starting' });
  useEscape(onClose);

  function stop() {
    turn.current++;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }

  async function start() {
    stop();
    const mine = turn.current;
    setState({ kind: 'starting' });
    try {
      const s = await navigator.mediaDevices.getUserMedia(CAMERA);
      if (mine !== turn.current || document.hidden || !video.current) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = s;
      video.current.srcObject = s;
      await video.current.play().catch(() => undefined);
      if (mine === turn.current) setState({ kind: 'live' });
    } catch (e) {
      if (mine === turn.current) setState({ kind: 'error', message: cameraTrouble(e) });
    }
  }

  useEffect(() => {
    const onVisibility = () => (document.hidden ? stop() : void start());
    void start();
    document.addEventListener('visibilitychange', onVisibility);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      document.body.style.overflow = overflow;
      stop();
    };
    // once: start and stop only touch refs and state setters
  }, []);

  async function take() {
    const v = video.current;
    if (state.kind !== 'live' || !v?.videoWidth) return;
    setState({ kind: 'taking' });
    try {
      const frame = grabFrame(v);
      stop();
      onTaken(await frameToJpeg(frame));
    } catch {
      stop();
      setState({ kind: 'error', message: 'That photo didn’t work. Try again.' });
    }
  }

  return createPortal(
    <div className="camera" role="dialog" aria-modal="true" aria-label="Camera">
      <video ref={video} className="camera-view" playsInline muted autoPlay aria-hidden="true" />
      <div className="camera-top">
        {state.kind === 'error' ? (
          <Banner kind="warn">
            <div>{state.message}</div>
            <button className="btn small" style={{ marginTop: 8 }} onClick={() => void start()}>
              Try again
            </button>
          </Banner>
        ) : state.kind === 'starting' ? (
          <div className="camera-hint">Starting the camera…</div>
        ) : hint ? (
          <div className="camera-hint">{hint}</div>
        ) : null}
      </div>
      <div className="camera-bar">
        <button className="btn ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="shutter" aria-label="Take the photo" title="Take the photo" disabled={state.kind !== 'live'} onClick={() => void take()} />
        <button
          className="btn ghost"
          onClick={() => {
            stop();
            onCameraApp();
          }}
        >
          Camera app
        </button>
      </div>
    </div>,
    document.body,
  );
}
