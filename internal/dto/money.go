package dto

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/shopspring/decimal"
)

var moneySyntax = regexp.MustCompile(`^-?[0-9]{1,20}(\.[0-9]{1,8})?$`)

// Money menerima angka JSON maupun string, lalu selalu mengirim balik string
// dua desimal. Uang tidak pernah diproses sebagai float.
type Money struct {
	amount decimal.Decimal
	err    error
}

func NewMoney(d decimal.Decimal) Money {
	if d.Exponent() < -8 || d.Exponent() > 20 || d.NumDigits() > 28 {
		return Money{err: fmt.Errorf("nilai uang di luar batas")}
	}
	return Money{amount: d}
}

func (m Money) Decimal() decimal.Decimal {
	return m.amount
}

func (m Money) Err() error {
	return m.err
}

func (m Money) IsNegative() bool {
	return m.amount.IsNegative()
}

func (m *Money) UnmarshalJSON(data []byte) error {
	m.amount = decimal.Zero
	m.err = nil
	if len(data) > 64 {
		m.err = fmt.Errorf("nilai uang di luar batas")
		return nil
	}
	raw := strings.TrimSpace(string(data))
	if strings.HasPrefix(raw, `"`) {
		if err := json.Unmarshal(data, &raw); err != nil {
			m.err = fmt.Errorf("nilai uang tidak valid")
			return nil
		}
	}
	if !moneySyntax.MatchString(raw) {
		m.err = fmt.Errorf("nilai uang tidak valid")
		return nil
	}

	value, err := decimal.NewFromString(raw)
	if err != nil {
		m.err = fmt.Errorf("nilai uang tidak valid")
		return nil
	}
	*m = NewMoney(value)
	return nil
}

func (m Money) MarshalJSON() ([]byte, error) {
	return json.Marshal(m.amount.StringFixed(2))
}
