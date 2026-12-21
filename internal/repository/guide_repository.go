package repository

import (
	"context"
	"errors"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"pos-api/internal/apperr"
	"pos-api/internal/model"
)

type GuideRepository interface {
	Guide(context.Context, string, string) (*model.Guide, error)
	CreateSource(context.Context, *model.SOPSource) error
	Sources(context.Context, []uint64) ([]model.SOPSource, error)
	CreateDraft(context.Context, *model.SOPDraft) error
	Draft(context.Context, uint64) (*model.SOPDraft, error)
	Drafts(context.Context) ([]model.SOPDraft, error)
	Change(context.Context, uint64, int64, func(*model.SOPDraft) error) (*model.SOPDraft, error)
	Publish(context.Context, uint64, int64, uint64) (*model.Guide, error)
}
type guideRepository struct{ db *gorm.DB }

func NewGuideRepository(db *gorm.DB) GuideRepository { return &guideRepository{db} }

func guideReadError(err error) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return apperr.NotFound("panduan atau draf tidak ditemukan")
	}
	return err
}
func (r *guideRepository) Guide(ctx context.Context, page, role string) (*model.Guide, error) {
	var g model.Guide
	err := r.db.WithContext(ctx).Where("page = ? AND role = ?", page, role).First(&g).Error
	return &g, guideReadError(err)
}
func (r *guideRepository) CreateSource(ctx context.Context, s *model.SOPSource) error {
	return r.db.WithContext(ctx).Create(s).Error
}
func (r *guideRepository) Sources(ctx context.Context, ids []uint64) ([]model.SOPSource, error) {
	result := make([]model.SOPSource, 0)
	q := r.db.WithContext(ctx).Order("id DESC").Limit(100)
	if ids != nil {
		q = q.Where("id IN ?", ids)
	}
	err := q.Find(&result).Error
	return result, err
}
func (r *guideRepository) CreateDraft(ctx context.Context, d *model.SOPDraft) error {
	return r.db.WithContext(ctx).Create(d).Error
}
func (r *guideRepository) Draft(ctx context.Context, id uint64) (*model.SOPDraft, error) {
	var d model.SOPDraft
	err := r.db.WithContext(ctx).First(&d, id).Error
	return &d, guideReadError(err)
}
func (r *guideRepository) Drafts(ctx context.Context) ([]model.SOPDraft, error) {
	result := make([]model.SOPDraft, 0)
	err := r.db.WithContext(ctx).Order("id DESC").Limit(100).Find(&result).Error
	return result, err
}
func (r *guideRepository) Change(ctx context.Context, id uint64, revision int64, change func(*model.SOPDraft) error) (*model.SOPDraft, error) {
	var d model.SOPDraft
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&d, id).Error; err != nil {
			return guideReadError(err)
		}
		if d.Revision != revision {
			return apperr.Conflict("draf berubah, muat ulang sebelum konfirmasi")
		}
		if err := change(&d); err != nil {
			return err
		}
		d.Revision++
		return tx.Save(&d).Error
	})
	return &d, err
}
func (r *guideRepository) Publish(ctx context.Context, id uint64, revision int64, actor uint64) (*model.Guide, error) {
	var g model.Guide
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var d model.SOPDraft
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&d, id).Error; err != nil {
			return guideReadError(err)
		}
		if d.Status != "review" || d.Revision != revision {
			return apperr.Conflict("hanya draf tinjauan terbaru yang dapat diterbitkan")
		}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("page = ? AND role = ?", d.Page, d.Role).First(&g).Error; err != nil {
			return err
		}
		if g.Version != d.BaseVersion {
			return apperr.Conflict("panduan terbit berubah, buat draf baru dari versi terbaru")
		}
		g.Body, g.DraftID, g.Version = d.Body, &d.ID, g.Version+1
		if err := tx.Save(&g).Error; err != nil {
			return err
		}
		d.Status, d.PublishedBy, d.Revision = "published", &actor, d.Revision+1
		return tx.Save(&d).Error
	})
	return &g, err
}
