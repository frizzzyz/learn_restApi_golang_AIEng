import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Shell } from "../components/layout";
import { Button, Card, CardHeader, EmptyState } from "../components/ui";
import {
  ApiError,
  apiErrorMessage,
  createSopPreview,
  createSopSource,
  editSopDraft,
  fetchSopDraft,
  fetchSopDrafts,
  fetchSopSources,
  generateSopDraft,
  isOwnerOrAdmin,
  publishSopDraft,
  rejectSopDraft,
  roleLabel,
} from "../lib/api";
import { formatDateTime } from "../lib/format";
import type {
  GuidePage,
  SOPCreateSourceResult,
  SOPDraft,
  SOPDraftStatus,
  SOPSource,
  StaffRole,
} from "../lib/types";
import {
  parseDraftBody,
  parseRedactInput,
  parseSourceText,
  runeLength,
} from "../lib/validation";
import { usePos } from "../store/pos";

const statusLabels: Record<SOPDraftStatus, string> = {
  preview: "Pratinjau",
  generating: "Sedang dibuat",
  review: "Tinjauan",
  failed: "Gagal dibuat",
  rejected: "Ditolak",
  published: "Terbit",
};

const rejectableStatuses: SOPDraftStatus[] = [
  "preview",
  "generating",
  "review",
  "failed",
];

export function SopPage() {
  const { user } = usePos();
  if (!isOwnerOrAdmin(user?.role)) {
    return (
      <Shell page="sop">
        <Card>
          <EmptyState
            title="Halaman ini khusus owner dan admin"
            description="Kasir hanya dapat membaca panduan yang sudah diterbitkan di halaman Meja dan Pembayaran."
          />
        </Card>
      </Shell>
    );
  }
  return <SopWorkspace />;
}

