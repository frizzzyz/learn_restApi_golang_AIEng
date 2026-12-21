package service_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"pos-api/internal/apperr"
	"pos-api/internal/dto"
	"pos-api/internal/model"
	"pos-api/internal/repository"
	"pos-api/internal/service"
	"pos-api/internal/sop"
)

type guideMemory struct {
	repository.GuideRepository
	draft   model.SOPDraft
	live    model.Guide
	sources []model.SOPSource
	created []model.SOPDraft
	source  *model.SOPSource
}

func (m *guideMemory) Guide(context.Context, string, string) (*model.Guide, error) {
	v := m.live
	return &v, nil
}
func (m *guideMemory) Sources(context.Context, []uint64) ([]model.SOPSource, error) {
	return m.sources, nil
}
func (m *guideMemory) Draft(context.Context, uint64) (*model.SOPDraft, error) {
	v := m.draft
	return &v, nil
}
func (m *guideMemory) CreateDraft(_ context.Context, d *model.SOPDraft) error {
	m.created = append(m.created, *d)
	return nil
}
func (m *guideMemory) CreateSource(_ context.Context, source *model.SOPSource) error {
	m.source = source
	return nil
}
func (m *guideMemory) Change(_ context.Context, _ uint64, revision int64, fn func(*model.SOPDraft) error) (*model.SOPDraft, error) {
	if revision != m.draft.Revision {
		return nil, apperr.Conflict("revision")
	}
	next := m.draft
	if err := fn(&next); err != nil {
		return nil, err
	}
	next.Revision++
	m.draft = next
	return &next, nil
}

type fakeSOPProvider struct {
	calls   int
	payload string
	fail    bool
}

func (p *fakeSOPProvider) Generate(_ context.Context, payload string) (string, error) {
	p.calls++
	p.payload = payload
	if p.fail {
		return "", errors.New("synthetic provider failure with secret-like detail")
	}
	return "Periksa pesanan dan konfirmasi pembayaran.", nil
}
func sopFixture() (*guideMemory, *fakeSOPProvider, *service.GuideService) {
	m := &guideMemory{
		draft: model.SOPDraft{ID: 1, Page: "payment", Role: "cashier", Status: "preview", Revision: 1, Payload: sop.Payload([]string{"Periksa pesanan."})},
		live:  model.Guide{Page: "payment", Role: "cashier", Version: 1, Body: "Panduan terbit lama."},
	}
	p := &fakeSOPProvider{}
	return m, p, service.NewGuideService(m, p)
}

func TestSOPRequiresExactReviewedPayloadAndExplicitConsent(t *testing.T) {
	m, p, svc := sopFixture()
	for _, req := range []dto.SOPGenerateRequest{
		{Revision: 1, ReviewedPayload: m.draft.Payload, SOPOnly: true},
		{Revision: 1, ReviewedPayload: m.draft.Payload, ConfirmSend: true},
		{Revision: 1, ReviewedPayload: "changed", ConfirmSend: true, SOPOnly: true},
		{Revision: 2, ReviewedPayload: m.draft.Payload, ConfirmSend: true, SOPOnly: true},
	} {
		if _, err := svc.Generate(context.Background(), 1, req); err == nil {
			t.Fatal("invalid confirmation accepted")
		}
	}
	if p.calls != 0 || m.draft.Status != "preview" {
		t.Fatal("unconfirmed material sent")
	}
	req := dto.SOPGenerateRequest{Revision: 1, ReviewedPayload: m.draft.Payload, ConfirmSend: true, SOPOnly: true}
	d, err := svc.Generate(context.Background(), 1, req)
	if err != nil || d.Status != "review" || p.calls != 1 || p.payload != req.ReviewedPayload {
		t.Fatalf("%+v %v", d, err)
	}
	if m.live.Body != "Panduan terbit lama." {
		t.Fatal("generation changed live guide")
	}
	if _, err := svc.Generate(context.Background(), 1, req); err == nil || p.calls != 1 {
		t.Fatal("generation retried")
	}
}

