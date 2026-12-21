package dto

import (
	"encoding/json"
	"testing"

	"github.com/shopspring/decimal"
)

func TestMoneyBoundedInput(t *testing.T) {
	for _, tc := range []struct{ raw, want string }{
		{`125.125`, "125.13"},
		{`"9999999999.99"`, "9999999999.99"},
		{`"0.00000001"`, "0.00"},
		{`"-0.01"`, "-0.01"},
	} {
		var amount Money
		if err := json.Unmarshal([]byte(tc.raw), &amount); err != nil || amount.Err() != nil {
			t.Fatalf("%s: %v / %v", tc.raw, err, amount.Err())
		}
		if got := amount.Decimal().Round(2).StringFixed(2); got != tc.want {
			t.Errorf("%s: got %s, want %s", tc.raw, got, tc.want)
		}
	}
	for _, raw := range []string{`"1e3"`, `1e3`, `"1.123456789"`, `"123456789012345678901"`, `" 12 "`, `true`, `null`, `""`} {
		value := NewMoney(decimal.NewFromInt(10))
		if err := json.Unmarshal([]byte(raw), &value); err != nil {
			t.Fatal(err)
		}
		if value.Err() == nil || !value.Decimal().IsZero() {
			t.Errorf("%s: invalid input retained an amount", raw)
		}
	}
}

func TestNewMoneyBoundsScale(t *testing.T) {
	for _, scale := range []int32{-9, 21} {
		m := NewMoney(decimal.New(1, scale))
		if m.Err() == nil {
			t.Errorf("scale %d accepted", scale)
		}
	}
}
