package repository

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"pos-api/internal/apperr"
	"pos-api/internal/model"
)

type SaleFilter struct {
	Search   string
	DateFrom *time.Time
	DateTo   *time.Time
	Status   string
	Page     int
	Limit    int
}

type PopularRow struct {
	ProductID uint64
	Name      string
	Quantity  int64
}

type SaleRepository interface {
	NextInvoiceSequence(ctx context.Context) (int64, error)
	Create(ctx context.Context, sale *model.Sale, log *model.AuditLog) error
	FindByID(ctx context.Context, id uint64) (*model.Sale, error)
	List(ctx context.Context, filter SaleFilter) ([]model.Sale, int64, error)
	ListSince(ctx context.Context, since time.Time) ([]model.Sale, error)
	PopularSince(ctx context.Context, since time.Time, limit int) ([]PopularRow, error)
	LogsForSale(ctx context.Context, saleID uint64) ([]model.AuditLog, error)
}

type saleRepository struct {
	db *gorm.DB
}

func NewSaleRepository(db *gorm.DB) SaleRepository {
	return &saleRepository{db: db}
}

func (r *saleRepository) NextInvoiceSequence(ctx context.Context) (int64, error) {
	var sequence int64
	row := r.db.WithContext(ctx).Raw("SELECT nextval('sales_invoice_seq')").Row()
	if err := row.Scan(&sequence); err != nil {
		return 0, err
	}
	return sequence, nil
}

// Create menyimpan header, item, pembayaran, dan audit log dalam satu
// transaksi. Kalau salah satu gagal, tidak ada penjualan setengah jadi.
func (r *saleRepository) Create(ctx context.Context, sale *model.Sale, log *model.AuditLog) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Checkout and close lock the same row before reading or changing shift totals.
		var shift model.Shift
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("user_id = ? AND closed_at IS NULL", sale.UserID).First(&shift).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return apperr.Conflict("buka shift sebelum checkout")
		}
		if err != nil {
			return err
		}
		sale.ShiftID = &shift.ID
		if err := tx.Omit("User", "Items", "Payment").Create(sale).Error; err != nil {
			return err
		}

		for i := range sale.Items {
			sale.Items[i].SaleID = sale.ID
		}
		if len(sale.Items) > 0 {
			if err := tx.Create(&sale.Items).Error; err != nil {
				return err
			}
		}

		if sale.Payment != nil {
			sale.Payment.SaleID = sale.ID
			if err := tx.Create(sale.Payment).Error; err != nil {
				return err
			}
		}

		if log != nil {
			log.EntityID = &sale.ID
			if err := tx.Create(log).Error; err != nil {
				return err
			}
		}
		return tx.Model(&shift).UpdateColumn("revision", gorm.Expr("revision + 1")).Error
	})
}

func (r *saleRepository) FindByID(ctx context.Context, id uint64) (*model.Sale, error) {
	var sale model.Sale
	err := r.db.WithContext(ctx).
		Preload("User").
		Preload("Items", func(db *gorm.DB) *gorm.DB {
			return db.Order("id ASC")
		}).
		Preload("Payment").
		First(&sale, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, apperr.NotFound("transaksi tidak ditemukan")
	}
	if err != nil {
		return nil, err
	}
	return &sale, nil
}

func (r *saleRepository) List(ctx context.Context, filter SaleFilter) ([]model.Sale, int64, error) {
	query := r.db.WithContext(ctx).Model(&model.Sale{})
	if filter.Search != "" {
		pattern := likePattern(filter.Search)
		query = query.Where("invoice_number ILIKE ? OR table_label ILIKE ?", pattern, pattern)
	}
	if filter.DateFrom != nil {
		query = query.Where("created_at >= ?", *filter.DateFrom)
	}
	if filter.DateTo != nil {
		query = query.Where("created_at < ?", *filter.DateTo)
	}
	if filter.Status != "" {
		query = query.Where("status = ?", filter.Status)
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	sales := make([]model.Sale, 0, filter.Limit)
	err := query.
		Preload("User").
		Preload("Items", func(db *gorm.DB) *gorm.DB {
			return db.Order("id ASC")
		}).
		Order("created_at DESC, id DESC").
		Limit(filter.Limit).
		Offset((filter.Page - 1) * filter.Limit).
		Find(&sales).Error
	if err != nil {
		return nil, 0, err
	}
	return sales, total, nil
}

func (r *saleRepository) ListSince(ctx context.Context, since time.Time) ([]model.Sale, error) {
	sales := make([]model.Sale, 0, 64)
	err := r.db.WithContext(ctx).
		Select("id", "total", "created_at").
		Where("created_at >= ? AND status = ?", since, model.SaleStatusPaid).
		Order("created_at ASC").
		Find(&sales).Error
	if err != nil {
		return nil, err
	}
	return sales, nil
}

func (r *saleRepository) PopularSince(ctx context.Context, since time.Time, limit int) ([]PopularRow, error) {
	rows := make([]PopularRow, 0, limit)
	err := r.db.WithContext(ctx).
		Model(&model.SaleItem{}).
		Select("sale_items.product_id, sale_items.product_name AS name, SUM(sale_items.quantity) AS quantity").
		Joins("JOIN sales ON sales.id = sale_items.sale_id").
		Where("sales.created_at >= ? AND sales.status = ?", since, model.SaleStatusPaid).
		Group("sale_items.product_id, sale_items.product_name").
		Order("quantity DESC").
		Limit(limit).
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	return rows, nil
}

func (r *saleRepository) LogsForSale(ctx context.Context, saleID uint64) ([]model.AuditLog, error) {
	logs := make([]model.AuditLog, 0, 4)
	err := r.db.WithContext(ctx).
		Where("entity = ? AND entity_id = ?", "sale", saleID).
		Order("created_at ASC, id ASC").
		Find(&logs).Error
	if err != nil {
		return nil, err
	}
	return logs, nil
}
