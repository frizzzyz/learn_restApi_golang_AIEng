import { useEffect, useRef, useState } from "react";
import { Card } from "./ui";
import { ApiError, fetchGuide } from "../lib/api";
import type { Guide, GuidePage } from "../lib/types";

type GuideState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; guide: Guide };

export function GuideCard({ page }: { page: GuidePage }) {
  const [state, setState] = useState<GuideState>({ kind: "loading" });
  const requestId = useRef(0);

  async function load() {
    const id = ++requestId.current;
    setState({ kind: "loading" });
    try {
      const guide = await fetchGuide(page);
      if (id !== requestId.current) {
        return;
      }
      setState({ kind: "ready", guide });
    } catch (error) {
      if (id !== requestId.current) {
        return;
      }
      setState({
        kind: "error",
        message:
          error instanceof ApiError
            ? error.message
            : "Panduan gagal dimuat. Coba lagi.",
      });
    }
  }

  useEffect(() => {
    void load();
    return () => {
      requestId.current += 1;
    };
    // Hanya bergantung pada halaman; muat ulang manual lewat tombol.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  return (
    <Card className="guide-card">
      <div className="guide-card__head">
        <div>
          <h2 className="card__title">Panduan {page === "tables" ? "meja" : "pembayaran"}</h2>
          {state.kind === "ready" ? (
            <p className="card__detail">
              {state.guide.version === 0
                ? "Panduan bawaan"
                : `Versi terbit ${state.guide.version}`}
              {" · "}
              {state.guide.page === "tables" ? "Meja" : "Pembayaran"}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          className="btn btn--subtle btn--small"
          onClick={() => void load()}
          disabled={state.kind === "loading"}
        >
          Muat ulang
        </button>
      </div>

      {state.kind === "loading" ? (
        <p className="hint" role="status">
          Memuat panduan...
        </p>
      ) : state.kind === "error" ? (
        <p className="field__error" role="alert">
          {state.message}
        </p>
      ) : state.guide.body.trim() === "" ? (
        <p className="hint">Panduan belum tersedia untuk peran ini.</p>
      ) : (
        <p className="guide-card__body">{state.guide.body}</p>
      )}
    </Card>
  );
}
