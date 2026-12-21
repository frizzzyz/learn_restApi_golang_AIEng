package service

import (
	"context"
	"strings"
	"time"
	"unicode/utf8"

	"pos-api/internal/apperr"
	"pos-api/internal/dto"
	"pos-api/internal/model"
	"pos-api/internal/repository"
	"pos-api/internal/sop"
)

type GuideService struct {
	guides   repository.GuideRepository
	provider sop.Provider
}

func NewGuideService(guides repository.GuideRepository, provider sop.Provider) *GuideService {
	return &GuideService{guides, provider}
}
func validGuide(page, role string) bool {
	return (page == "tables" || page == "payment") &&
		(role == model.RoleOwner || role == model.RoleAdmin || role == model.RoleCashier)
}
func (s *GuideService) Guide(ctx context.Context, page, role string) (*model.Guide, error) {
	if !validGuide(page, role) {
		return nil, apperr.Validation("halaman atau peran tidak valid")
	}
	g, err := s.guides.Guide(ctx, page, role)
	if err != nil {
		return nil, err
	}
	if g.Version == 0 {
		g.Body = defaultGuide(page, role)
	}
	return g, nil
}
func defaultGuide(page, role string) string {
	if page == "payment" {
		return "Buka shift sebelum checkout. Periksa pesanan dan jumlah tunai. Jika uang kurang, minta kekurangannya. Jika mencukupi, periksa kembalian lalu konfirmasi pembayaran. Server menghitung ulang total. Checkout tidak mengubah status meja."
	}
	if role == model.RoleCashier {
		return "Periksa status meja sebelum memilih meja pesanan. Hanya owner atau admin dapat mengubah status meja. Hubungi mereka jika perlu perubahan. Checkout tidak mengubah status meja."
	}
	return "Periksa kondisi meja. Pilih status baru lalu konfirmasi perubahan melalui kontrol status meja. Checkout tidak mengubah status meja."
}
func (s *GuideService) CreateSource(ctx context.Context, actor uint64, req dto.SOPSourceRequest) (*model.SOPSource, error) {
	if !req.SOPOnly {
		return nil, apperr.Validation("hanya materi SOP tanpa data pelanggan, transaksi, laporan, atau kredensial yang diizinkan")
	}
	text, err := sop.Mask(req.Text, req.Redact)
	if err != nil {
		return nil, apperr.Validation(err.Error())
	}
	if utf8.RuneCountInString(text) > 20000 {
		return nil, validationField("text", "teks maksimal 20000 karakter setelah masking")
	}
	source := &model.SOPSource{Text: text, CreatedBy: actor}
	if err := s.guides.CreateSource(ctx, source); err != nil {
		return nil, err
	}
	return source, nil
}
func (s *GuideService) Sources(ctx context.Context) ([]model.SOPSource, error) {
	return s.guides.Sources(ctx, nil)
}
func (s *GuideService) Drafts(ctx context.Context) ([]model.SOPDraft, error) {
	return s.guides.Drafts(ctx)
}
func (s *GuideService) Draft(ctx context.Context, id uint64) (*model.SOPDraft, error) {
	return s.guides.Draft(ctx, id)
}

func (s *GuideService) Preview(ctx context.Context, actor uint64, req dto.SOPPreviewRequest) (*model.SOPDraft, error) {
	if !validGuide(req.Page, req.Role) || len(req.SourceIDs) == 0 || len(req.SourceIDs) > 10 {
		return nil, apperr.Validation("pilih halaman, peran, dan 1 sampai 10 sumber SOP")
	}
	seen := make(map[uint64]bool)
	for _, id := range req.SourceIDs {
		if id == 0 || seen[id] {
			return nil, validationField("source_ids", "ID sumber harus unik dan positif")
		}
		seen[id] = true
	}
	sources, err := s.guides.Sources(ctx, req.SourceIDs)
	if err != nil {
		return nil, err
	}
	if len(sources) != len(req.SourceIDs) {
		return nil, validationField("source_ids", "sumber SOP tidak ditemukan")
	}
	byID := make(map[uint64]string)
	for _, source := range sources {
		byID[source.ID] = source.Text
	}
	texts := make([]string, 0, len(sources))
	size := 0
	for _, id := range req.SourceIDs {
		text, err := sop.Mask(byID[id], nil)
		if err != nil {
			return nil, apperr.Validation("sumber tidak lolos pemeriksaan lokal")
		}
		size += len(text)
		texts = append(texts, text)
	}
	if size > 80000 {
		return nil, apperr.Validation("gabungan sumber terlalu besar")
	}
	g, err := s.guides.Guide(ctx, req.Page, req.Role)
	if err != nil {
		return nil, err
	}
	d := &model.SOPDraft{Page: req.Page, Role: req.Role, SourceIDs: req.SourceIDs,
		Payload: sop.Payload(texts), Status: "preview", Revision: 1, BaseVersion: g.Version, CreatedBy: actor}
	if err := s.guides.CreateDraft(ctx, d); err != nil {
		return nil, err
	}
	return d, nil
}

