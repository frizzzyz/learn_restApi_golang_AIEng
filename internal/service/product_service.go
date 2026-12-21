package service

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"github.com/shopspring/decimal"

	"pos-api/internal/apperr"
	"pos-api/internal/dto"
	"pos-api/internal/model"
	"pos-api/internal/repository"
)

const maxPrice = 10000000000 // batas kolom numeric(12,2)

type ProductService struct {
	products   repository.ProductRepository
	categories repository.CategoryRepository
}

func NewProductService(products repository.ProductRepository, categories repository.CategoryRepository) *ProductService {
	return &ProductService{products: products, categories: categories}
}

func (s *ProductService) Create(ctx context.Context, req dto.CreateProductRequest) (dto.ProductResponse, error) {
	input, category, err := s.validateInput(ctx, req.CategoryID, req.Name, req.SKU, req.Price, req.IsActive, 0)
	if err != nil {
		return dto.ProductResponse{}, err
	}

	product := &model.Product{
		CategoryID: input.categoryID,
		Category:   category,
		Name:       input.name,
		SKU:        input.sku,
		Price:      input.price,
		IsActive:   input.isActive,
	}
	if err := s.products.Create(ctx, product); err != nil {
		return dto.ProductResponse{}, err
	}
	return dto.NewProductResponse(product), nil
}

func (s *ProductService) Update(ctx context.Context, id uint64, req dto.UpdateProductRequest) (dto.ProductResponse, error) {
	product, err := s.products.FindByID(ctx, id)
	if err != nil {
		return dto.ProductResponse{}, err
	}

	input, category, err := s.validateInput(ctx, req.CategoryID, req.Name, req.SKU, req.Price, req.IsActive, id)
	if err != nil {
		return dto.ProductResponse{}, err
	}

	product.CategoryID = input.categoryID
	product.Category = category
	product.Name = input.name
	product.SKU = input.sku
	product.Price = input.price
	product.IsActive = input.isActive

	if err := s.products.Update(ctx, product); err != nil {
		return dto.ProductResponse{}, err
	}
	return dto.NewProductResponse(product), nil
}

// Delete menonaktifkan produk, bukan menghapus baris, karena transaksi lama
// masih merujuk produk ini.
func (s *ProductService) Delete(ctx context.Context, id uint64) error {
	product, err := s.products.FindByID(ctx, id)
	if err != nil {
		return err
	}
	if !product.IsActive {
		return nil
	}

	product.IsActive = false
	return s.products.Update(ctx, product)
}

func (s *ProductService) Get(ctx context.Context, id uint64) (dto.ProductResponse, error) {
	product, err := s.products.FindByID(ctx, id)
	if err != nil {
		return dto.ProductResponse{}, err
	}
	return dto.NewProductResponse(product), nil
}

func (s *ProductService) List(ctx context.Context, filter dto.ProductFilter) (dto.Page[dto.ProductResponse], error) {
	filter.Normalize()

	products, total, err := s.products.List(ctx, repository.ProductFilter{
		Search:     strings.TrimSpace(filter.Search),
		CategoryID: filter.CategoryID,
		IsActive:   filter.IsActive,
		Page:       filter.Page,
		Limit:      filter.Limit,
	})
	if err != nil {
		return dto.Page[dto.ProductResponse]{}, err
	}

	items := make([]dto.ProductResponse, 0, len(products))
	for i := range products {
		items = append(items, dto.NewProductResponse(&products[i]))
	}

	return dto.Page[dto.ProductResponse]{
		Items: items,
		Meta:  dto.NewPageMeta(filter.PageQuery, total),
	}, nil
}

type productInput struct {
	categoryID uint64
	name       string
	sku        string
	price      decimal.Decimal
	isActive   bool
}

func (s *ProductService) validateInput(
	ctx context.Context,
	categoryID uint64,
	rawName, rawSKU string,
	price *dto.Money,
	isActive *bool,
	excludeProductID uint64,
) (productInput, *model.Category, error) {
	name := strings.TrimSpace(rawName)
	if n := utf8.RuneCountInString(name); n < 2 || n > 120 {
		return productInput{}, nil, apperr.Validation(
			"validasi gagal",
			apperr.Field{Field: "name", Message: "nama produk harus 2 sampai 120 karakter"},
		)
	}

	sku := strings.ToUpper(strings.TrimSpace(rawSKU))
	if n := utf8.RuneCountInString(sku); n < 3 || n > 40 {
		return productInput{}, nil, apperr.Validation(
			"validasi gagal",
			apperr.Field{Field: "sku", Message: "SKU harus 3 sampai 40 karakter"},
		)
	}

	amount, err := parsePrice(price)
	if err != nil {
		return productInput{}, nil, err
	}

	category, err := s.categories.FindByID(ctx, categoryID)
	if err != nil {
		var appErr *apperr.Error
		if errors.As(err, &appErr) && appErr.Kind == apperr.KindNotFound {
			return productInput{}, nil, apperr.Validation(
				"validasi gagal",
				apperr.Field{Field: "category_id", Message: "kategori tidak ditemukan"},
			)
		}
		return productInput{}, nil, err
	}

	existing, err := s.products.FindBySKU(ctx, sku)
	if err != nil {
		return productInput{}, nil, err
	}
	if existing != nil && existing.ID != excludeProductID {
		return productInput{}, nil, apperr.Conflict(
			"SKU sudah dipakai produk lain",
			apperr.Field{Field: "sku", Message: "SKU sudah dipakai: " + sku},
		)
	}

	active := true
	if isActive != nil {
		active = *isActive
	}

	return productInput{
		categoryID: category.ID,
		name:       name,
		sku:        sku,
		price:      amount,
		isActive:   active,
	}, category, nil
}

func parsePrice(price *dto.Money) (decimal.Decimal, error) {
	if price == nil {
		return decimal.Zero, apperr.Validation(
			"validasi gagal",
			apperr.Field{Field: "price", Message: "harga wajib diisi"},
		)
	}
	if price.Err() != nil {
		return decimal.Zero, apperr.Validation(
			"validasi gagal",
			apperr.Field{Field: "price", Message: "harga harus berupa angka"},
		)
	}

	if price.IsNegative() {
		return decimal.Zero, apperr.Validation(
			"validasi gagal",
			apperr.Field{Field: "price", Message: "harga tidak boleh negatif"},
		)
	}
	amount := price.Decimal().Round(2)
	if !amount.LessThan(decimal.NewFromInt(maxPrice)) {
		return decimal.Zero, apperr.Validation(
			"validasi gagal",
			apperr.Field{Field: "price", Message: "harga terlalu besar"},
		)
	}
	return amount, nil
}
