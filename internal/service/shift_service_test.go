package service_test

import (
	"context"
	"testing"

	"github.com/shopspring/decimal"

	"pos-api/internal/dto"
	"pos-api/internal/model"
	"pos-api/internal/repository"
	"pos-api/internal/service"
)

type shiftSpy struct {
	repository.ShiftRepository
	calls int
}

func (r *shiftSpy) Review(_ context.Context, id, user uint64, counted decimal.Decimal, _ *int64) (*model.Shift, error) {
	r.calls++
	return &model.Shift{ID: id, UserID: user, CountedCash: counted, CashTotal: decimal.RequireFromString("10.10"), Difference: counted.Sub(decimal.RequireFromString("10.10"))}, nil
}
func TestShiftCountedCashValidationAndExactDifference(t *testing.T) {
	r := &shiftSpy{}
	s := service.NewShiftService(r)
	for _, raw := range []string{`""`, `"null"`, `"oops"`, `"-1"`, `"1.001"`, `"1000000000000000000"`, `"1e-2000000000"`} {
		var amount dto.Money
		if err := amount.UnmarshalJSON([]byte(raw)); err != nil {
			t.Fatal(err)
		}
		if _, err := s.Review(context.Background(), 1, 2, &amount, nil, false); err == nil {
			t.Fatalf("accepted %s", raw)
		}
	}
	if r.calls != 0 {
		t.Fatal("invalid amount reached repository")
	}
	amount := dto.NewMoney(decimal.RequireFromString("10.11"))
	v, err := s.Review(context.Background(), 1, 2, &amount, nil, false)
	if err != nil || v.Difference.Decimal().StringFixed(2) != "0.01" {
		t.Fatalf("%+v %v", v, err)
	}
	revision := int64(1)
	if _, err := s.Review(context.Background(), 1, 2, &amount, &revision, false); err == nil {
		t.Fatal("close without confirmation")
	}
}
