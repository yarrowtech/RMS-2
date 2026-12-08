import React, { useEffect, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { FaExchangeAlt, FaTimes, FaSpinner } from "react-icons/fa";
import { BrowserMultiFormatReader } from "@zxing/browser";
import { NotFoundException } from "@zxing/library";

// Shared camera barcode scanner, usable anywhere a barcode needs typing —
// Discount Manager, Promotions, Cashier POS, etc. Scans with the device's
// own camera (phone/tablet/laptop), no dedicated hardware scanner needed.
const CAMERA_FACING_STORAGE_KEY = "rms.scanCameraFacing";

// cooldown before the same barcode can be re-counted while it's still
// sitting in frame -- only matters in continuous mode, where the modal
// stays open and would otherwise append it on every decode tick (several
// times a second) instead of once per physical scan.
const SAME_CODE_COOLDOWN_MS = 1500;

export default function BarcodeScanModal({ onDetected, onClose, title = "Scan barcode with camera", continuous = false }) {
  const videoRef = useRef(null);
  const controlsRef = useRef(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [facing, setFacing] = useState(() => {
    try { return localStorage.getItem(CAMERA_FACING_STORAGE_KEY) || "environment"; } catch { return "environment"; }
  });
  const lastRef = useRef({ code: "", time: 0 });
  const [lastScanned, setLastScanned] = useState("");
  const [scanCount, setScanCount] = useState(0);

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
              const code = result.getText();
              if (continuous) {
                const now = Date.now();
                if (code === lastRef.current.code && now - lastRef.current.time < SAME_CODE_COOLDOWN_MS) return;
                lastRef.current = { code, time: now };
                setLastScanned(code);
                setScanCount((n) => n + 1);
              }
              onDetected(code);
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
              {continuous
                ? "Scan as many barcodes as you need — each one is added to the list. Tap Done when finished."
                : "Point the camera at a barcode — it fills in automatically."}
              {" "}Using the {facing === "environment" ? "rear" : "front"} camera — tap <FaExchangeAlt className="inline" size={10} /> to switch.
            </p>
          )}
          {continuous && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-xs font-bold text-emerald-300">
                {scanCount > 0 ? `${scanCount} scanned — last: ${lastScanned}` : "No barcodes scanned yet"}
              </p>
              <button onClick={onClose} className="shrink-0 rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-black text-white hover:bg-emerald-600">
                Done
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
