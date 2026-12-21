import { useEffect, useRef, useState } from "react";
import { Button } from "./ui";
import { ApiError } from "../lib/api";
import type { Shift } from "../lib/types";
import { usePos } from "../store/pos";

export function OpenShiftCard({
  onOpened,
  compact = false,
}: {
  onOpened?: (shift: Shift) => void;
  compact?: boolean;
}) {
  const { openCurrentShift, reloadShift } = usePos();
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const busyRef = useRef(false);

  async function handleOpen() {
    if (!consent || busy || busyRef.current) {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const shift = await openCurrentShift();
      setConsent(false);
      onOpened?.(shift);
    } catch (caught) {
      if (caught instanceof ApiError) {
        setError(caught.message);
        // Baca ulang status agar shift yang ternyata sudah terbuka langsung tampil; tidak membuka ulang otomatis.
        if (caught.status === 409 || caught.status === 0) {
          void reloadShift();
        }
      } else {
        setError("Shift gagal dibuka. Coba lagi.");
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={`shift-open ${compact ? "shift-open--compact" : ""}`.trim()}>
      <h3 className="shift-open__title">{compact ? "Shift belum dibuka" : "Buka shift"}</h3>
      <p className="shift-open__copy">
        Checkout untuk semua peran memerlukan shift terbuka milik akun yang sedang login.
        Tidak ada pembukaan otomatis saat login atau membayar.
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => {
            setConsent(event.target.checked);
            setError("");
          }}
          disabled={busy}
        />
        <span>Saya ingin membuka shift baru sekarang dan siap mencatat transaksi di shift ini.</span>
      </label>
      {error ? (
        <p className="field__error" role="alert">
          {error}
        </p>
      ) : null}
      <Button onClick={() => void handleOpen()} disabled={!consent || busy} block={compact}>
        {busy ? "Membuka shift..." : "Buka shift"}
      </Button>
    </section>
  );
}
