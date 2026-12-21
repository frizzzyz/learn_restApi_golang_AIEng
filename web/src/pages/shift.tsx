import { useEffect, useRef, useState } from "react";
import { Shell } from "../components/layout";
import { OpenShiftCard } from "../components/shift-open";
import { Button, Card, CardHeader, EmptyState, Field } from "../components/ui";
import { ApiError, closeShift, previewShift } from "../lib/api";
import { formatDateTime, formatRupiahExact } from "../lib/format";
import type { Shift } from "../lib/types";
import { decimalSign, parseCountedCash } from "../lib/validation";
import { usePos } from "../store/pos";

function differenceLabel(difference: string): string {
  const sign = decimalSign(difference);
  if (sign < 0) return "Selisih kurang";
  if (sign > 0) return "Selisih lebih";
  return "Sesuai";
}

function ShiftSummary({ shift }: { shift: Shift }) {
  return (
    <dl className="shift-summary">
      <div>
        <dt>Jumlah transaksi</dt>
        <dd>{shift.transaction_count}</dd>
      </div>
      <div>
        <dt>Total penjualan tunai tercatat</dt>
        <dd>{formatRupiahExact(shift.cash_total)}</dd>
      </div>
      <div>
        <dt>Uang fisik dihitung</dt>
        <dd>{formatRupiahExact(shift.counted_cash)}</dd>
      </div>
      <div className="shift-summary__diff">
        <dt>{differenceLabel(shift.difference)}</dt>
        <dd data-sign={decimalSign(shift.difference)}>
          {formatRupiahExact(shift.difference)}
        </dd>
      </div>
    </dl>
  );
}

