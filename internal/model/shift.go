package model

import (
	"time"

	"github.com/shopspring/decimal"
)

type Shift struct {
	ID               uint64 `gorm:"primaryKey"`
	UserID           uint64
	Revision         int64
	OpenedAt         time.Time
	ClosedAt         *time.Time
	TransactionCount int64
	CashTotal        decimal.Decimal
	CountedCash      decimal.Decimal
	Difference       decimal.Decimal
}
