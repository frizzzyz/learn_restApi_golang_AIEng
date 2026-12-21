import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Shell } from "../components/layout";
import { GuideCard } from "../components/guide-card";
import { OpenShiftCard } from "../components/shift-open";
import { Button, Card, EmptyState, Field } from "../components/ui";
import { formatRupiah } from "../lib/format";
import { ApiError } from "../lib/api";
import { usePos } from "../store/pos";

const quickAmounts = [50000, 100000, 200000];

const thousand = new Intl.NumberFormat("id-ID");

export function PaymentPage() {
  const navigate = useNavigate();
  const {
    cart,
    itemCount,
    subtotal,
    findProduct,
    pay,
    currentShift,
    shiftLoading,
    shiftLoaded,
    shiftError,
    reloadShift,
  } = usePos();
  const [cash, setCash] = useState("");
  const [touched, setTouched] = useState(false);
  const [confirmPay, setConfirmPay] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState("");
  const payingRef = useRef(false);
  const shiftKeyRef = useRef<number | null>(null);

  useEffect(() => {
    void reloadShift();
  }, [reloadShift]);

  useEffect(() => {
    const nextShiftId = currentShift?.id ?? null;
    if (shiftKeyRef.current !== nextShiftId) {
      shiftKeyRef.current = nextShiftId;
      setConfirmPay(false);
    }
  }, [currentShift?.id]);

  const paid = Number(cash) || 0;
  const cashDisplay = cash ? thousand.format(Number(cash)) : "";
  const change = paid - subtotal;
  const insufficient = paid > 0 && paid < subtotal;
  const shiftReady = Boolean(currentShift);
  const canPay = paid >= subtotal && subtotal > 0 && shiftReady && confirmPay;

  function updateCash(value: string) {
    setCash(value);
    setTouched(false);
    setConfirmPay(false);
    setPayError("");
  }

  async function handlePay() {
    setTouched(true);
    if (!canPay || paying || payingRef.current) {
      if (!shiftReady) {
        setPayError("Buka shift terlebih dahulu sebelum checkout.");
      }
      return;
    }

    payingRef.current = true;
    setPaying(true);
    setPayError("");
    try {
      await pay(paid);
      navigate("/receipt");
    } catch (error) {
      if (error instanceof ApiError) {
        setPayError(error.message);
        setConfirmPay(false);
        if (error.status === 409) {
          void reloadShift();
        }
      } else {
        setPayError("Pembayaran gagal diproses. Coba lagi.");
        setConfirmPay(false);
      }
    } finally {
      payingRef.current = false;
      setPaying(false);
    }
  }

  return (
    <Shell page="pembayaran">
      <div className="payment">
        <div className="payment__main">
          <Card>
            <div className="payment__head">
              <div>
                <h1 className="payment__title">Pembayaran</h1>
                <p className="payment__subtitle">{itemCount} item, tunai</p>
              </div>
              <Link className="icon-btn" to="/order" aria-label="Kembali ke pesanan">
                Kembali
              </Link>
            </div>

            {cart.length === 0 ? (
              <EmptyState
                title="Tidak ada pesanan aktif"
                description="Tambahkan produk terlebih dahulu sebelum membayar."
                action={
                  <Link className="btn btn--primary" to="/order">
                    Buka pesanan
                  </Link>
                }
              />
            ) : (
              <>
                <div className="payment__total">
                  <span>Total tagihan</span>
                  <strong>{formatRupiah(subtotal)}</strong>
                </div>

                <div className="payment__methods" role="group" aria-label="Metode pembayaran">
                  <div className="method is-active" aria-current="true">
                    <span className="method__name">Tunai</span>
                    <span className="method__meta">Dihitung otomatis</span>
                  </div>
                  <div className="method is-disabled">
                    <span className="method__name">Kartu</span>
                    <span className="method__meta">Belum tersedia</span>
                  </div>
                  <div className="method is-disabled">
                    <span className="method__name">QRIS</span>
                    <span className="method__meta">Belum tersedia</span>
                  </div>
                </div>

                <Field
                  label="Uang diterima"
                  inputMode="numeric"
                  placeholder="Contoh: 100.000"
                  value={cashDisplay}
                  onChange={(event) => {
                    updateCash(event.target.value.replace(/\D/g, "").slice(0, 9));
                  }}
                  error={
                    touched && insufficient
                      ? `Uang diterima kurang ${formatRupiah(subtotal - paid)} dari total.`
                      : undefined
                  }
                />

                <div className="quick">
                  {quickAmounts.map((amount) => (
                    <button
                      key={amount}
                      type="button"
                      className="quick__btn"
                      onClick={() => updateCash(String(amount))}
                    >
                      {formatRupiah(amount)}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="quick__btn"
                    onClick={() => updateCash(String(subtotal))}
                  >
                    Uang pas
                  </button>
                </div>

                {paid === 0 ? (
                  <div className="change change--neutral" aria-live="polite">
                    <span>Kekurangan / kembalian</span>
                    <strong>Masukkan uang diterima</strong>
                  </div>
                ) : insufficient ? (
                  <div className="change change--short" aria-live="polite">
                    <span>Kekurangan</span>
                    <strong>{formatRupiah(subtotal - paid)}</strong>
                  </div>
                ) : (
                  <div className="change" aria-live="polite">
                    <span>Kembalian</span>
                    <strong>{formatRupiah(Math.max(change, 0))}</strong>
                  </div>
                )}
                <p className="hint">
                  Kekurangan dan kembalian dihitung dari total pesanan di layar. Server tetap
                  memvalidasi ulang total dan kecukupan uang saat checkout.
                </p>

                <div className="payment__shift">
                  {shiftLoading && !shiftLoaded ? (
                    <p className="hint" role="status">
                      Memuat status shift...
                    </p>
                  ) : shiftError && !currentShift ? (
                    <div className="notice notice--danger" role="alert">
                      <p>{shiftError}</p>
                      <Button
                        variant="subtle"
                        onClick={() => void reloadShift()}
                        disabled={shiftLoading}
                      >
                        Muat ulang status shift
                      </Button>
                    </div>
                  ) : !shiftLoaded ? (
                    <p className="hint" role="status">
                      Memeriksa shift aktif...
                    </p>
                  ) : currentShift ? (
                    <p className="notice notice--ok" role="status">
                      Shift aktif #{currentShift.id} · {currentShift.transaction_count} transaksi
                      tercatat. Checkout tidak mengubah status meja.
                    </p>
                  ) : (
                    <div className="notice notice--warning">
                      <p>
                        Belum ada shift terbuka. Checkout ditolak sampai Anda membuka shift
                        secara eksplisit.
                      </p>
                      <OpenShiftCard compact />
                    </div>
                  )}
                </div>

                <label className="check payment__confirm">
                  <input
                    type="checkbox"
                    checked={confirmPay}
                    disabled={paying}
                    onChange={(event) => setConfirmPay(event.target.checked)}
                  />
                  <span>
                    Saya sudah memeriksa pesanan, uang diterima, dan{" "}
                    {insufficient || paid === 0 ? "kekurangannya" : "kembaliannya"}. Saya
                    yakin mencatat pembayaran ini.
                  </span>
                </label>

                {payError ? (
                  <p className="field__error" role="alert">
                    {payError}
                  </p>
                ) : null}

                <Button block onClick={() => void handlePay()} disabled={!canPay || paying}>
                  {paying ? "Menyimpan pembayaran..." : `Bayar ${formatRupiah(subtotal)}`}
                </Button>
                {!shiftReady && shiftLoaded ? (
                  <p className="hint">
                    Tombol bayar aktif setelah shift dibuka. Tidak ada pembukaan otomatis.
                  </p>
                ) : null}
              </>
            )}
          </Card>
        </div>

        <aside className="payment__side">
          <GuideCard page="payment" />
          <Card>
            <h2 className="card__title">Ringkasan</h2>
            <ul className="mini-list">
              {cart.map((line) => (
                <li key={line.productId} className="mini-list__row">
                  <span>
                    {line.qty} x {findProduct(line.productId)?.name ?? "Produk"}
                  </span>
                </li>
              ))}
            </ul>
            <div className="total-row total-row--strong">
              <span>Subtotal</span>
              <span>{formatRupiah(subtotal)}</span>
            </div>
            <p className="hint">
              Pajak dan diskon belum termasuk MVP, sesuai PRD.
            </p>
          </Card>
        </aside>
      </div>
    </Shell>
  );
}
