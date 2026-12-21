package database

import (
	"context"
	"database/sql"
	"fmt"
	"io/fs"
	"path"
	"sort"
	"strings"

	"gorm.io/gorm"
)

// migrationLockID dipakai semua proses migrasi supaya dua proses tidak
// menjalankan file yang sama bersamaan.
const migrationLockID int64 = 731208001

// Migrate menjalankan file .sql yang belum tercatat di schema_migrations.
// Satu file dijalankan dalam satu transaksi, jadi gagal di tengah tidak
// meninggalkan skema setengah jadi.
func Migrate(ctx context.Context, db *gorm.DB, fsys fs.FS) (result error) {
	defer func() { result = SafeError(result) }()
	sqlDB, err := db.DB()
	if err != nil {
		return fmt.Errorf("ambil handle database: %w", err)
	}

	// Lock dan transaksi harus di koneksi yang sama.
	conn, err := sqlDB.Conn(ctx)
	if err != nil {
		return fmt.Errorf("ambil koneksi migrasi: %w", err)
	}
	defer conn.Close()

	if _, err := conn.ExecContext(ctx, "SELECT pg_advisory_lock($1)", migrationLockID); err != nil {
		return fmt.Errorf("kunci migrasi: %w", err)
	}
	defer func() {
		_, _ = conn.ExecContext(context.Background(), "SELECT pg_advisory_unlock($1)", migrationLockID)
	}()

	if _, err := conn.ExecContext(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
		)`); err != nil {
		return fmt.Errorf("siapkan tabel schema_migrations: %w", err)
	}

	files, err := fs.Glob(fsys, "*.sql")
	if err != nil {
		return fmt.Errorf("baca daftar migrasi: %w", err)
	}
	sort.Strings(files)

	for _, file := range files {
		applied, err := migrationApplied(ctx, conn, path.Base(file))
		if err != nil {
			return err
		}
		if applied {
			continue
		}
		if err := runMigration(ctx, conn, fsys, file); err != nil {
			return err
		}
	}
	return nil
}

func migrationApplied(ctx context.Context, conn *sql.Conn, version string) (bool, error) {
	var exists bool
	err := conn.QueryRowContext(ctx,
		"SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE version = $1)", version,
	).Scan(&exists)
	if err != nil {
		return false, fmt.Errorf("cek migrasi %s: %w", version, err)
	}
	return exists, nil
}

func runMigration(ctx context.Context, conn *sql.Conn, fsys fs.FS, file string) error {
	body, err := fs.ReadFile(fsys, file)
	if err != nil {
		return fmt.Errorf("baca migrasi %s: %w", file, err)
	}

	statements := splitStatements(string(body))
	if len(statements) == 0 {
		return fmt.Errorf("migrasi %s tidak berisi perintah", file)
	}

	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("mulai transaksi migrasi %s: %w", file, err)
	}
	defer func() {
		_ = tx.Rollback()
	}()

	for i, statement := range statements {
		if _, err := tx.ExecContext(ctx, statement); err != nil {
			return fmt.Errorf("migrasi %s bagian %d: %w", file, i+1, err)
		}
	}

	if _, err := tx.ExecContext(ctx,
		"INSERT INTO schema_migrations (version) VALUES ($1)", path.Base(file),
	); err != nil {
		return fmt.Errorf("catat migrasi %s: %w", file, err)
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit migrasi %s: %w", file, err)
	}
	return nil
}

// File migrasi sengaja hanya berisi perintah SQL sederhana, tanpa fungsi
// PL/pgSQL, sehingga aman dipecah per tanda titik koma.
func splitStatements(body string) []string {
	lines := strings.Split(body, "\n")
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		if strings.HasPrefix(strings.TrimSpace(line), "--") {
			continue
		}
		kept = append(kept, line)
	}

	parts := strings.Split(strings.Join(kept, "\n"), ";")
	statements := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			statements = append(statements, trimmed)
		}
	}
	return statements
}