func TestSOPFailureAndRejectionKeepLiveGuide(t *testing.T) {
	m, p, svc := sopFixture()
	p.fail = true
	_, err := svc.Generate(context.Background(), 1, dto.SOPGenerateRequest{Revision: 1, ReviewedPayload: m.draft.Payload, ConfirmSend: true, SOPOnly: true})
	if err == nil || m.draft.Status != "failed" || p.calls != 1 {
		t.Fatal("failure not recorded")
	}
	if err.Error() == "synthetic provider failure with secret-like detail" {
		t.Fatal("provider detail leaked")
	}
	d, err := svc.Reject(context.Background(), 1, dto.SOPActionRequest{Revision: m.draft.Revision, Confirm: true})
	if err != nil || d.Status != "rejected" || m.live.Version != 1 {
		t.Fatal("rejection changed publication")
	}
}

func TestSOPPublishedEditCreatesSeparateDraft(t *testing.T) {
	m, _, svc := sopFixture()
	m.draft.Status, m.draft.Body = "published", m.live.Body
	m.live.DraftID = &m.draft.ID
	d, err := svc.Edit(context.Background(), 1, 7, dto.SOPEditRequest{Revision: 1, Body: "Panduan baru."})
	if err != nil || d.Status != "review" || len(m.created) != 1 || d.CreatedBy != 7 || d.BaseVersion != 1 {
		t.Fatalf("%+v %v", d, err)
	}
	if m.draft.Status != "published" || m.live.Body != "Panduan terbit lama." {
		t.Fatal("live draft overwritten")
	}
	replacementID := uint64(2)
	m.live.DraftID = &replacementID
	if _, err := svc.Edit(context.Background(), 1, 7, dto.SOPEditRequest{Revision: 1, Body: "Teks lama."}); err == nil {
		t.Fatal("editing superseded publication must require latest version")
	}
}

func TestSOPSourceIDsMustExistAndBeUnique(t *testing.T) {
	m, p, svc := sopFixture()
	m.sources = []model.SOPSource{{ID: 1, Text: "Periksa pesanan."}}
	for _, ids := range [][]uint64{nil, {0}, {1, 1}, {1, 2}} {
		_, err := svc.Preview(context.Background(), 7, dto.SOPPreviewRequest{Page: "payment", Role: "cashier", SourceIDs: ids})
		if err == nil {
			t.Fatalf("accepted %v", ids)
		}
	}
	d, err := svc.Preview(context.Background(), 7, dto.SOPPreviewRequest{Page: "payment", Role: "cashier", SourceIDs: []uint64{1}})
	if err != nil || d.Status != "preview" || p.calls != 0 {
		t.Fatalf("%+v %v", d, err)
	}
}

func TestSOPSourceSanitizedBeforePersistence(t *testing.T) {
	m, p, svc := sopFixture()
	for _, req := range []dto.SOPSourceRequest{
		{Text: "Periksa pesanan."},
		{Text: "password=synthetic-only", SOPOnly: true},
	} {
		if _, err := svc.CreateSource(context.Background(), 7, req); err == nil || m.source != nil {
			t.Fatal("unapproved or credential-like source stored")
		}
	}
	_, err := svc.CreateSource(context.Background(), 7, dto.SOPSourceRequest{
		Text: "Kontak SOP sintetis sample@example.test, nama contoh.", Redact: []string{"nama contoh"}, SOPOnly: true,
	})
	if err != nil || m.source == nil || strings.Contains(m.source.Text, "@") || strings.Contains(m.source.Text, "nama contoh") || p.calls != 0 {
		t.Fatal("source was not sanitized locally before storage")
	}
}

func TestContextualGuideUsesRoleAndDoesNotNeedProvider(t *testing.T) {
	m, p, svc := sopFixture()
	m.live.Version = 0
	for _, role := range []string{"owner", "admin", "cashier"} {
		guide, err := svc.Guide(context.Background(), "tables", role)
		if err != nil || guide.Body == "" {
			t.Fatalf("missing guide for %s: %v", role, err)
		}
		if role == "cashier" && !strings.Contains(guide.Body, "Hanya owner atau admin") {
			t.Fatal("cashier guide omits role restriction")
		}
	}
	if _, err := svc.Guide(context.Background(), "reports", "cashier"); err == nil {
		t.Fatal("unsupported page accepted")
	}
	if p.calls != 0 {
		t.Fatal("reading guides called cloud provider")
	}
	if _, err := svc.Publish(context.Background(), 1, 7, dto.SOPActionRequest{Revision: 1}); err == nil {
		t.Fatal("publication without confirmation")
	}
}
