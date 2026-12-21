package dto

import (
	"time"

	"pos-api/internal/model"
)

type CheckoutItem struct {
	ProductID uint64 `json:"product_id" binding:"required"`
	Quantity  int    `json:"quantity" binding:"required,gte=1,lte=999"`
	Note      string `json:"note" binding:"omitempty,max=200"`
}

type CheckoutRequest struct {
	TableLabel string         `json:"table_label" binding:"omitempty,max=40"`
	PaidAmount *Money         `json:"paid_amount" binding:"required"`
	Items      []CheckoutItem `json:"items" binding:"required,min=1,max=50,dive"`
}

type SaleItemResponse struct {
	ProductID uint64 `json:"product_id"`
	Name      string `json:"name"`
	SKU       string `json:"sku"`
	Quantity  int    `json:"quantity"`
	UnitPrice Money  `json:"unit_price"`
	Subtotal  Money  `json:"subtotal"`
	Note      string `json:"note"`
}

type PaymentResponse struct {
	Method       string    `json:"method"`
	AmountPaid   Money     `json:"amount_paid"`
	ChangeAmount Money     `json:"change_amount"`
	PaidAt       time.Time `json:"paid_at"`
}

type SaleResponse struct {
	ID            uint64             `json:"id"`
	ShiftID       *uint64            `json:"shift_id"`
	InvoiceNumber string             `json:"invoice_number"`
	Cashier       UserSummary        `json:"cashier"`
	TableLabel    string             `json:"table_label"`
	Status        string             `json:"status"`
	Total         Money              `json:"total"`
	ItemCount     int                `json:"item_count"`
	Items         []SaleItemResponse `json:"items,omitempty"`
	Payment       *PaymentResponse   `json:"payment,omitempty"`
	CreatedAt     time.Time          `json:"created_at"`
}

type UserSummary struct {
	ID   uint64 `json:"id"`
	Name string `json:"name"`
}

func NewSaleResponse(sale *model.Sale) SaleResponse {
	cashier := UserSummary{ID: sale.UserID}
	if sale.User != nil {
		cashier.Name = sale.User.Name
	}

	items := make([]SaleItemResponse, 0, len(sale.Items))
	itemCount := 0
	for _, item := range sale.Items {
		note := ""
		if item.Note != nil {
			note = *item.Note
		}
		items = append(items, SaleItemResponse{
			ProductID: item.ProductID,
			Name:      item.ProductName,
			SKU:       item.ProductSKU,
			Quantity:  item.Quantity,
			UnitPrice: NewMoney(item.UnitPrice),
			Subtotal:  NewMoney(item.Subtotal),
			Note:      note,
		})
		itemCount += item.Quantity
	}

	tableLabel := ""
	if sale.TableLabel != nil {
		tableLabel = *sale.TableLabel
	}

	response := SaleResponse{
		ID:            sale.ID,
		ShiftID:       sale.ShiftID,
		InvoiceNumber: sale.InvoiceNumber,
		Cashier:       cashier,
		TableLabel:    tableLabel,
		Status:        sale.Status,
		Total:         NewMoney(sale.Total),
		ItemCount:     itemCount,
		Items:         items,
		CreatedAt:     sale.CreatedAt,
	}

	if sale.Payment != nil {
		response.Payment = &PaymentResponse{
			Method:       sale.Payment.PaymentMethod,
			AmountPaid:   NewMoney(sale.Payment.AmountPaid),
			ChangeAmount: NewMoney(sale.Payment.ChangeAmount),
			PaidAt:       sale.Payment.PaidAt,
		}
	}
	return response
}

type SaleFilter struct {
	Search   string `form:"search" binding:"omitempty,max=40"`
	DateFrom string `form:"date_from" binding:"omitempty,len=10"`
	DateTo   string `form:"date_to" binding:"omitempty,len=10"`
	Status   string `form:"status" binding:"omitempty,oneof=paid void"`
	PageQuery
}

type DailySummary struct {
	Date   string `json:"date"`
	Total  Money  `json:"total"`
	Orders int64  `json:"orders"`
}

type PopularProduct struct {
	ProductID uint64 `json:"product_id"`
	Name      string `json:"name"`
	Quantity  int64  `json:"quantity"`
}

type SummaryResponse struct {
	Days           []DailySummary   `json:"days"`
	TodayTotal     Money            `json:"today_total"`
	TodayOrders    int64            `json:"today_orders"`
	TodayAverage   Money            `json:"today_average"`
	Popular        []PopularProduct `json:"popular"`
	Recent         []SaleResponse   `json:"recent"`
	ActiveProducts int64            `json:"active_products"`
}

type AuditLogResponse struct {
	Action    string    `json:"action"`
	Detail    string    `json:"detail"`
	CreatedAt time.Time `json:"created_at"`
}

type SaleDetailResponse struct {
	SaleResponse
	Logs []AuditLogResponse `json:"logs"`
}

func NewAuditLogResponse(log *model.AuditLog) AuditLogResponse {
	detail := ""
	if log.Detail != nil {
		detail = *log.Detail
	}
	return AuditLogResponse{Action: log.Action, Detail: detail, CreatedAt: log.CreatedAt}
}