function SopWorkspace() {
  const [knownSources, setKnownSources] = useState<Record<number, string>>({});

  // Sumber SOP
  const [sources, setSources] = useState<SOPSource[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [sourcesError, setSourcesError] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [redactInput, setRedactInput] = useState("");
  const [sourceConsent, setSourceConsent] = useState(false);
  const [sourceBusy, setSourceBusy] = useState(false);
  const [sourceFormError, setSourceFormError] = useState("");
  const [createdSource, setCreatedSource] = useState<SOPCreateSourceResult | null>(null);
  const sourceBusyRef = useRef(false);
  const sourcesSeq = useRef(0);

  // Pemilihan sumber dan pembuatan pratinjau
  const [selectedSourceIds, setSelectedSourceIds] = useState<number[]>([]);
  const [selectionError, setSelectionError] = useState("");
  const [previewPage, setPreviewPage] = useState<GuidePage>("tables");
  const [previewRole, setPreviewRole] = useState<StaffRole>("cashier");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const previewBusyRef = useRef(false);

  // Daftar draf dan draf terpilih
  const [drafts, setDrafts] = useState<SOPDraft[]>([]);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftsError, setDraftsError] = useState("");
  const draftsSeq = useRef(0);
  const [selectedDraft, setSelectedDraft] = useState<SOPDraft | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const detailLoadSeq = useRef(0);
  const activeDraftIdRef = useRef<number | null>(null);
  const detailBusyRef = useRef(false);

  // Aksi draf
  const [editBody, setEditBody] = useState("");
  const [generateReview, setGenerateReview] = useState(false);
  const [generateSopOnly, setGenerateSopOnly] = useState(false);
  const [confirmReject, setConfirmReject] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [generateUnknown, setGenerateUnknown] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const actionBusyRef = useRef<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sourcesSeq.current += 1;
      draftsSeq.current += 1;
      detailLoadSeq.current += 1;
    };
  }, []);

  const resetDetailControls = useCallback((body: string) => {
    setEditBody(body);
    setGenerateReview(false);
    setGenerateSopOnly(false);
    setConfirmReject(false);
    setConfirmPublish(false);
    setGenerateUnknown(false);
    setActionError("");
    setActionNotice("");
  }, []);

  const loadSources = useCallback(async () => {
    const seq = ++sourcesSeq.current;
    setSourcesLoading(true);
    setSourcesError("");
    try {
      const list = await fetchSopSources();
      if (!mountedRef.current || seq !== sourcesSeq.current) {
        return;
      }
      setSources(list);
      setKnownSources((current) => {
        const next = { ...current };
        for (const source of list) {
          next[source.id] = source.text;
        }
        return next;
      });
      setSelectedSourceIds((current) =>
        current.filter((id) => list.some((source) => source.id === id)),
      );
    } catch (error) {
      if (!mountedRef.current || seq !== sourcesSeq.current) {
        return;
      }
      setSourcesError(
        error instanceof ApiError ? error.message : "Daftar sumber SOP gagal dimuat.",
      );
    } finally {
      if (seq === sourcesSeq.current) {
        setSourcesLoading(false);
      }
    }
  }, []);

  const loadDrafts = useCallback(async () => {
    const seq = ++draftsSeq.current;
    setDraftsLoading(true);
    setDraftsError("");
    try {
      const list = await fetchSopDrafts();
      if (!mountedRef.current || seq !== draftsSeq.current) {
        return;
      }
      setDrafts(list);
    } catch (error) {
      if (!mountedRef.current || seq !== draftsSeq.current) {
        return;
      }
      setDraftsError(
        error instanceof ApiError ? error.message : "Daftar draf SOP gagal dimuat.",
      );
    } finally {
      if (seq === draftsSeq.current) {
        setDraftsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSources();
    void loadDrafts();
  }, [loadSources, loadDrafts]);

  const loadDraftById = useCallback(
    async (
      id: number,
      options: { keepControls?: boolean } = {},
    ): Promise<SOPDraft | null> => {
      if (detailBusyRef.current) {
        return null;
      }
      detailBusyRef.current = true;
      const seq = ++detailLoadSeq.current;
      activeDraftIdRef.current = id;
      setDetailLoading(true);
      setDetailError("");
      try {
        const draft = await fetchSopDraft(id);
        if (!mountedRef.current || seq !== detailLoadSeq.current) {
          return null;
        }
        activeDraftIdRef.current = draft.id;
        setSelectedDraft(draft);
        if (!options.keepControls) {
          resetDetailControls(draft.body);
        }
        return draft;
      } catch (error) {
        if (!mountedRef.current || seq !== detailLoadSeq.current) {
          return null;
        }
        setDetailError(
          error instanceof ApiError ? error.message : "Draf SOP gagal dimuat.",
        );
        return null;
      } finally {
        detailBusyRef.current = false;
        if (seq === detailLoadSeq.current) {
          setDetailLoading(false);
        }
      }
    },
    [resetDetailControls],
  );

  function beginAction(name: string): boolean {
    if (actionBusyRef.current) {
      return false;
    }
    actionBusyRef.current = name;
    setBusyAction(name);
    return true;
  }

  function endAction() {
    actionBusyRef.current = null;
    setBusyAction(null);
  }

  async function handleCreateSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sourceBusy || sourceBusyRef.current) {
      return;
    }
    const parsedText = parseSourceText(sourceText);
    if (!parsedText.ok) {
      setSourceFormError(parsedText.error);
      return;
    }
    const parsedRedact = parseRedactInput(redactInput);
    if (!parsedRedact.ok) {
      setSourceFormError(parsedRedact.error);
      return;
    }
    if (!sourceConsent) {
      setSourceFormError(
        "Centang pernyataan bahwa teks hanya SOP yang diizinkan sebelum menyiapkan sumber.",
      );
      return;
    }
    sourceBusyRef.current = true;
    setSourceBusy(true);
    setSourceFormError("");
    try {
      const result = await createSopSource({
        text: parsedText.text,
        redact: parsedRedact.values,
        sopOnly: sourceConsent,
      });
      if (!mountedRef.current) {
        return;
      }
      setCreatedSource(result);
      setSources((current) => [
        result.source,
        ...current.filter((source) => source.id !== result.source.id),
      ]);
      setKnownSources((current) => ({
        ...current,
        [result.source.id]: result.source.text,
      }));
      setSourceText("");
      setRedactInput("");
      setSourceConsent(false);
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      setSourceFormError(apiErrorMessage(error, "Sumber SOP gagal disimpan."));
    } finally {
      sourceBusyRef.current = false;
      if (mountedRef.current) {
        setSourceBusy(false);
      }
    }
  }

  function toggleSource(id: number, checked: boolean) {
    setSelectionError("");
    setSelectedSourceIds((current) => {
      if (checked) {
        if (current.includes(id)) {
          return current;
        }
        if (current.length >= 10) {
          setSelectionError("Maksimal 10 sumber untuk satu pratinjau.");
          return current;
        }
        return [...current, id];
      }
      return current.filter((value) => value !== id);
    });
  }

  async function handleCreatePreview() {
    if (previewBusy || previewBusyRef.current) {
      return;
    }
    if (previewBlocked) {
      setPreviewError(
        "Masih ada draf berstatus generating atau hasil generate yang belum dipastikan. Muat status draf lalu tolak draf tersebut secara manual sebelum membuat pratinjau baru.",
      );
      return;
    }
    if (selectedSourceIds.length < 1 || selectedSourceIds.length > 10) {
      setPreviewError("Pilih 1 sampai 10 sumber SOP terlebih dahulu.");
      return;
    }
    previewBusyRef.current = true;
    setPreviewBusy(true);
    setPreviewError("");
    try {
      const draft = await createSopPreview({
        page: previewPage,
        role: previewRole,
        sourceIds: selectedSourceIds,
      });
      if (!mountedRef.current) {
        return;
      }
      setKnownSources((current) => {
        const next = { ...current };
        for (const id of selectedSourceIds) {
          const found = sources.find((source) => source.id === id);
          if (found) {
            next[id] = found.text;
          }
        }
        return next;
      });
      activeDraftIdRef.current = draft.id;
      setSelectedDraft(draft);
      resetDetailControls(draft.body);
      setActionNotice(
        `Pratinjau draf #${draft.id} dibuat lokal. Belum ada materi yang dikirim ke Gemini. Tinjau sumber dan seluruh payload sebelum meminta persetujuan.`,
      );
      void loadDrafts();
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      setPreviewError(apiErrorMessage(error, "Pratinjau draf gagal dibuat."));
    } finally {
      previewBusyRef.current = false;
      if (mountedRef.current) {
        setPreviewBusy(false);
      }
    }
  }

  async function handleSelectDraft(id: number) {
    if (actionBusyRef.current) {
      return;
    }
    setActionError("");
    setActionNotice("");
    await loadDraftById(id);
  }

  async function handleReloadDraftStatus() {
    const current = selectedDraft;
    if (!current || detailBusyRef.current) {
      return;
    }
    const loaded = await loadDraftById(current.id, { keepControls: true });
    if (loaded) {
      // Kontrol direset agar revision yang berubah wajib ditinjau dan dikonfirmasi ulang.
      resetDetailControls(loaded.body);
      setActionNotice(
        `Status terbaru dimuat: revisi ${loaded.revision}, status ${statusLabels[loaded.status] ?? loaded.status}. Tinjau ulang sebelum bertindak.`,
      );
      void loadDrafts();
    }
  }

  async function handleGenerate() {
    const draft = selectedDraft;
    if (
      !draft ||
      draft.status !== "preview" ||
      !generateReview ||
      !generateSopOnly ||
      generateUnknown ||
      detailLoading
    ) {
      return;
    }
    if (!beginAction("generate")) {
      return;
    }
    const id = draft.id;
    const revision = draft.revision;
    const reviewedPayload = draft.payload;
    setActionError("");
    setActionNotice("");
    try {
      const result = await generateSopDraft(id, {
        revision,
        reviewedPayload,
        confirmSend: generateReview && generateSopOnly,
        sopOnly: generateSopOnly,
      });
      if (!mountedRef.current || activeDraftIdRef.current !== id) {
        return;
      }
      activeDraftIdRef.current = result.id;
      setSelectedDraft(result);
      resetDetailControls(result.body);
      setActionNotice(
        `Draf tinjauan diterima (revisi ${result.revision}). Belum terbit; periksa isi lalu edit, tolak, atau terbitkan secara terpisah.`,
      );
      void loadDrafts();
    } catch (error) {
      if (!mountedRef.current || activeDraftIdRef.current !== id) {
        return;
      }
      setGenerateReview(false);
      setGenerateSopOnly(false);
      if (error instanceof ApiError && error.status === 0) {
        setGenerateUnknown(true);
        setActionError(
          "Respons server tidak diterima. Status draf belum pasti dan tidak ada pengiriman ulang otomatis. Muat status draf terlebih dahulu; bila berstatus generating, tolak draf secara manual sebelum membuat pratinjau baru.",
        );
      } else if (error instanceof ApiError && error.status === 409) {
        const message = `${error.message}. Status draf dimuat ulang; tinjau dan konfirmasi ulang sebelum bertindak.`;
        const loaded = await loadDraftById(id);
        if (mountedRef.current && activeDraftIdRef.current === id) {
          setActionError(message);
        }
        if (loaded) {
          void loadDrafts();
        }
      } else {
        setActionError(apiErrorMessage(error, "Permintaan draf gagal diproses."));
      }
    } finally {
      endAction();
    }
  }

  async function handleSaveEdit() {
    const draft = selectedDraft;
    if (!draft || detailLoading) {
      return;
    }
    if (draft.status !== "review" && draft.status !== "published") {
      return;
    }
    const parsed = parseDraftBody(editBody);
    if (!parsed.ok) {
      setActionError(parsed.error);
      return;
    }
    if (parsed.body === draft.body) {
      if (draft.status === "published") {
        setActionError("Ubah isi draf terlebih dahulu untuk membuat draf revisi baru.");
      }
      return;
    }
    if (!beginAction("edit")) {
      return;
    }
    const id = draft.id;
    const wasPublished = draft.status === "published";
    setActionError("");
    setActionNotice("");
    try {
      const result = await editSopDraft(id, { revision: draft.revision, body: parsed.body });
      if (!mountedRef.current || activeDraftIdRef.current !== id) {
        return;
      }
      activeDraftIdRef.current = result.id;
      setSelectedDraft(result);
      resetDetailControls(result.body);
      if (wasPublished || result.id !== id) {
        setActionNotice(
          `Draf baru #${result.id} berstatus ${statusLabels[result.status] ?? result.status} dibuat dari versi terbit. Panduan terbit lama tetap utuh dan belum berubah. Tinjau draf baru sebelum menerbitkan.`,
        );
      } else {
        setActionNotice(
          `Perubahan tersimpan pada revisi ${result.revision}. Tinjau isi terbaru sebelum menolak atau menerbitkan.`,
        );
      }
      void loadDrafts();
    } catch (error) {
      if (!mountedRef.current || activeDraftIdRef.current !== id) {
        return;
      }
      setConfirmPublish(false);
      setConfirmReject(false);
      if (error instanceof ApiError && error.status === 409) {
        const message = `${error.message}. Data terbaru dimuat; tinjau ulang sebelum menyimpan atau menerbitkan.`;
        await loadDraftById(id);
        if (mountedRef.current && activeDraftIdRef.current === id) {
          setActionError(message);
        }
        void loadDrafts();
      } else {
        setActionError(apiErrorMessage(error, "Draf gagal disimpan."));
      }
    } finally {
      endAction();
    }
  }

  async function handleReject() {
    const draft = selectedDraft;
    if (
      !draft ||
      !confirmReject ||
      !rejectableStatuses.includes(draft.status) ||
      detailLoading
    ) {
      return;
    }
    if (!beginAction("reject")) {
      return;
    }
    const id = draft.id;
    setActionError("");
    setActionNotice("");
    try {
      const result = await rejectSopDraft(id, {
        revision: draft.revision,
        confirm: confirmReject,
      });
      if (!mountedRef.current || activeDraftIdRef.current !== id) {
        return;
      }
      setSelectedDraft(result);
      resetDetailControls(result.body);
      setActionNotice(
        `Draf #${result.id} ditolak pada revisi ${result.revision}. Panduan terbit tidak berubah.`,
      );
      void loadDrafts();
    } catch (error) {
      if (!mountedRef.current || activeDraftIdRef.current !== id) {
        return;
      }
      setConfirmReject(false);
      if (error instanceof ApiError && error.status === 409) {
        const message = `${error.message}. Data terbaru dimuat; tinjau ulang sebelum menolak.`;
        await loadDraftById(id);
        if (mountedRef.current && activeDraftIdRef.current === id) {
          setActionError(message);
        }
        void loadDrafts();
      } else {
        setActionError(apiErrorMessage(error, "Draf gagal ditolak."));
      }
    } finally {
      endAction();
    }
  }

  async function handlePublish() {
    const draft = selectedDraft;
    if (
      !draft ||
      draft.status !== "review" ||
      !confirmPublish ||
      detailLoading ||
      busyAction !== null
    ) {
      return;
    }
    if (editBody !== draft.body) {
      setActionError(
        "Ada perubahan yang belum tersimpan. Simpan perubahan lalu tinjau ulang sebelum menerbitkan.",
      );
      setConfirmPublish(false);
      return;
    }
    if (!beginAction("publish")) {
      return;
    }
    const id = draft.id;
    setActionError("");
    setActionNotice("");
    try {
      const guide = await publishSopDraft(id, { revision: draft.revision, confirm: true });
      if (!mountedRef.current || activeDraftIdRef.current !== id) {
        return;
      }
      setConfirmPublish(false);
      // Cegah percobaan terbit ulang selama memuat status terbaru.
      setSelectedDraft({ ...draft, status: "published", revision: draft.revision + 1 });
      const message = `Panduan ${draft.page}/${roleLabel(draft.role)} diterbitkan sebagai versi ${guide.version} dari draf #${guide.draft_id ?? id}. Draf berstatus terbit dan tidak dapat ditolak.`;
      const loaded = await loadDraftById(id);
      if (mountedRef.current) {
        setActionNotice(message);
        if (!loaded) {
          setActionError(
            "Panduan sudah terbit, tetapi status draf terbaru gagal dimuat. Muat status draf untuk memastikan.",
          );
        }
      }
      void loadDrafts();
    } catch (error) {
      if (!mountedRef.current || activeDraftIdRef.current !== id) {
        return;
      }
      setConfirmPublish(false);
      if (error instanceof ApiError && error.status === 409) {
        const message = `${error.message}. Data terbaru dimuat; tinjau ulang dan buat pratinjau baru bila versi panduan sudah berubah.`;
        await loadDraftById(id);
        if (mountedRef.current && activeDraftIdRef.current === id) {
          setActionError(message);
        }
        void loadDrafts();
      } else {
        setActionError(apiErrorMessage(error, "Draf gagal diterbitkan."));
      }
    } finally {
      endAction();
    }
  }

  const busy = busyAction !== null;
  const generatingDraft =
    selectedDraft?.status === "generating"
      ? selectedDraft
      : drafts.find(
          (draft) =>
            draft.status === "generating" && draft.id !== selectedDraft?.id,
        ) ?? null;
  const unknownGenerateDraft =
    generateUnknown && selectedDraft ? selectedDraft : null;
  const previewBlocked = generatingDraft !== null || unknownGenerateDraft !== null;
  const selectedSources = selectedDraft
    ? selectedDraft.source_ids.map((id) => ({ id, text: knownSources[id] }))
    : [];
  const editLength = runeLength(editBody);
  const reviewDirty = selectedDraft ? editBody !== selectedDraft.body : false;

  return (
    <Shell page="sop">
      <div className="sop-page">
        <div className="sop-intro">
          <h1 className="payment__title">SOP dan panduan</h1>
          <p className="payment__subtitle">
            Hanya untuk owner dan admin. Tidak ada antarmuka chat; Gemini hanya menerima payload
            SOP yang Anda tinjau dan setujui secara eksplisit. Jangan pernah memasukkan data
            pelanggan, transaksi, laporan shift, atau kredensial.
          </p>
        </div>

        <Card className="sop-card">
          <CardHeader
            title="1. Sumber SOP"
            detail="Teks disamarkan lokal sebelum disimpan; sumber tidak dapat diubah, buat baru untuk koreksi"
            action={
              <Button
                variant="subtle"
                onClick={() => void loadSources()}
                disabled={sourcesLoading}
              >
                {sourcesLoading ? "Memuat..." : "Muat ulang sumber"}
              </Button>
            }
          />

          <form className="sop-form" onSubmit={(event) => void handleCreateSource(event)} noValidate>
            <div className="field">
              <label className="field__label" htmlFor="sop-source-text">
                Teks SOP yang diizinkan
              </label>
              <textarea
                id="sop-source-text"
                className="input textarea"
                rows={6}
                aria-describedby="sop-source-text-hint"
                value={sourceText}
                maxLength={20000}
                disabled={sourceBusy}
                placeholder="Tulis atau tempel SOP kerja. Jangan masukkan data pelanggan, transaksi, laporan shift, atau kredensial."
                onChange={(event) => {
                  setSourceText(event.target.value);
                  setSourceFormError("");
                }}
              />
              <span className="field__hint" id="sop-source-text-hint">
                {runeLength(sourceText)} / 20.000 karakter
              </span>
            </div>

            <div className="field">
              <label className="field__label" htmlFor="sop-redact-input">
                Nilai yang wajib disamarkan (redact)
              </label>
              <textarea
                id="sop-redact-input"
                className="input textarea"
                rows={2}
                aria-describedby="sop-redact-hint"
                value={redactInput}
                disabled={sourceBusy}
                placeholder={"Satu nilai per baris, misal nama rekan atau kode internal.\nMaksimal 500 nilai, 256 karakter tiap nilai."}
                onChange={(event) => {
                  setRedactInput(event.target.value);
                  setSourceFormError("");
                }}
              />
              <span className="field__hint" id="sop-redact-hint">
                Masking lokal mengganti email, angka minimal 7 digit, dan nilai redact dengan
                [DISAMARKAN]. Masking bukan jaminan teks bebas data sensitif; periksa hasilnya.
              </span>
            </div>

            <label className="check">
              <input
                type="checkbox"
                checked={sourceConsent}
                disabled={sourceBusy}
                onChange={(event) => {
                  setSourceConsent(event.target.checked);
                  setSourceFormError("");
                }}
              />
              <span>
                Saya menyatakan teks di atas hanya berisi SOP yang diizinkan untuk dipakai,
                tanpa data pelanggan, transaksi, laporan shift, atau kredensial, dan saya akan
                memeriksa hasil masking sebelum memakainya.
              </span>
            </label>

            {sourceFormError ? (
              <p className="field__error" role="alert">
                {sourceFormError}
              </p>
            ) : null}

            <div className="sop-form__actions">
              <Button type="submit" disabled={sourceBusy}>
                {sourceBusy ? "Menyamarkan dan menyimpan..." : "Siapkan sumber tersamar"}
              </Button>
            </div>
          </form>

          {createdSource ? (
            <section className="sop-review" aria-labelledby="sop-created-title">
              <h3 id="sop-created-title" className="sop-review__title">
                Tinjau hasil masking sumber #{createdSource.source.id}
              </h3>
              <p className="card__detail">
                Masking {createdSource.masking_version} · teks mentah dan daftar redact tidak
                disimpan. Periksa kembali sebelum sumber dipakai.
              </p>
              <pre className="sop-text">{createdSource.source.text}</pre>
            </section>
          ) : null}

          <div className="sop-subhead">
            <h3 className="sop-subhead__title">Sumber tersimpan</h3>
            <span className="chip">{selectedSourceIds.length} / 10 dipilih</span>
          </div>

          {sourcesError ? (
            <EmptyState
              title="Sumber SOP gagal dimuat"
              description={sourcesError}
              action={
                <Button variant="subtle" onClick={() => void loadSources()}>
                  Coba lagi
                </Button>
              }
            />
          ) : sourcesLoading && sources.length === 0 ? (
            <p className="hint" role="status">
              Memuat sumber SOP...
            </p>
          ) : sources.length === 0 ? (
            <EmptyState
              title="Belum ada sumber SOP"
              description="Siapkan sumber tersamar di atas untuk mulai membuat pratinjau."
            />
          ) : (
            <ul className="sop-sources">
              {sources.map((source) => {
                const checked = selectedSourceIds.includes(source.id);
                const atLimit = selectedSourceIds.length >= 10;
                return (
                  <li key={source.id} className="sop-source">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!checked && atLimit}
                        onChange={(event) => toggleSource(source.id, event.target.checked)}
                      />
                      <span>
                        Sumber #{source.id} · {formatDateTime(new Date(source.created_at))}
                      </span>
                    </label>
                    <pre className="sop-text sop-text--source">{source.text}</pre>
                  </li>
                );
              })}
            </ul>
          )}
          {selectionError ? (
            <p className="field__error" role="alert">
              {selectionError}
            </p>
          ) : null}

          <div className="sop-preview-create">
            <h3 className="sop-subhead__title">Buat pratinjau lokal</h3>
            <div className="sop-fields">
              <div className="field">
                <label className="field__label" htmlFor="sop-preview-page">
                  Halaman panduan
                </label>
                <select
                  id="sop-preview-page"
                  className="input"
                  value={previewPage}
                  disabled={previewBusy}
                  onChange={(event) => setPreviewPage(event.target.value as GuidePage)}
                >
                  <option value="tables">Meja</option>
                  <option value="payment">Pembayaran</option>
                </select>
              </div>
              <div className="field">
                <label className="field__label" htmlFor="sop-preview-role">
                  Peran target
                </label>
                <select
                  id="sop-preview-role"
                  className="input"
                  value={previewRole}
                  disabled={previewBusy}
                  onChange={(event) => setPreviewRole(event.target.value as StaffRole)}
                >
                  <option value="cashier">Kasir</option>
                  <option value="owner">Owner</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>
            <p className="hint">
              Pratinjau hanya disimpan di server sebagai draf berstatus preview. Belum ada
              request ke Gemini.
            </p>
            {previewBlocked ? (
              <p className="notice notice--warning" role="status">
                {generatingDraft
                  ? `Draf #${generatingDraft.id} berstatus generating. Muat status draf lalu tolak manual sebelum membuat pratinjau baru.`
                  : `Status draf #${unknownGenerateDraft?.id} belum pasti setelah respons hilang. Muat status draf sebelum membuat pratinjau baru.`}
              </p>
            ) : null}
            {previewError ? (
              <p className="field__error" role="alert">
                {previewError}
              </p>
            ) : null}
            <Button
              onClick={() => void handleCreatePreview()}
              disabled={previewBusy || selectedSourceIds.length === 0 || previewBlocked}
            >
              {previewBusy ? "Membuat pratinjau..." : "Buat pratinjau draf"}
            </Button>
          </div>
        </Card>

        <div className="sop-grid">
          <Card className="sop-card">
            <CardHeader
              title="2. Daftar draf"
              detail="Maksimal 100 draf terbaru; muat satu draf untuk revision terkini"
              action={
                <Button variant="subtle" onClick={() => void loadDrafts()} disabled={draftsLoading}>
                  {draftsLoading ? "Memuat..." : "Muat ulang draf"}
                </Button>
              }
            />
            {draftsError ? (
              <EmptyState
                title="Draf gagal dimuat"
                description={draftsError}
                action={
                  <Button variant="subtle" onClick={() => void loadDrafts()}>
                    Coba lagi
                  </Button>
                }
              />
            ) : draftsLoading && drafts.length === 0 ? (
              <p className="hint" role="status">
                Memuat daftar draf...
              </p>
            ) : drafts.length === 0 ? (
              <EmptyState
                title="Belum ada draf"
                description="Draf muncul setelah Anda membuat pratinjau lokal."
              />
            ) : (
              <ul className="sop-drafts">
                {drafts.map((draft) => {
                  const active = selectedDraft?.id === draft.id;
                  return (
                    <li key={draft.id} className={`sop-draft ${active ? "is-active" : ""}`.trim()}>
                      <div className="sop-draft__body">
                        <p className="sop-draft__title">
                          Draf #{draft.id}{" "}
                          <span className={`status-badge status-badge--${draft.status}`}>
                            {statusLabels[draft.status] ?? draft.status}
                          </span>
                        </p>
                        <p className="row__meta">
                          {draft.page === "tables" ? "Meja" : "Pembayaran"} ·{" "}
                          {roleLabel(draft.role)} · revisi {draft.revision} · sumber{" "}
                          {draft.source_ids.join(", ")}
                        </p>
                      </div>
                      <Button
                        variant={active ? "primary" : "subtle"}
                        className="btn--small"
                        disabled={busy}
                        onClick={() => void handleSelectDraft(draft.id)}
                      >
                        {active ? "Dipilih" : "Muat"}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Card className="sop-card sop-detail">
            <CardHeader
              title={selectedDraft ? `3. Draf #${selectedDraft.id}` : "3. Tinjau draf"}
              detail={
                selectedDraft
                  ? `${selectedDraft.page === "tables" ? "Meja" : "Pembayaran"} · ${roleLabel(selectedDraft.role)} · status ${statusLabels[selectedDraft.status] ?? selectedDraft.status}`
                  : "Pilih satu draf dari daftar"
              }
              action={
                selectedDraft ? (
                  <Button
                    variant="subtle"
                    onClick={() => void handleReloadDraftStatus()}
                    disabled={detailLoading || busy || detailBusyRef.current}
                  >
                    {detailLoading ? "Memuat..." : "Muat status draf"}
                  </Button>
                ) : undefined
              }
            />

            {detailError ? (
              <p className="notice notice--danger" role="alert">
                {detailError}
              </p>
            ) : null}
            {detailLoading ? (
              <p className="hint" role="status">
                Memuat draf terbaru dari server...
              </p>
            ) : null}

            {!selectedDraft ? (
              <EmptyState
                title="Belum ada draf dipilih"
                description="Buat pratinjau baru atau muat draf dari daftar untuk meninjau revision terbaru."
              />
            ) : (
              <>
                <dl className="sop-meta">
                  <div>
                    <dt>ID / revisi</dt>
                    <dd>
                      #{selectedDraft.id} / r{selectedDraft.revision}
                    </dd>
                  </div>
                  <div>
                    <dt>Versi dasar</dt>
                    <dd>{selectedDraft.base_version}</dd>
                  </div>
                  <div>
                    <dt>Sumber</dt>
                    <dd>{selectedDraft.source_ids.join(", ")}</dd>
                  </div>
                  <div>
                    <dt>Dibuat</dt>
                    <dd>{formatDateTime(new Date(selectedDraft.created_at))}</dd>
                  </div>
                  <div>
                    <dt>Diperbarui</dt>
                    <dd>{formatDateTime(new Date(selectedDraft.updated_at))}</dd>
                  </div>
                  {selectedDraft.published_by !== null ? (
                    <div>
                      <dt>Diterbitkan oleh</dt>
                      <dd>Pengguna #{selectedDraft.published_by}</dd>
                    </div>
                  ) : null}
                </dl>

                <section className="sop-section" aria-labelledby="sop-draft-sources">
                  <h3 id="sop-draft-sources" className="sop-subhead__title">
                    Sumber yang dipakai
                  </h3>
                  <ul className="sop-draft-sources">
                    {selectedSources.map((source) => (
                      <li key={source.id}>
                        <p className="sop-draft-sources__id">Sumber #{source.id}</p>
                        {source.text ? (
                          <pre className="sop-text sop-text--source">{source.text}</pre>
                        ) : (
                          <p className="hint">
                            Teks sumber tidak ada di daftar terbaru; gunakan payload lengkap di
                            bawah untuk memeriksa materi.
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>

                <section className="sop-section" aria-labelledby="sop-draft-payload">
                  <h3 id="sop-draft-payload" className="sop-subhead__title">
                    Payload lengkap yang akan dikirim ke Gemini
                  </h3>
                  <p className="hint">
                    Ditampilkan apa adanya dari server, termasuk instruksi tetap. Konfirmasi
                    pengiriman memakai string payload yang sama persis dengan pratinjau ini.
                  </p>
                  <pre className="sop-payload" data-testid="sop-payload">
                    {selectedDraft.payload}
                  </pre>
                </section>

                {actionError ? (
                  <p className="notice notice--danger" role="alert">
                    {actionError}
                  </p>
                ) : null}
                {actionNotice ? (
                  <p className="notice notice--ok" role="status">
                    {actionNotice}
                  </p>
                ) : null}

                {selectedDraft.status === "preview" ? (
                  <section className="sop-section" aria-labelledby="sop-generate-title">
                    <h3 id="sop-generate-title" className="sop-subhead__title">
                      Persetujuan pengiriman ke Gemini
                    </h3>
                    {generateUnknown ? (
                      <div className="notice notice--warning">
                        <p>
                          Status draf belum pasti setelah respons hilang. Tidak ada retry atau
                          pengiriman ulang otomatis. Muat status draf terlebih dahulu; bila
                          berstatus generating, tolak draf secara manual sebelum membuat
                          pratinjau baru.
                        </p>
                      </div>
                    ) : (
                      <>
                        <p className="hint">
                          Satu klik di bawah mengirim payload persis di atas ke layanan Gemini
                          (cloud). Tidak ada data pelanggan, transaksi, laporan shift, atau
                          kredensial yang boleh ada di dalamnya.
                        </p>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={generateReview}
                            disabled={busy}
                            onChange={(event) => setGenerateReview(event.target.checked)}
                          />
                          <span>
                            Saya sudah meninjau seluruh payload dan sumber di atas, dan yakin
                            payload yang akan dikirim sama persis dengan pratinjau ini (revisi{" "}
                            {selectedDraft.revision}).
                          </span>
                        </label>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={generateSopOnly}
                            disabled={busy}
                            onChange={(event) => setGenerateSopOnly(event.target.checked)}
                          />
                          <span>
                            Saya menyatakan materi ini hanya SOP yang diizinkan dan setuju
                            mengirimnya sekali ke Gemini untuk membuat draf tinjauan.
                          </span>
                        </label>
                      </>
                    )}
                    {!generateUnknown ? (
                      <Button
                        onClick={() => void handleGenerate()}
                        disabled={
                          !generateReview || !generateSopOnly || busy || detailLoading
                        }
                      >
                        {busyAction === "generate"
                          ? "Mengirim ke Gemini..."
                          : "Setujui dan kirim ke Gemini"}
                      </Button>
                    ) : null}
                  </section>
                ) : null}

                {selectedDraft.status === "generating" ? (
                  <p className="notice notice--warning" role="status">
                    Draf sedang dalam proses pembuatan dan tidak dikirim ulang otomatis. Jika
                    proses terhenti, muat status draf lalu tolak draf ini secara manual sebelum
                    membuat pratinjau baru.
                  </p>
                ) : null}

                {selectedDraft.status === "failed" ? (
                  <p className="notice notice--warning" role="status">
                    Pembuatan draf gagal; panduan terbit tetap tersedia. Tidak ada retry
                    otomatis. Buat pratinjau baru lalu tinjau dan konfirmasi lagi bila perlu.
                  </p>
                ) : null}

                {selectedDraft.status === "review" ? (
                  <section className="sop-section" aria-labelledby="sop-review-title">
                    <h3 id="sop-review-title" className="sop-subhead__title">
                      Tinjau dan edit draf
                    </h3>
                    <p className="hint">
                      Draf hasil Gemini belum terbit. Edit, tolak, dan terbitkan adalah tindakan
                      manual terpisah. Perubahan yang belum tersimpan harus disimpan dan
                      ditinjau sebelum penerbitan.
                    </p>
                    <div className="field">
                      <label className="field__label" htmlFor="sop-edit-body">
                        Isi draf
                      </label>
                      <textarea
                        id="sop-edit-body"
                        className="input textarea"
                        rows={7}
                        aria-describedby="sop-edit-hint"
                        value={editBody}
                        disabled={busy || detailLoading}
                        onChange={(event) => {
                          setEditBody(event.target.value);
                          setConfirmPublish(false);
                          setActionError("");
                        }}
                      />
                      <span className="field__hint" id="sop-edit-hint">
                        {editLength} / 20.000 karakter ·{" "}
                        {reviewDirty ? "ada perubahan belum tersimpan" : "tersimpan"}
                      </span>
                    </div>
                    <div className="sop-actions">
                      <Button
                        variant="subtle"
                        onClick={() => void handleSaveEdit()}
                        disabled={
                          busy || detailLoading || !reviewDirty || editLength > 20000
                        }
                      >
                        {busyAction === "edit" ? "Menyimpan..." : "Simpan perubahan"}
                      </Button>
                      <Button
                        variant="subtle"
                        onClick={() => {
                          setEditBody(selectedDraft.body);
                          setConfirmPublish(false);
                          setActionError("");
                        }}
                        disabled={busy || detailLoading || !reviewDirty}
                      >
                        Batalkan perubahan
                      </Button>
                    </div>
                    {reviewDirty ? (
                      <p className="notice notice--warning" role="status">
                        Perubahan belum tersimpan. Penerbitan dikunci sampai perubahan disimpan
                        dan ditinjau ulang.
                      </p>
                    ) : null}
                  </section>
                ) : null}

                {selectedDraft.status === "published" ? (
                  <section className="sop-section" aria-labelledby="sop-published-title">
                    <h3 id="sop-published-title" className="sop-subhead__title">
                      Panduan terbit
                    </h3>
                    <p className="hint">
                      Draf ini sudah menjadi panduan terbit dan tidak dapat ditolak. Menyunting
                      versi terbit membuat draf baru berstatus tinjauan dengan ID baru; panduan
                      terbit lama tetap utuh.
                    </p>
                    <pre className="sop-text">{selectedDraft.body}</pre>
                    <div className="field">
                      <label className="field__label" htmlFor="sop-published-edit">
                        Isi untuk draf revisi baru
                      </label>
                      <textarea
                        id="sop-published-edit"
                        className="input textarea"
                        rows={6}
                        aria-describedby="sop-published-hint"
                        value={editBody}
                        disabled={busy || detailLoading}
                        onChange={(event) => {
                          setEditBody(event.target.value);
                          setActionError("");
                        }}
                      />
                      <span className="field__hint" id="sop-published-hint">
                        {editLength} / 20.000 karakter ·{" "}
                        {reviewDirty ? "akan membuat draf baru" : "sama dengan versi terbit"}
                      </span>
                    </div>
                    <Button
                      variant="subtle"
                      onClick={() => void handleSaveEdit()}
                      disabled={
                        busy ||
                        detailLoading ||
                        !reviewDirty ||
                        editBody.trim() === "" ||
                        editLength > 20000
                      }
                    >
                      {busyAction === "edit"
                        ? "Membuat draf baru..."
                        : "Simpan sebagai draf revisi baru"}
                    </Button>
                  </section>
                ) : null}

                {selectedDraft.status === "rejected" ? (
                  <p className="notice" role="status">
                    Draf ini sudah ditolak dan tidak dapat dikirim atau diterbitkan. Panduan
                    terbit tidak berubah.
                  </p>
                ) : null}

                {rejectableStatuses.includes(selectedDraft.status) ? (
                  <section className="sop-section sop-danger" aria-labelledby="sop-reject-title">
                    <h3 id="sop-reject-title" className="sop-subhead__title">
                      Tolak draf
                    </h3>
                    {selectedDraft.status === "generating" ? (
                      <p className="hint">
                        Menolak draf generating tidak menarik kembali data yang mungkin sudah
                        dikirim ke provider.
                      </p>
                    ) : null}
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={confirmReject}
                        disabled={busy || detailLoading}
                        onChange={(event) => setConfirmReject(event.target.checked)}
                      />
                      <span>
                        Saya yakin menolak draf #{selectedDraft.id} revisi{" "}
                        {selectedDraft.revision}. Panduan terbit tidak akan berubah.
                      </span>
                    </label>
                    <Button
                      variant="subtle"
                      onClick={() => void handleReject()}
                      disabled={!confirmReject || busy || detailLoading}
                    >
                      {busyAction === "reject" ? "Menolak draf..." : "Tolak draf"}
                    </Button>
                  </section>
                ) : null}

                {selectedDraft.status === "review" ? (
                  <section className="sop-section" aria-labelledby="sop-publish-title">
                    <h3 id="sop-publish-title" className="sop-subhead__title">
                      Terbitkan panduan
                    </h3>
                    <p className="hint">
                      Penerbitan berlaku untuk{" "}
                      {selectedDraft.page === "tables" ? "Meja" : "Pembayaran"} peran{" "}
                      {roleLabel(selectedDraft.role)} dan menggantikan versi terbit secara
                      manual. Jika versi panduan sudah berubah, server menolak dan Anda perlu
                      membuat draf baru.
                    </p>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={confirmPublish}
                        disabled={busy || detailLoading || reviewDirty}
                        onChange={(event) => setConfirmPublish(event.target.checked)}
                      />
                      <span>
                        Saya sudah meninjau sumber dan isi tersimpan draf #{selectedDraft.id}{" "}
                        revisi {selectedDraft.revision}, dan yakin menerbitkannya sebagai
                        panduan baru.
                      </span>
                    </label>
                    <Button
                      onClick={() => void handlePublish()}
                      disabled={
                        !confirmPublish ||
                        busy ||
                        detailLoading ||
                        reviewDirty ||
                        editBody !== selectedDraft.body ||
                        editBody.trim() === ""
                      }
                    >
                      {busyAction === "publish" ? "Menerbitkan..." : "Terbitkan panduan"}
                    </Button>
                  </section>
                ) : null}

                {selectedDraft.status === "preview" && selectedDraft.payload.length === 0 ? (
                  <p className="hint">
                    Draf ini tidak memiliki payload; buat pratinjau baru dari sumber SOP.
                  </p>
                ) : null}
              </>
            )}
          </Card>
        </div>
      </div>
    </Shell>
  );
}