func (s *GuideService) Generate(ctx context.Context, id uint64, req dto.SOPGenerateRequest) (*model.SOPDraft, error) {
	if !req.ConfirmSend || !req.SOPOnly {
		return nil, apperr.Validation("periksa materi SOP dan konfirmasi pengiriman terlebih dahulu")
	}
	d, err := s.guides.Change(ctx, id, req.Revision, func(d *model.SOPDraft) error {
		if d.Status != "preview" || d.Payload != req.ReviewedPayload {
			return apperr.Conflict("payload pratinjau berbeda atau sudah diproses")
		}
		d.Status = "generating"
		return nil
	})
	if err != nil {
		return nil, err
	}
	text, generationErr := s.provider.Generate(ctx, d.Payload)
	if generationErr == nil {
		text, generationErr = sop.Mask(text, nil)
		if utf8.RuneCountInString(text) > 20000 {
			generationErr = apperr.Validation("draf terlalu panjang")
		}
	}
	// Persist failure even when the caller disconnects; never retry a cloud request.
	saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	result, err := s.guides.Change(saveCtx, id, d.Revision, func(current *model.SOPDraft) error {
		if current.Status != "generating" {
			return apperr.Conflict("status draf berubah")
		}
		if generationErr != nil {
			current.Status = "failed"
		} else {
			current.Status, current.Body = "review", text
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if generationErr != nil {
		return nil, apperr.Conflict("pembuatan draf gagal; panduan terbit tetap tersedia. Buat pratinjau baru untuk mencoba kembali")
	}
	return result, nil
}
func (s *GuideService) Edit(ctx context.Context, id, actor uint64, req dto.SOPEditRequest) (*model.SOPDraft, error) {
	body, err := sop.Mask(req.Body, nil)
	if err != nil || strings.TrimSpace(body) == "" || utf8.RuneCountInString(body) > 20000 {
		return nil, apperr.Validation("isi draf tidak valid atau memuat kredensial")
	}
	d, err := s.guides.Draft(ctx, id)
	if err != nil {
		return nil, err
	}
	if d.Revision != req.Revision {
		return nil, apperr.Conflict("draf berubah, muat ulang")
	}
	if d.Status == "published" {
		g, err := s.guides.Guide(ctx, d.Page, d.Role)
		if err != nil {
			return nil, err
		}
		if g.DraftID == nil || *g.DraftID != d.ID {
			return nil, apperr.Conflict("versi terbit ini sudah digantikan, edit versi terbaru")
		}
		fork := &model.SOPDraft{Page: d.Page, Role: d.Role, SourceIDs: d.SourceIDs,
			Payload: d.Payload, Body: body, Status: "review", Revision: 1, BaseVersion: g.Version, CreatedBy: actor}
		if err := s.guides.CreateDraft(ctx, fork); err != nil {
			return nil, err
		}
		return fork, nil
	}
	return s.guides.Change(ctx, id, req.Revision, func(d *model.SOPDraft) error {
		if d.Status != "review" {
			return apperr.Conflict("hanya draf tinjauan yang dapat diedit")
		}
		d.Body = body
		return nil
	})
}
func (s *GuideService) Reject(ctx context.Context, id uint64, req dto.SOPActionRequest) (*model.SOPDraft, error) {
	if !req.Confirm {
		return nil, apperr.Validation("konfirmasi wajib diisi")
	}
	return s.guides.Change(ctx, id, req.Revision, func(d *model.SOPDraft) error {
		if d.Status == "published" || d.Status == "rejected" {
			return apperr.Conflict("draf tidak dapat ditolak")
		}
		d.Status = "rejected"
		return nil
	})
}
func (s *GuideService) Publish(ctx context.Context, id, actor uint64, req dto.SOPActionRequest) (*model.Guide, error) {
	if !req.Confirm {
		return nil, apperr.Validation("konfirmasi penerbitan wajib diisi")
	}
	return s.guides.Publish(ctx, id, req.Revision, actor)
}
