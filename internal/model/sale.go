package model

import (
	"time"

	"github.com/shopspring/decimal"
)

const (
	SaleStatusPaid = "paid"
	SaleStatusVoid = "void"

	PaymentMethodCash = "cash"
)

type Sale struct {
	ID            uint64          `gorm:"primaryKey" json:"id"`
	ShiftID       *uint64         `json:"shift_id"`
	UserID        uint64          `json:"user_id"`
	User          *User           `gorm:"foreignKey:UserID" json:"user,omitempty"`
	InvoiceNumber string          `gorm:"column:invoice_number" json:"invoice_number"`
	TableLabel    *string         `json:"table_label"`
	Total         decimal.Decimal `gorm:"type:numeric(12,2)" json:"total"`
	Status        string          `json:"status"`
	Items         []SaleItem      `gorm:"foreignKey:SaleID" json:"items,omitempty"`
	Payment       *Payment        `gorm:"foreignKey:SaleID" json:"payment,omitempty"`
	CreatedAt     time.Time       `json:"created_at"`
	UpdatedAt     time.Time       `json:"updated_at"`
}

func (Sale) TableName() string {
	return "sales"
}

type SaleItem struct {
	ID          uint64          `gorm:"primaryKey" json:"id"`
	SaleID      uint64          `json:"sale_id"`
	ProductID   uint64          `json:"product_id"`
	ProductName string          `json:"product_name"`
	ProductSKU  string          `json:"product_sku"`
	Quantity    int             `json:"quantity"`
	UnitPrice   decimal.Decimal `gorm:"type:numeric(12,2)" json:"unit_price"`
	Subtotal    decimal.Decimal `gorm:"type:numeric(12,2)" json:"subtotal"`
	Note        *string         `json:"note"`
	CreatedAt   time.Time       `json:"created_at"`
}

func (SaleItem) TableName() string {
	return "sale_items"
}

type Payment struct {
	ID            uint64          `gorm:"primaryKey" json:"id"`
	SaleID        uint64          `json:"sale_id"`
	PaymentMethod string          `json:"payment_method"`
	AmountPaid    decimal.Decimal `gorm:"type:numeric(12,2)" json:"amount_paid"`
	ChangeAmount  decimal.Decimal `gorm:"type:numeric(12,2)" json:"change_amount"`
	PaidAt        time.Time       `json:"paid_at"`
}

func (Payment) TableName() string {
	return "payments"
}

type AuditLog struct {
	ID        uint64    `gorm:"primaryKey" json:"id"`
	UserID    *uint64   `json:"user_id"`
	User      *User     `gorm:"foreignKey:UserID" json:"user,omitempty"`
	Action    string    `json:"action"`
	Entity    string    `json:"entity"`
	EntityID  *uint64   `json:"entity_id"`
	Detail    *string   `json:"detail"`
	CreatedAt time.Time `json:"created_at"`
}

func (AuditLog) TableName() string {
	return "audit_logs"
}
