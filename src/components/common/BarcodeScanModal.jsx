import React, { useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { FaExchangeAlt, FaTimes, FaSpinner } from "react-icons/fa";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { NotFoundException } from "@zxing/library";

// Shared camera barcode scanner, usable anywhere a barcode needs typing —
// Discount Manager, Promotions, Cashier POS, etc. Scans with the device's
// own camera (phone/tablet/laptop), no dedicated hardware scanner needed.
const CAMERA_FACING_STORAGE_KEY = "rms.scanCameraFacing";

export default function BarcodeScanModal({ onDetected, onClose, title = "Scan barcode with camera" }) {
  const videoRef = useRef(null);
  const controlsRef = useRef(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [facing, setFacing] = useState(() => {
    try { return localStorage.getItem(CAMERA_FACING_STORAGE_KEY) || "environment"; } catch { return "environment"; }
  });

  useEffect(() => {
    let cancelled = false;
    const reader = new BrowserMultiFormatReader();

    (async () => {
      try {
        const controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: facing } } },
          videoRef.current,
          (result, err) => {
            if (cancelled) return;
            if (result) {
              onDetected(result.getText());
            } else if (err && !(err instanceof NotFoundException)) {
              // NotFoundException just means "no barcode in this frame yet".
            }
          },
        );
        if (cancelled) { controls.stop(); return; }
        controlsRef.current = controls;
        setReady(true);
      } catch (e) {
        if (!cancelled) setError(e?.message?.includes("Permission") || e?.name === "NotAllowedError"
          ? "Camera access was denied. Allow camera permission for this site and try again."
          : e?.name === "OverconstrainedError"
          ? "That camera isn't available on this device. Try flipping to the other camera."
          : "Could not start the camera. Try a different device or type the barcode instead.");
      }
    })();

    return () => {
      cancelled = true;
      try { controlsRef.current?.stop(); } catch {}
    };
  }, [onDetected, facing]);

  const flipCamera = () => {
    const next = facing === "environment" ? "user" : "environment";
    setFacing(next);
    setReady(false);
    setError("");
    try { localStorage.setItem(CAMERA_FACING_STORAGE_KEY, next); } catch {}
  };

  return ReactDOM.createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="w-full max-w-md overflow-hidden rounded-3xl bg-slate-900 shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4">
          <p className="text-sm font-black text-white">{title}</p>
          <div className="flex items-center gap-2">
            <button onClick={flipCamera} title="Switch camera"
              className="grid h-8 w-8 place-items-center rounded-xl bg-white/10 text-white hover:bg-white/20">
              <FaExchangeAlt size={13} />
            </button>
            <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-xl bg-white/10 text-white hover:bg-white/20">
              <FaTimes size={14} />
            </button>
          </div>
        </div>
        <div className="relative aspect-square w-full bg-black">
          <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
          {!ready && !error && (
            <div className="absolute inset-0 flex items-center justify-center text-white/70">
              <FaSpinner className="animate-spin text-2xl" />
            </div>
          )}
          {ready && (
            <div className="pointer-events-none absolute inset-8 rounded-2xl border-2 border-violet-400/80" />
          )}
        </div>
        <div className="px-5 py-4">
          {error ? (
            <p className="text-xs font-bold text-rose-300">{error}</p>
          ) : (
            <p className="text-xs font-bold text-slate-300">
              Point the camera at a barcode — it fills in automatically.
              {" "}Using the {facing === "environment" ? "rear" : "front"} camera — tap <FaExchangeAlt className="inline" size={10} /> to switch.
            </p>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
