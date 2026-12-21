package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"github.com/joho/godotenv"
	"github.com/shopspring/decimal"

	"pos-api/internal/config"
	"pos-api/internal/database"
	"pos-api/internal/model"
	"pos-api/internal/repository"
	"pos-api/internal/security"
)

// Seed membuat akun owner pertama, katalog contoh, dan meja awal. Aman
// dijalankan berulang: data yang sudah ada tidak diduplikasi. Satu pengecualian,
// password owner diselaraskan dengan SEED_OWNER_PASSWORD bila berbeda.
func main() {
	cfg, err := config.Load()
	if err != nil {
		log.Fatalf("konfigurasi tidak valid: %v", err)
	}

	// SEED_OWNER_* dibaca lokal dari .env; konfigurasi API tetap membatasi dotenv.
	local, _ := godotenv.Read()
	email := strings.ToLower(strings.TrimSpace(seedEnv(local, "SEED_OWNER_EMAIL", "")))
	password := seedEnv(local, "SEED_OWNER_PASSWORD", "")
	name := strings.TrimSpace(seedEnv(local, "SEED_OWNER_NAME", "Owner"))
	if email == "" || password == "" {
		log.Fatal("SEED_OWNER_EMAIL dan SEED_OWNER_PASSWORD wajib diisi")
	}
	if len(password) < 8 {
		log.Fatal("SEED_OWNER_PASSWORD minimal 8 karakter")
	}

	db, err := database.Connect(cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("database gagal disiapkan: %v", err)
	}
	defer func() {
		if err := database.Close(db); err != nil {
			log.Printf("gagal menutup database: %v", err)
		}
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	users := repository.NewUserRepository(db)
	if err := seedOwner(ctx, users, name, email, password); err != nil {
		log.Fatal(database.SafeError(err))
	}

	categories := repository.NewCategoryRepository(db)
	products := repository.NewProductRepository(db)
	if err := seedCatalog(ctx, categories, products); err != nil {
		log.Fatal(database.SafeError(err))
	}

	tables := repository.NewTableRepository(db)
	if err := seedTables(ctx, tables); err != nil {
		log.Fatal(database.SafeError(err))
	}
}

func seedOwner(ctx context.Context, users repository.UserRepository, name, email, password string) error {
	existing, err := users.FindByEmail(ctx, email)
	if err != nil {
		return err
	}
	if existing != nil {
		return syncOwnerPassword(ctx, users, existing, password)
	}

	role, err := users.FindRoleByName(ctx, model.RoleOwner)
	if err != nil {
		return err
	}

	hash, err := security.HashPassword(password)
	if err != nil {
		return err
	}

	user := &model.User{
		RoleID:       role.ID,
		Role:         role,
		Name:         name,
		Email:        email,
		PasswordHash: hash,
		IsActive:     true,
	}
	if err := users.Create(ctx, user); err != nil {
		return err
	}
	log.Printf("akun owner %s dibuat", email)
	return nil
}

// syncOwnerPassword membuat seed tetap berguna saat password di .env diganti:
// kalau hash tersimpan tidak cocok, hash diperbarui. Data lain tidak disentuh.
func syncOwnerPassword(ctx context.Context, users repository.UserRepository, existing *model.User, password string) error {
	match, err := security.VerifyPassword(password, existing.PasswordHash)
	if err != nil {
		return fmt.Errorf("periksa password akun %s: %w", existing.Email, err)
	}
	if match {
		log.Printf("akun %s sudah ada, dilewati", existing.Email)
		return nil
	}

	hash, err := security.HashPassword(password)
	if err != nil {
		return err
	}
	existing.PasswordHash = hash
	if err := users.UpdatePassword(ctx, existing); err != nil {
		return err
	}
	log.Printf("password akun %s diselaraskan dengan .env", existing.Email)
	return nil
}

type catalogCategory struct {
	name        string
	description string
}

type catalogProduct struct {
	name     string
	sku      string
	category string
	price    string
}

var seedCategories = []catalogCategory{
	{name: "Kopi", description: "Minuman berbasis espresso"},
	{name: "Non-Kopi", description: "Teh, cokelat, dan minuman lain"},
	{name: "Makanan", description: "Menu makanan utama dan roti"},
	{name: "Snack", description: "Camilan pendamping"},
}

var seedProducts = []catalogProduct{
	{name: "Americano", sku: "KOP-001", category: "Kopi", price: "18000.00"},
	{name: "Cafe Latte", sku: "KOP-002", category: "Kopi", price: "25000.00"},
	{name: "Cappuccino", sku: "KOP-003", category: "Kopi", price: "24000.00"},
	{name: "Espresso", sku: "KOP-004", category: "Kopi", price: "16000.00"},
	{name: "Matcha Latte", sku: "NKP-001", category: "Non-Kopi", price: "28000.00"},
	{name: "Cokelat Panas", sku: "NKP-002", category: "Non-Kopi", price: "26000.00"},
	{name: "Teh Tarik", sku: "NKP-003", category: "Non-Kopi", price: "22000.00"},
	{name: "Croissant Butter", sku: "MKN-001", category: "Makanan", price: "22000.00"},
	{name: "Roti Bakar Srikaya", sku: "MKN-002", category: "Makanan", price: "20000.00"},
	{name: "Nasi Goreng Kampung", sku: "MKN-003", category: "Makanan", price: "32000.00"},
	{name: "Kentang Goreng", sku: "SNK-001", category: "Snack", price: "24000.00"},
	{name: "Pisang Goreng", sku: "SNK-002", category: "Snack", price: "18000.00"},
}

func seedCatalog(
	ctx context.Context,
	categories repository.CategoryRepository,
	products repository.ProductRepository,
) error {
	categoryIDs := make(map[string]uint64, len(seedCategories))
	createdCategories := 0
	for _, entry := range seedCategories {
		existing, err := categories.FindByName(ctx, entry.name)
		if err != nil {
			return err
		}
		if existing != nil {
			categoryIDs[entry.name] = existing.ID
			continue
		}

		description := entry.description
		category := &model.Category{Name: entry.name, Description: &description}
		if err := categories.Create(ctx, category); err != nil {
			return err
		}
		categoryIDs[entry.name] = category.ID
		createdCategories++
	}

	createdProducts := 0
	for _, entry := range seedProducts {
		existing, err := products.FindBySKU(ctx, entry.sku)
		if err != nil {
			return err
		}
		if existing != nil {
			continue
		}

		price, err := decimal.NewFromString(entry.price)
		if err != nil {
			return err
		}
		product := &model.Product{
			CategoryID: categoryIDs[entry.category],
			Name:       entry.name,
			SKU:        entry.sku,
			Price:      price,
			IsActive:   true,
		}
		if err := products.Create(ctx, product); err != nil {
			return err
		}
		createdProducts++
	}

	log.Printf("katalog siap: %d kategori baru, %d produk baru", createdCategories, createdProducts)
	return nil
}

func seedEnv(local map[string]string, key, fallback string) string {
	if value := env(key, ""); value != "" {
		return value
	}
	if value := local[key]; value != "" {
		return value
	}
	return fallback
}

func env(key, fallback string) string {
	if value, ok := os.LookupEnv(key); ok && value != "" {
		return value
	}
	return fallback
}

type seedTable struct {
	name     string
	capacity int
}

var seedTablesData = []seedTable{
	{name: "Meja 01", capacity: 2},
	{name: "Meja 02", capacity: 2},
	{name: "Meja 03", capacity: 4},
	{name: "Meja 04", capacity: 4},
	{name: "Meja 05", capacity: 4},
	{name: "Meja 06", capacity: 6},
	{name: "Meja 07", capacity: 6},
	{name: "Meja 08", capacity: 2},
	{name: "Meja 09", capacity: 2},
	{name: "Meja 10", capacity: 4},
	{name: "Meja 11", capacity: 8},
	{name: "Meja 12", capacity: 8},
}

func seedTables(ctx context.Context, tables repository.TableRepository) error {
	existing, err := tables.List(ctx)
	if err != nil {
		return err
	}

	known := make(map[string]struct{}, len(existing))
	for _, table := range existing {
		known[table.Name] = struct{}{}
	}

	created := 0
	for _, entry := range seedTablesData {
		if _, exists := known[entry.name]; exists {
			continue
		}
		table := &model.DiningTable{
			Name:     entry.name,
			Capacity: entry.capacity,
			Status:   model.TableStatusAvailable,
		}
		if err := tables.Create(ctx, table); err != nil {
			return err
		}
		created++
	}

	log.Printf("meja siap: %d meja baru", created)
	return nil
}
