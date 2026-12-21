package service

import (
	"context"

	"github.com/shopspring/decimal"

	"pos-api/internal/apperr"
	"pos-api/internal/dto"
	"pos-api/internal/repository"
)

type ShiftService struct{ shifts repository.ShiftRepository }

func NewShiftService(shifts repository.ShiftRepository) *ShiftService { return &ShiftService{shifts} }

func (s *ShiftService) Open(ctx context.Context, userID uint64) (dto.ShiftResponse, error) {
	v, err := s.shifts.Open(ctx, userID)
	if err != nil {
		return dto.ShiftResponse{}, err
	}
	return dto.NewShiftResponse(v), nil
}
func (s *ShiftService) Current(ctx context.Context, userID uint64) (dto.ShiftResponse, error) {
	v, err := s.shifts.Current(ctx, userID)
	if err != nil {
		return dto.ShiftResponse{}, err
	}
	return dto.NewShiftResponse(v), nil
}
func (s *ShiftService) Review(ctx context.Context, id, userID uint64, amount *dto.Money, revision *int64, confirm bool) (dto.ShiftResponse, error) {
	if amount == nil || amount.Err() != nil || amount.IsNegative() ||
		amount.Decimal().Exponent() < -2 || amount.Decimal().Exponent() > 18 ||
		!amount.Decimal().LessThan(decimal.New(1, 18)) {
		return dto.ShiftResponse{}, validationField("counted_cash", "isi nominal nonnegatif maksimal dua desimal dan kurang dari 10^18")
	}
	if revision != nil && (!confirm || *revision < 1) {
		return dto.ShiftResponse{}, apperr.Validation("konfirmasi dan revision pratinjau wajib diisi")
	}
	v, err := s.shifts.Review(ctx, id, userID, amount.Decimal(), revision)
	if err != nil {
		return dto.ShiftResponse{}, err
	}
	return dto.NewShiftResponse(v), nil
}
