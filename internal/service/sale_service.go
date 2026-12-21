package service

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/shopspring/decimal"

	"pos-api/internal/apperr"
	"pos-api/internal/dto"
	"pos-api/internal/model"
	"pos-api/internal/repository"
)

type SaleService struct {
	sales    repository.SaleRepository
	products repository.ProductRepository
}

func NewSaleService(sales repository.SaleRepository, products repository.ProductRepository) *SaleService {
	return &SaleService{sales: sales, products: products}
}

type checkoutProduct struct {
	quantity int
	note     *string
}

func (s *SaleService) Checkout(ctx context.Context, userID uint64, userName string, req dto.CheckoutRequest) (dto.SaleResponse, error) {
	if userID == 0 {
		return dto.SaleResponse{}, apperr.Unauthorized("sesi kasir tidak dikenal")
	}
	if len(req.Items) == 0 {
		return dto.SaleResponse{}, validationField("items", "pesanan harus berisi minimal satu produk")
	}
	if len(req.Items) > 50 {
		return dto.SaleResponse{}, validationField("items", "maksimal 50 baris per pesanan")
	}

	tableLabel, err := normalizeTableLabel(req.TableLabel)
	if err != nil {
		return dto.SaleResponse{}, err
	}

	requested := make(map[uint64]checkoutProduct, len(req.Items))
	ids := make([]uint64, 0, len(req.Items))
	for _, item := range req.Items {
		if item.ProductID == 0 {
			return dto.SaleResponse{}, validationField("items", "product_id wajib diisi")
		}
		if item.Quantity < 1 || item.Quantity > 999 {
			return dto.SaleResponse{}, validationField("items", "jumlah produk harus antara 1 dan 999")
		}
		if _, exists := requested[item.ProductID]; exists {
			return dto.SaleResponse{}, validationField("items", "produk yang sama tidak boleh dikirim dua kali")
		}

		note := strings.TrimSpace(item.Note)
		if utf8.RuneCountInString(note) > 200 {
			return dto.SaleResponse{}, validationField("items", "catatan maksimal 200 karakter")
		}
		var notePtr *string
		if note != "" {
			notePtr = &note
		}

		requested[item.ProductID] = checkoutProduct{quantity: item.Quantity, note: notePtr}
		ids = append(ids, item.ProductID)
	}

	products, err := s.products.FindByIDs(ctx, ids)
	if err != nil {
		return dto.SaleResponse{}, err
	}
	byID := make(map[uint64]model.Product, len(products))
	for _, product := range products {
		byID[product.ID] = product
	}

	items := make([]model.SaleItem, 0, len(ids))
	total := decimal.Zero
	for _, id := range ids {
		product, exists := byID[id]
		if !exists {
			return dto.SaleResponse{}, validationField("items", "ada produk yang tidak ditemukan")
		}
		if !product.IsActive {
			return dto.SaleResponse{}, validationField("items", fmt.Sprintf("produk %s sedang nonaktif", product.Name))
		}

		line := requested[id]
		subtotal := product.Price.Mul(decimal.NewFromInt(int64(line.quantity))).Round(2)
		total = total.Add(subtotal)
		items = append(items, model.SaleItem{
			ProductID:   product.ID,
			ProductName: product.Name,
			ProductSKU:  product.SKU,
			Quantity:    line.quantity,
			UnitPrice:   product.Price,
			Subtotal:    subtotal,
			Note:        line.note,
		})
	}

	// Total juga dibatasi lebar kolom numeric(12,2), supaya kombinasi jumlah
	// item yang ekstrem ditolak sebagai validasi, bukan error database.
	if !total.LessThan(decimal.NewFromInt(maxPrice)) {
		return dto.SaleResponse{}, validationField("items", "total transaksi terlalu besar")
	}

	paid, err := parseCheckoutAmount(req.PaidAmount)
	if err != nil {
		return dto.SaleResponse{}, err
	}
	if paid.LessThan(total) {
		return dto.SaleResponse{}, apperr.Validation(
			"validasi gagal",
			apperr.Field{Field: "paid_amount", Message: "uang diterima kurang dari total transaksi"},
		)
	}

	now := time.Now()
	sequence, err := s.sales.NextInvoiceSequence(ctx)
	if err != nil {
		return dto.SaleResponse{}, err
	}

	sale := &model.Sale{
		UserID:        userID,
		InvoiceNumber: fmt.Sprintf("INV-%s-%06d", now.Format("20060102"), sequence),
		TableLabel:    tableLabel,
		Total:         total,
		Status:        model.SaleStatusPaid,
		Items:         items,
		Payment: &model.Payment{
			PaymentMethod: model.PaymentMethodCash,
			AmountPaid:    paid,
			ChangeAmount:  paid.Sub(total).Round(2),
			PaidAt:        now,
		},
		CreatedAt: now,
		UpdatedAt: now,
	}

	detail := fmt.Sprintf(
		`{"invoice_number":%q,"total":%q,"item_count":%d}`,
		sale.InvoiceNumber, total.StringFixed(2), len(items),
	)
	log := &model.AuditLog{
		UserID: &userID,
		Action: "sale.created",
		Entity: "sale",
		Detail: &detail,
	}

	if err := s.sales.Create(ctx, sale, log); err != nil {
		return dto.SaleResponse{}, err
	}

	sale.User = &model.User{ID: userID, Name: userName}
	return dto.NewSaleResponse(sale), nil
}

