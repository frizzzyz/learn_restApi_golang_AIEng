import { useState } from "react";
import { Link } from "react-router-dom";
import { Shell } from "../components/layout";
import { GuideCard } from "../components/guide-card";
import { Card, EmptyState } from "../components/ui";
import { ApiError } from "../lib/api";
import { formatRupiah } from "../lib/format";
import type { DiningTable, TableStatus } from "../lib/types";
import { usePos } from "../store/pos";

const statusLabels: Record<TableStatus, string> = {
  available: "Tersedia",
  booked: "Dipesan",
  maintenance: "Perawatan",
  billed: "Ditagih",
};

const statusOrder: TableStatus[] = ["available", "booked", "maintenance", "billed"];

const filterOrder: Array<TableStatus | "semua"> = ["semua", ...statusOrder];

export function TablePage() {
  const {
    user,
    tables,
    tablesLoading,
    tablesError,
    reloadTables,
    tableId,
    setTableId,
    setTableStatus,
    itemCount,
    subtotal,
  } = usePos();
  const [filter, setFilter] = useState<TableStatus | "semua">("semua");
  const [savingId, setSavingId] = useState<number | null>(null);
  const [pendingChange, setPendingChange] = useState<{
    tableId: number;
    status: TableStatus;
  } | null>(null);
  const [statusError, setStatusError] = useState("");

  const canManage = user?.role === "owner" || user?.role === "admin";
  const visible = tables.filter((table) => filter === "semua" || table.status === filter);
  const selected = tableId ? tables.find((table) => table.id === tableId) : undefined;
  const countByStatus = (status: TableStatus) =>
    tables.filter((table) => table.status === status).length;

  async function confirmChange(table: DiningTable) {
    if (!pendingChange || pendingChange.tableId !== table.id || savingId !== null) {
      return;
    }
    if (pendingChange.status === table.status) {
      setPendingChange(null);
      return;
    }
    setSavingId(table.id);
    setStatusError("");
    try {
      await setTableStatus(table.id, pendingChange.status);
      setPendingChange(null);
    } catch (error) {
      setPendingChange(null);
      setStatusError(
        error instanceof ApiError ? error.message : "Status meja gagal disimpan.",
      );
    } finally {
      setSavingId(null);
    }
  }

  return (
    <Shell page="meja">
      <div className="order-layout">
        <div className="order-main">
          <GuideCard page="tables" />

          <div className="tabs" role="group" aria-label="Filter status meja">
            {filterOrder.map((status) => (
              <button
                key={status}
                type="button"
                className={`tab ${filter === status ? "is-active" : ""}`.trim()}
                onClick={() => setFilter(status)}
                aria-pressed={filter === status}
              >
                {status === "semua" ? null : (
                  <span className={`tab__dot tab__dot--${status}`} aria-hidden="true" />
                )}
                {status === "semua" ? "Semua" : statusLabels[status]}
                <span className="tab__count">
                  {status === "semua" ? tables.length : countByStatus(status)}
                </span>
              </button>
            ))}
          </div>

          {statusError ? (
            <p className="field__error" role="alert">
              {statusError}
            </p>
          ) : null}

          {tablesError ? (
            <EmptyState
              title="Daftar meja gagal dimuat"
              description={tablesError}
              action={
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => void reloadTables()}
                >
                  Coba lagi
                </button>
              }
            />
          ) : tablesLoading && tables.length === 0 ? (
            <EmptyState
              title="Memuat meja"
              description="Mengambil status meja dari server."
            />
          ) : tables.length === 0 ? (
            <EmptyState
              title="Belum ada meja"
              description="Meja contoh dibuat oleh perintah seed. Hubungi owner bila daftar tetap kosong."
              action={
                <button
                  type="button"
                  className="btn btn--subtle"
                  onClick={() => void reloadTables()}
                >
                  Muat ulang
                </button>
              }
            />
          ) : visible.length === 0 ? (
            <EmptyState
              title="Tidak ada meja dengan status ini"
              description="Pilih filter lain untuk melihat meja lainnya."
            />
          ) : (
            <div className="tables">
              {visible.map((table) => {
                const isSelected = table.id === tableId;
                const selectable = table.status === "available";
                const pending =
                  pendingChange?.tableId === table.id ? pendingChange.status : null;
                const saving = savingId === table.id;
                return (
                  <article
                    key={table.id}
                    className={`table-card table-card--${table.status} ${isSelected ? "is-selected" : ""}`.trim()}
                  >
                    <header className="table-card__head">
                      <h3 className="table-card__label">{table.name}</h3>
                      <span className="table-card__seats">{table.capacity} kursi</span>
                    </header>
                    <span className="table-card__status">{statusLabels[table.status]}</span>
                    <div className="table-card__actions">
                      {canManage ? (
                        <>
                          <label className="table-card__control">
                            <span className="sr-only">Status {table.name}</span>
                            <select
                              value={pending ?? table.status}
                              disabled={saving || savingId !== null}
                              onChange={(event) => {
                                const next = event.target.value as TableStatus;
                                setStatusError("");
                                if (next === table.status) {
                                  setPendingChange(null);
                                } else {
                                  setPendingChange({ tableId: table.id, status: next });
                                }
                              }}
                            >
                              {statusOrder.map((status) => (
                                <option key={status} value={status}>
                                  {statusLabels[status]}
                                </option>
                              ))}
                            </select>
                          </label>
                          {pending ? (
                            <div className="table-confirm" role="group" aria-label={`Konfirmasi ubah status ${table.name}`}>
                              <p className="table-confirm__text">
                                Ubah {table.name} dari {statusLabels[table.status]} menjadi{" "}
                                {statusLabels[pending]}? Status hanya berubah setelah dikonfirmasi.
                              </p>
                              <div className="table-confirm__actions">
                                <button
                                  type="button"
                                  className="btn btn--primary btn--small"
                                  onClick={() => void confirmChange(table)}
                                  disabled={saving}
                                >
                                  {saving ? "Menyimpan..." : "Konfirmasi"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn--subtle btn--small"
                                  onClick={() => setPendingChange(null)}
                                  disabled={saving}
                                >
                                  Batal
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </>
                      ) : null}
                      <button
                        type="button"
                        className="btn btn--subtle table-card__select"
                        onClick={() => setTableId(table.id)}
                        disabled={!selectable || saving}
                        aria-pressed={isSelected}
                      >
                        {isSelected ? "Dipilih" : "Pilih"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <p className="hint">
            Hanya meja berstatus tersedia yang bisa dipilih untuk pesanan baru. Checkout tidak
            mengubah status meja.
            {canManage
              ? " Perubahan status dilakukan manual dan baru tersimpan setelah dikonfirmasi."
              : " Hanya owner atau admin yang dapat mengubah status meja; kasir hanya melihat status."}
          </p>
        </div>

        <aside className="order-panel">
          <header className="order-panel__header">
            <h2>Meja dipilih</h2>
          </header>

          {selected ? (
            <Card className="table-summary">
              <p className="table-summary__label">{selected.name}</p>
              <p className="table-summary__meta">
                {selected.capacity} kursi · {statusLabels[selected.status]}
              </p>
              <div className="table-summary__actions">
                <Link className="btn btn--primary" to="/order">
                  Lanjut ke pesanan
                </Link>
                <button type="button" className="btn btn--subtle" onClick={() => setTableId(null)}>
                  Batalkan pilihan
                </button>
              </div>
            </Card>
          ) : (
            <EmptyState
              title="Belum ada meja dipilih"
              description="Pilih meja tersedia di sebelah kiri."
            />
          )}

          <div className="order-panel__totals">
            <div className="total-row">
              <span>Item di keranjang</span>
              <span>{itemCount}</span>
            </div>
            <div className="total-row total-row--strong">
              <span>Subtotal</span>
              <span>{formatRupiah(subtotal)}</span>
            </div>
          </div>

          {selected ? null : (
            <div className="order-panel__actions">
              <Link className="btn btn--subtle btn--block" to="/order">
                Pesanan tanpa meja
              </Link>
            </div>
          )}
        </aside>
      </div>
    </Shell>
  );
}
