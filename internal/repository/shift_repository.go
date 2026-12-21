package repository

import (
	"context"
	"errors"
	"time"

	"github.com/shopspring/decimal"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"pos-api/internal/apperr"
	"pos-api/internal/model"
)

type ShiftRepository interface {
	Open(context.Context, uint64) (*model.Shift, error)
	Current(context.Context, uint64) (*model.Shift, error)
	Review(context.Context, uint64, uint64, decimal.Decimal, *int64) (*model.Shift, error)
}

type shiftRepository struct{ db *gorm.DB }

func NewShiftRepository(db *gorm.DB) ShiftRepository { return &shiftRepository{db} }

func (r *shiftRepository) Open(ctx context.Context, userID uint64) (*model.Shift, error) {
	s := &model.Shift{UserID: userID, Revision: 1, OpenedAt: time.Now()}
	err := r.db.WithContext(ctx).Create(s).Error
	return s, mapWriteError(err, "pengguna sudah memiliki shift terbuka", "shift")
}

func (r *shiftRepository) Current(ctx context.Context, userID uint64) (*model.Shift, error) {
	var s model.Shift
	err := r.db.WithContext(ctx).Where("user_id = ? AND closed_at IS NULL", userID).First(&s).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, apperr.NotFound("tidak ada shift terbuka")
	}
	if err != nil {
		return nil, err
	}
	return r.Review(ctx, s.ID, userID, decimal.Zero, nil)
}

// A nil revision previews only; close persists exactly the revision reviewed by the operator.
func (r *shiftRepository) Review(ctx context.Context, id, userID uint64, counted decimal.Decimal, revision *int64) (*model.Shift, error) {
	var s model.Shift
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id = ? AND user_id = ?", id, userID).First(&s).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return apperr.NotFound("shift tidak ditemukan")
		}
		if err != nil {
			return err
		}
		if s.ClosedAt != nil {
			if revision != nil && (*revision != s.Revision || !counted.Equal(s.CountedCash)) {
				return apperr.Conflict("shift sudah ditutup dengan konfirmasi berbeda")
			}
			return nil
		}
		if revision != nil && *revision != s.Revision {
			return apperr.Conflict("ringkasan berubah, tinjau pratinjau terbaru")
		}
		var totals struct {
			TransactionCount int64
			CashTotal        decimal.Decimal
		}
		if err := tx.Model(&model.Sale{}).
			Select("COUNT(*) AS transaction_count, COALESCE(SUM(sales.total) FILTER (WHERE payments.payment_method = 'cash'), 0) AS cash_total").
			Joins("JOIN payments ON payments.sale_id = sales.id").
			Where("sales.shift_id = ? AND sales.status = ?", s.ID, model.SaleStatusPaid).
			Scan(&totals).Error; err != nil {
			return err
		}
		s.TransactionCount, s.CashTotal = totals.TransactionCount, totals.CashTotal
		s.CountedCash, s.Difference = counted, counted.Sub(s.CashTotal)
		if revision == nil {
			return nil
		}
		now := time.Now()
		s.ClosedAt = &now
		return tx.Save(&s).Error
	})
	return &s, err
}