func (s *SaleService) Get(ctx context.Context, id uint64) (dto.SaleDetailResponse, error) {
	sale, err := s.sales.FindByID(ctx, id)
	if err != nil {
		return dto.SaleDetailResponse{}, err
	}

	logs, err := s.sales.LogsForSale(ctx, id)
	if err != nil {
		return dto.SaleDetailResponse{}, err
	}

	entries := make([]dto.AuditLogResponse, 0, len(logs))
	for i := range logs {
		entries = append(entries, dto.NewAuditLogResponse(&logs[i]))
	}

	return dto.SaleDetailResponse{
		SaleResponse: dto.NewSaleResponse(sale),
		Logs:         entries,
	}, nil
}

func (s *SaleService) List(ctx context.Context, filter dto.SaleFilter) (dto.Page[dto.SaleResponse], error) {
	filter.Normalize()

	dateFrom, err := parseFilterDate(filter.DateFrom, "date_from")
	if err != nil {
		return dto.Page[dto.SaleResponse]{}, err
	}
	dateTo, err := parseFilterDate(filter.DateTo, "date_to")
	if err != nil {
		return dto.Page[dto.SaleResponse]{}, err
	}
	if dateFrom != nil && dateTo != nil {
		end := dateTo.AddDate(0, 0, 1)
		if end.Before(*dateFrom) || end.Equal(*dateFrom) {
			return dto.Page[dto.SaleResponse]{}, apperr.Validation(
				"validasi gagal",
				apperr.Field{Field: "date_to", Message: "tanggal akhir tidak boleh sebelum tanggal awal"},
			)
		}
	}

	var dateToExclusive *time.Time
	if dateTo != nil {
		end := dateTo.AddDate(0, 0, 1)
		dateToExclusive = &end
	}

	sales, total, err := s.sales.List(ctx, repository.SaleFilter{
		Search:   strings.TrimSpace(filter.Search),
		DateFrom: dateFrom,
		DateTo:   dateToExclusive,
		Status:   filter.Status,
		Page:     filter.Page,
		Limit:    filter.Limit,
	})
	if err != nil {
		return dto.Page[dto.SaleResponse]{}, err
	}

	items := make([]dto.SaleResponse, 0, len(sales))
	for i := range sales {
		items = append(items, dto.NewSaleResponse(&sales[i]))
	}

	return dto.Page[dto.SaleResponse]{
		Items: items,
		Meta:  dto.NewPageMeta(filter.PageQuery, total),
	}, nil
}