export function ShiftPage() {
  const {
    currentShift,
    shiftLoading,
    shiftLoaded,
    shiftError,
    reloadShift,
    clearCurrentShift,
  } = usePos();

  const [countedInput, setCountedInput] = useState("");
  const [inputError, setInputError] = useState("");
  const [preview, setPreview] = useState<Shift | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeError, setCloseError] = useState("");
  const [closedReport, setClosedReport] = useState<Shift | null>(null);
  const [closedNotice, setClosedNotice] = useState("");
  const [outcomeUnknown, setOutcomeUnknown] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusCheckError, setStatusCheckError] = useState("");
  const shiftIdRef = useRef<number | null>(null);
  const previewRequestId = useRef(0);
  const previewBusyRef = useRef(false);
  const closingRef = useRef(false);
  const checkingRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    void reloadShift();
    return () => {
      aliveRef.current = false;
      previewRequestId.current += 1;
    };
  }, [reloadShift]);

  // Ganti shift (misalnya setelah buka shift baru) membatalkan seluruh state lokal.
  useEffect(() => {
    const nextId = currentShift?.id ?? null;
    if (shiftIdRef.current !== nextId) {
      shiftIdRef.current = nextId;
      previewRequestId.current += 1;
      setPreview(null);
      setPreviewing(false);
      setPreviewError("");
      setCountedInput("");
      setInputError("");
      setConfirmClose(false);
      setCloseError("");
      setOutcomeUnknown(false);
      setStatusCheckError("");
    }
  }, [currentShift?.id]);

  function resetForNewShift() {
    previewRequestId.current += 1;
    setClosedReport(null);
    setClosedNotice("");
    setPreview(null);
    setPreviewing(false);
    setPreviewError("");
    setCountedInput("");
    setInputError("");
    setConfirmClose(false);
    setCloseError("");
    setOutcomeUnknown(false);
    setStatusCheckError("");
  }

  function handleInputChange(value: string) {
    setCountedInput(value);
    setInputError("");
    // Koreksi nominal selalu membatalkan pratinjau dan konfirmasi sebelumnya.
    previewRequestId.current += 1;
    setPreview(null);
    setPreviewing(false);
    setPreviewError("");
    setConfirmClose(false);
    setCloseError("");
  }

  async function handlePreview() {
    if (!currentShift || previewing || previewBusyRef.current || closing || outcomeUnknown) {
      return;
    }
    const parsed = parseCountedCash(countedInput);
    if (!parsed.ok) {
      previewRequestId.current += 1;
      setInputError(parsed.error);
      setPreview(null);
      setPreviewing(false);
      setConfirmClose(false);
      return;
    }
    setInputError("");
    setPreview(null);
    setConfirmClose(false);
    setPreviewError("");
    setCloseError("");
    const requestId = ++previewRequestId.current;
    const shiftId = currentShift.id;
    previewBusyRef.current = true;
    setPreviewing(true);
    try {
      const result = await previewShift(shiftId, parsed.value);
      if (!aliveRef.current || requestId !== previewRequestId.current) {
        return;
      }
      setPreview(result);
    } catch (error) {
      if (!aliveRef.current || requestId !== previewRequestId.current) {
        return;
      }
      setPreviewError(
        error instanceof ApiError
          ? error.message
          : "Pratinjau shift gagal dihitung. Coba lagi.",
      );
      if (error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        const loaded = await reloadShift();
        if (loaded.ok && loaded.shift === null) {
          setClosedNotice(
            "Shift ini sudah tidak aktif di server. Muat ulang halaman atau buka shift baru setelah memastikan laporan.",
          );
        }
      }
    } finally {
      previewBusyRef.current = false;
      if (aliveRef.current && requestId === previewRequestId.current) {
        setPreviewing(false);
      }
    }
  }

  async function checkCloseOutcome() {
    if (checkingStatus || checkingRef.current) {
      return;
    }
    checkingRef.current = true;
    setCheckingStatus(true);
    setStatusCheckError("");
    try {
      const loaded = await reloadShift();
      if (!aliveRef.current) {
        return;
      }
      if (!loaded.ok) {
        setStatusCheckError(
          `Status shift belum dapat dipastikan: ${loaded.error} Jangan kirim ulang tutup shift.`,
        );
        return;
      }
      setOutcomeUnknown(false);
      if (loaded.shift) {
        setClosedNotice("");
        setCloseError(
          "Shift masih terbuka di server, jadi belum tertutup. Pratinjau lama dibatalkan; hitung pratinjau baru untuk meninjau angka terbaru sebelum menutup.",
        );
      } else {
        setClosedNotice(
          "Shift sudah tidak aktif di server. Laporan mungkin sudah tersimpan dan tidak dapat diubah lagi dari layar ini. Jangan mengirim ulang tutup shift; periksa laporan sebelum membuka shift baru.",
        );
      }
    } finally {
      checkingRef.current = false;
      if (aliveRef.current) {
        setCheckingStatus(false);
      }
    }
  }

  async function handleClose() {
    if (!currentShift || !preview || !confirmClose || closing || closingRef.current || outcomeUnknown) {
      return;
    }
    const parsed = parseCountedCash(countedInput);
    if (!parsed.ok) {
      handleInputChange(countedInput);
      setInputError(parsed.error);
      return;
    }
    const previewCash = parseCountedCash(preview.counted_cash);
    if (
      preview.id !== currentShift.id ||
      !previewCash.ok ||
      previewCash.value !== parsed.value
    ) {
      previewRequestId.current += 1;
      setPreview(null);
      setConfirmClose(false);
      setCloseError(
        "Nominal berubah sejak pratinjau. Hitung pratinjau terbaru dan tinjau ulang sebelum menutup shift.",
      );
      return;
    }

    closingRef.current = true;
    setClosing(true);
    setCloseError("");
    previewRequestId.current += 1;
    try {
      const report = await closeShift(currentShift.id, {
        revision: preview.revision,
        countedCash: preview.counted_cash,
      });
      if (!aliveRef.current) {
        return;
      }
      setClosedReport(report);
      setPreview(null);
      setConfirmClose(false);
      setCountedInput("");
      setOutcomeUnknown(false);
      setClosedNotice("");
      clearCurrentShift();
    } catch (error) {
      if (!aliveRef.current) {
        return;
      }
      // Semua kegagalan membatalkan pratinjau dan centang; pengguna wajib meninjau ulang.
      setPreview(null);
      setConfirmClose(false);
      if (error instanceof ApiError) {
        if (error.status === 0) {
          setOutcomeUnknown(true);
          setCloseError(
            "Respons server tidak diterima. Status shift belum pasti; jangan mengulang tutup shift secara otomatis. Periksa status shift terlebih dahulu.",
          );
          return;
        }
        if (error.status === 409) {
          const alreadyClosed = /sudah ditutup/i.test(error.message);
          setCloseError(
            alreadyClosed
              ? `${error.message}. Laporan tidak dapat diubah atau ditutup ulang dengan nominal berbeda.`
              : `${error.message}. Angka terbaru perlu ditinjau: hitung pratinjau ulang lalu konfirmasi lagi.`,
          );
          const loaded = await reloadShift();
          if (aliveRef.current && loaded.ok && loaded.shift === null) {
            setClosedNotice(
              alreadyClosed
                ? "Shift sudah ditutup dengan konfirmasi berbeda. Laporan tidak dapat diubah; buka shift baru hanya bila perlu."
                : "Shift sudah ditutup di server. Laporan tidak dapat diubah; buka shift baru hanya bila perlu.",
            );
            setCloseError("");
          }
          return;
        }
        setCloseError(`${error.message}. Hitung pratinjau ulang sebelum mencoba menutup shift.`);
        if (error.status === 404) {
          const loaded = await reloadShift();
          if (aliveRef.current && loaded.ok && loaded.shift === null) {
            setClosedNotice(
              "Shift sudah tidak aktif di server. Laporan tidak dapat diubah dari layar ini.",
            );
          }
        }
      } else {
        setCloseError("Shift gagal ditutup. Hitung pratinjau ulang sebelum mencoba lagi.");
      }
    } finally {
      closingRef.current = false;
      if (aliveRef.current) {
        setClosing(false);
      }
    }
  }

  const openNewShift = () => resetForNewShift();

  return (
    <Shell page="shift">
      <div className="shift-page">
        <div className="shift-page__head">
          <div>
            <h1 className="payment__title">Shift</h1>
            <p className="payment__subtitle">
              Buka shift secara eksplisit, tinjau ringkasan tunai, lalu tutup sekali.
            </p>
          </div>
          <span className="chip">Shift milik akun ini</span>
        </div>

        {closedReport ? (
          <>
            <Card className="shift-report" aria-labelledby="shift-report-title">
              <CardHeader
                title="Laporan shift tersimpan"
                detail="Final dan tidak dapat diubah atau dibuka kembali"
              />
              <dl className="shift-meta">
                <div>
                  <dt>Shift</dt>
                  <dd>#{closedReport.id}</dd>
                </div>
                <div>
                  <dt>Dibuka</dt>
                  <dd>{formatDateTime(new Date(closedReport.opened_at))}</dd>
                </div>
                <div>
                  <dt>Ditutup</dt>
                  <dd>
                    {closedReport.closed_at
                      ? formatDateTime(new Date(closedReport.closed_at))
                      : "-"}
                  </dd>
                </div>
                <div>
                  <dt>Revisi laporan</dt>
                  <dd>{closedReport.revision}</dd>
                </div>
              </dl>
              <ShiftSummary shift={closedReport} />
              <p className="hint">
                Laporan ini tidak disimpan di browser. Setelah meninggalkan halaman, laporan
                tidak ditampilkan ulang otomatis.
              </p>
            </Card>
            <Card>
              <CardHeader
                title="Mulai shift berikutnya"
                detail="Hanya jika laporan shift sebelumnya sudah diperiksa."
              />
              <OpenShiftCard compact onOpened={openNewShift} />
            </Card>
          </>
        ) : (
          <>
            {closedNotice ? (
              <p className="notice notice--warning" role="status">
                {closedNotice}
              </p>
            ) : null}

            {outcomeUnknown ? (
              <Card className="shift-unknown" aria-labelledby="shift-unknown-title">
                <CardHeader
                  title="Status penutupan shift belum pasti"
                  detail="Respons hilang; tidak ada pengiriman ulang otomatis"
                />
                <p className="notice notice--danger" role="alert">
                  {closeError ||
                    "Respons server tidak diterima. Jangan mengirim ulang tutup shift sebelum memeriksa status."}
                </p>
                <p className="hint">
                  Muat status shift dari server. Jika shift masih terbuka, tinjau pratinjau
                  baru sebelum menutup. Jika sudah tertutup, laporan tidak dapat diubah dari
                  layar ini.
                </p>
                {statusCheckError ? (
                  <p className="field__error" role="alert">
                    {statusCheckError}
                  </p>
                ) : null}
                <Button
                  onClick={() => void checkCloseOutcome()}
                  disabled={checkingStatus}
                >
                  {checkingStatus ? "Memeriksa status shift..." : "Periksa status shift"}
                </Button>
              </Card>
            ) : null}

            {shiftError ? (
              <p className="notice notice--danger" role="alert">
                {shiftError}
              </p>
            ) : null}

            {shiftLoading && !shiftLoaded ? (
              <Card>
                <p className="hint" role="status">
                  Memuat status shift...
                </p>
              </Card>
            ) : !currentShift ? (
              <Card>
                {shiftError ? (
                  <EmptyState
                    title="Status shift gagal dimuat"
                    description="Periksa koneksi lalu muat ulang status sebelum membuka shift."
                    action={
                      <Button variant="subtle" onClick={() => void reloadShift()}>
                        Muat ulang status
                      </Button>
                    }
                  />
                ) : (
                  <>
                    <CardHeader
                      title="Belum ada shift terbuka"
                      detail="Shift diperlukan sebelum checkout"
                    />
                    <OpenShiftCard onOpened={openNewShift} />
                  </>
                )}
              </Card>
            ) : (
              <>
                <Card>
                  <CardHeader
                    title={`Shift aktif #${currentShift.id}`}
                    detail={`Dibuka ${formatDateTime(new Date(currentShift.opened_at))} · revisi ${currentShift.revision}`}
                    action={
                      <Button
                        variant="subtle"
                        onClick={() => void reloadShift()}
                        disabled={shiftLoading || closing || previewing}
                      >
                        {shiftLoading ? "Memuat..." : "Muat ulang status"}
                      </Button>
                    }
                  />
                  <ShiftSummary shift={currentShift} />
                  <p className="hint">
                    Total tunai dihitung server dari transaksi tunai berstatus paid pada
                    shift ini. Modal awal dan pengeluaran laci belum termasuk. Checkout
                    tidak mengubah status meja.
                  </p>
                </Card>

                {!outcomeUnknown ? (
                  <Card aria-labelledby="shift-close-title">
                    <CardHeader
                      title="Hitung dan tutup shift"
                      detail="Pratinjau tidak menyimpan nominal dan tidak menutup shift"
                    />
                    <div className="shift-form">
                      <Field
                        label="Uang fisik hasil penjualan"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="Contoh: 100000.50"
                        value={countedInput}
                        disabled={previewing || closing}
                        hint="Tanpa titik ribuan. Maksimal dua desimal, tanpa pembulatan."
                        error={inputError || undefined}
                        onChange={(event) => handleInputChange(event.target.value)}
                      />
                      <div className="shift-form__actions">
                        <Button
                          onClick={() => void handlePreview()}
                          disabled={previewing || closing}
                        >
                          {previewing ? "Menghitung pratinjau..." : "Hitung pratinjau"}
                        </Button>
                        {preview ? (
                          <Button
                            variant="subtle"
                            onClick={() =>
                              handleInputChange(preview.counted_cash)
                            }
                            disabled={closing}
                          >
                            Koreksi nominal
                          </Button>
                        ) : null}
                      </div>
                      {previewError ? (
                        <p className="field__error" role="alert">
                          {previewError}
                        </p>
                      ) : null}
                    </div>

                    {preview ? (
                      <section className="shift-preview" aria-labelledby="shift-preview-title">
                        <h3 id="shift-preview-title" className="shift-preview__title">
                          Pratinjau untuk ditinjau
                        </h3>
                        <p className="card__detail">
                          Revisi pratinjau {preview.revision} · nominal yang ditinjau{" "}
                          {formatRupiahExact(preview.counted_cash)}
                        </p>
                        <ShiftSummary shift={preview} />
                        <p className="hint">
                          Koreksi nominal membatalkan pratinjau ini. Jika transaksi baru
                          masuk sebelum konfirmasi, server menolak dan Anda harus meninjau
                          ulang angka terbaru.
                        </p>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={confirmClose}
                            disabled={closing}
                            onChange={(event) => setConfirmClose(event.target.checked)}
                          />
                          <span>
                            Saya sudah meninjau jumlah transaksi, total tunai, nominal fisik,
                            dan selisih di atas. Saya yakin menutup shift ini dan memahami
                            laporan tidak dapat diubah setelah tersimpan.
                          </span>
                        </label>
                      </section>
                    ) : null}

                    {closeError ? (
                      <p className="notice notice--danger" role="alert">
                        {closeError}
                      </p>
                    ) : null}

                    {preview ? (
                      <Button
                        block
                        onClick={() => void handleClose()}
                        disabled={!confirmClose || closing}
                      >
                        {closing ? "Menyimpan laporan shift..." : "Tutup shift"}
                      </Button>
                    ) : null}
                  </Card>
                ) : null}
              </>
            )}
          </>
        )}
      </div>
    </Shell>
  );
}
