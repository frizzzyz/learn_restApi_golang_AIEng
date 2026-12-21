package dto

import (
	"time"

	"pos-api/internal/model"
)

type ShiftPreviewRequest struct {
	CountedCash *Money `json:"counted_cash" binding:"required"`
}

type ShiftCloseRequest struct {
	CountedCash *Money `json:"counted_cash" binding:"required"`
	Revision    int64  `json:"revision" binding:"required,min=1"`
	Confirm     bool   `json:"confirm" binding:"required"`
}

type ShiftResponse struct {
	ID               uint64     `json:"id"`
	UserID           uint64     `json:"user_id"`
	Revision         int64      `json:"revision"`
	OpenedAt         time.Time  `json:"opened_at"`
	ClosedAt         *time.Time `json:"closed_at"`
	TransactionCount int64      `json:"transaction_count"`
	CashTotal        Money      `json:"cash_total"`
	CountedCash      Money      `json:"counted_cash"`
	Difference       Money      `json:"difference"`
}

func NewShiftResponse(s *model.Shift) ShiftResponse {
	return ShiftResponse{s.ID, s.UserID, s.Revision, s.OpenedAt, s.ClosedAt,
		s.TransactionCount, NewMoney(s.CashTotal), NewMoney(s.CountedCash), NewMoney(s.Difference)}
}