// Summary menghitung angka dashboard dari penjualan sungguhan. Perhitungan
// per hari dilakukan di Go memakai zona waktu server, bukan zona waktu
// session PostgreSQL yang bisa berbeda.
func (s *SaleService) Summary(ctx context.Context, days int) (dto.SummaryResponse, error) {
	if days < 1 {
		days = 7
	}
	if days > 30 {
		days = 30
	}

	now := time.Now()
	today := startOfDay(now)
	from := today.AddDate(0, 0, -(days - 1))

	sales, err := s.sales.ListSince(ctx, from)
	if err != nil {
		return dto.SummaryResponse{}, err
	}

	type bucket struct {
		total  decimal.Decimal
		orders int64
	}
	buckets := make(map[string]bucket, days)
	for i := 0; i < days; i++ {
		buckets[today.AddDate(0, 0, -i).Format("2006-01-02")] = bucket{}
	}
	for _, sale := range sales {
		key := sale.CreatedAt.In(time.Local).Format("2006-01-02")
		entry, exists := buckets[key]
		if !exists {
			continue
		}
		entry.total = entry.total.Add(sale.Total)
		entry.orders++
		buckets[key] = entry
	}

	daily := make([]dto.DailySummary, 0, days)
	for i := days - 1; i >= 0; i-- {
		key := today.AddDate(0, 0, -i).Format("2006-01-02")
		entry := buckets[key]
		daily = append(daily, dto.DailySummary{
			Date:   key,
			Total:  dto.NewMoney(entry.total),
			Orders: entry.orders,
		})
	}

	todayKey := today.Format("2006-01-02")
	todayEntry := buckets[todayKey]

	popularRows, err := s.sales.PopularSince(ctx, from, 5)
	if err != nil {
		return dto.SummaryResponse{}, err
	}
	popular := make([]dto.PopularProduct, 0, len(popularRows))
	for _, row := range popularRows {
		popular = append(popular, dto.PopularProduct{
			ProductID: row.ProductID,
			Name:      row.Name,
			Quantity:  row.Quantity,
		})
	}

	recentSales, _, err := s.sales.List(ctx, repository.SaleFilter{Page: 1, Limit: 5})
	if err != nil {
		return dto.SummaryResponse{}, err
	}
	recent := make([]dto.SaleResponse, 0, len(recentSales))
	for i := range recentSales {
		recent = append(recent, dto.NewSaleResponse(&recentSales[i]))
	}

	activeProducts, err := s.products.CountActive(ctx)
	if err != nil {
		return dto.SummaryResponse{}, err
	}

	average := decimal.Zero
	if todayEntry.orders > 0 {
		average = todayEntry.total.Div(decimal.NewFromInt(todayEntry.orders)).Round(2)
	}

	return dto.SummaryResponse{
		Days:           daily,
		TodayTotal:     dto.NewMoney(todayEntry.total),
		TodayOrders:    todayEntry.orders,
		TodayAverage:   dto.NewMoney(average),
		Popular:        popular,
		Recent:         recent,
		ActiveProducts: activeProducts,
	}, nil
}

func normalizeTableLabel(raw string) (*string, error) {
	label := strings.TrimSpace(raw)
	if utf8.RuneCountInString(label) > 40 {
		return nil, validationField("table_label", "nama meja maksimal 40 karakter")
	}
	if label == "" {
		return nil, nil
	}
	return &label, nil
}

func parseCheckoutAmount(amount *dto.Money) (decimal.Decimal, error) {
	if amount == nil {
		return decimal.Zero, validationField("paid_amount", "uang diterima wajib diisi")
	}
	if amount.Err() != nil {
		return decimal.Zero, validationField("paid_amount", "uang diterima harus berupa angka")
	}

	if amount.IsNegative() {
		return decimal.Zero, validationField("paid_amount", "uang diterima tidak boleh negatif")
	}
	value := amount.Decimal().Round(2)
	if !value.LessThan(decimal.NewFromInt(maxPrice)) {
		return decimal.Zero, validationField("paid_amount", "uang diterima terlalu besar")
	}
	return value, nil
}

func parseFilterDate(raw, field string) (*time.Time, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, nil
	}

	parsed, err := time.ParseInLocation("2006-01-02", raw, time.Local)
	if err != nil {
		return nil, apperr.Validation(
			"validasi gagal",
			apperr.Field{Field: field, Message: "tanggal harus berformat YYYY-MM-DD"},
		)
	}
	return &parsed, nil
}

func startOfDay(value time.Time) time.Time {
	return time.Date(value.Year(), value.Month(), value.Day(), 0, 0, 0, 0, time.Local)
}

func validationField(field, message string) error {
	return apperr.Validation("validasi gagal", apperr.Field{Field: field, Message: message})
}
