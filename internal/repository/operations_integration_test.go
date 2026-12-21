//go:build integration

package repository_test

import (
	"context"
	"errors"
	"fmt"
	"net/http/httptest"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"gorm.io/gorm/logger"

	"pos-api/internal/apperr"
	"pos-api/internal/database"
	"pos-api/internal/model"
	"pos-api/internal/repository"
	"pos-api/internal/routes"
	"pos-api/internal/security"
	"pos-api/migrations"
)

// Only an ephemeral container is accepted; no local DSN or dotenv is read.
func isolatedPostgres(t *testing.T) *gorm.DB {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	if err := exec.CommandContext(ctx, "docker", "version", "--format", "{{.Server.Version}}").Run(); err != nil {
		t.Skip("PostgreSQL integration skipped: Docker daemon unavailable")
	}
	out, err := exec.CommandContext(ctx, "docker", "run", "--rm", "-d",
		"-p", "127.0.0.1::5432", "-e", "POSTGRES_HOST_AUTH_METHOD=trust", "postgres:17-alpine").Output()
	if err != nil {
		t.Fatalf("start isolated PostgreSQL: %v", err)
	}
	id := strings.TrimSpace(string(out))
	t.Cleanup(func() {
		cleanup, stop := context.WithTimeout(context.Background(), 20*time.Second)
		defer stop()
		if err := exec.CommandContext(cleanup, "docker", "rm", "-f", id).Run(); err != nil {
			t.Errorf("remove test container %s: %v", id, err)
		}
	})
	out, err = exec.CommandContext(ctx, "docker", "port", id, "5432/tcp").Output()
	if err != nil {
		t.Fatal(err)
	}
	address := strings.TrimSpace(string(out))
	if !strings.HasPrefix(address, "127.0.0.1:") || strings.Contains(address, "\n") {
		t.Fatal("unexpected container binding")
	}
	var db *gorm.DB
	for {
		db, err = gorm.Open(postgres.Open("postgres://postgres@"+address+"/postgres?sslmode=disable"), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
		if err == nil {
			break
		}
		select {
		case <-ctx.Done():
			t.Fatal("isolated PostgreSQL did not become ready")
		case <-time.After(100 * time.Millisecond):
		}
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := database.Migrate(ctx, db, migrations.FS); err != nil {
		t.Fatal(err)
	}
	return db
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func expectKind(t *testing.T, err error, kind apperr.Kind) {
	t.Helper()
	var app *apperr.Error
	if !errors.As(err, &app) || app.Kind != kind {
		t.Fatalf("expected application error %v, got %v", kind, err)
	}
}

func TestOperationsPostgres(t *testing.T) {
	db := isolatedPostgres(t)
	ctx := context.Background()
	for i, role := range []uint64{3, 3, 1, 2} {
		user := model.User{ID: uint64(i + 1), RoleID: role, Name: "Synthetic Operator",
			Email: fmt.Sprintf("operator%d@example.test", i), PasswordHash: "unused-test-hash", IsActive: true}
		must(t, db.Create(&user).Error)
	}
	shifts := repository.NewShiftRepository(db)
	sales := repository.NewSaleRepository(db)
	sequence := atomic.Int64{}
	newSale := func(user uint64) *model.Sale {
		return &model.Sale{UserID: user, InvoiceNumber: fmt.Sprintf("SYNTHETIC-%d", sequence.Add(1)),
			Status: model.SaleStatusPaid, Total: decimal.RequireFromString("10.10"),
			Payment: &model.Payment{PaymentMethod: "cash", AmountPaid: decimal.NewFromInt(20),
				ChangeAmount: decimal.RequireFromString("9.90"), PaidAt: time.Now()}}
	}
	historical := newSale(1)
	must(t, db.Omit("Payment").Create(historical).Error)
	historical.Payment.SaleID = historical.ID
	must(t, db.Create(historical.Payment).Error)
	expectKind(t, sales.Create(ctx, newSale(1), nil), apperr.KindConflict)

	shift, err := shifts.Open(ctx, 1)
	must(t, err)
	_, err = shifts.Open(ctx, 1)
	expectKind(t, err, apperr.KindConflict)
	other, err := shifts.Open(ctx, 2)
	must(t, err)
	first := newSale(1)
	must(t, sales.Create(ctx, first, nil))
	if first.ShiftID == nil || *first.ShiftID != shift.ID {
		t.Fatal("sale not assigned to authenticated user's shift")
	}
	must(t, sales.Create(ctx, newSale(2), nil))
	preview, err := shifts.Review(ctx, shift.ID, 1, decimal.NewFromInt(11), nil)
	must(t, err)
	if preview.TransactionCount != 1 || !preview.CashTotal.Equal(decimal.RequireFromString("10.10")) ||
		!preview.Difference.Equal(decimal.RequireFromString("0.90")) {
		t.Fatalf("wrong exact totals: %+v", preview)
	}
	_, err = shifts.Review(ctx, shift.ID, 2, decimal.Zero, nil)
	expectKind(t, err, apperr.KindNotFound)
	_, err = shifts.Review(ctx, other.ID, 1, decimal.Zero, nil)
	expectKind(t, err, apperr.KindNotFound)
	must(t, sales.Create(ctx, newSale(1), nil))
	_, err = shifts.Review(ctx, shift.ID, 1, decimal.NewFromInt(11), &preview.Revision)
	expectKind(t, err, apperr.KindConflict)

	badSale := newSale(1)
	badSale.Items = []model.SaleItem{{ProductID: 999999, Quantity: 1, UnitPrice: decimal.NewFromInt(1), Subtotal: decimal.NewFromInt(1)}}
	if sales.Create(ctx, badSale, nil) == nil {
		t.Fatal("invalid FK should roll back sale and shift revision")
	}
	fresh, err := shifts.Review(ctx, shift.ID, 1, decimal.Zero, nil)
	must(t, err)
	if fresh.Revision != preview.Revision+1 || fresh.TransactionCount != 2 {
		t.Fatal("failed checkout changed shift")
	}

	start := make(chan struct{})
	var successes atomic.Int64
	var wg sync.WaitGroup
	errorsCh := make(chan error, 17)
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			err := sales.Create(ctx, newSale(1), nil)
			if err == nil {
				successes.Add(1)
			}
			errorsCh <- err
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		<-start
		_, err := shifts.Review(ctx, shift.ID, 1, decimal.Zero, &fresh.Revision)
		errorsCh <- err
	}()
	close(start)
	wg.Wait()
	close(errorsCh)
	for err := range errorsCh {
		if err != nil {
			expectKind(t, err, apperr.KindConflict)
		}
	}
	final, err := shifts.Review(ctx, shift.ID, 1, decimal.Zero, nil)
	must(t, err)
	closed, err := shifts.Review(ctx, shift.ID, 1, decimal.Zero, &final.Revision)
	must(t, err)
	wantCount := int64(2) + successes.Load()
	if closed.ClosedAt == nil || closed.TransactionCount != wantCount ||
		!closed.CashTotal.Equal(decimal.RequireFromString("10.10").Mul(decimal.NewFromInt(wantCount))) {
		t.Fatal("checkout/close race lost a sale or changed closed totals")
	}
	repeated, err := shifts.Review(ctx, shift.ID, 1, decimal.Zero, &closed.Revision)
	must(t, err)
	if !repeated.ClosedAt.Equal(*closed.ClosedAt) {
		t.Fatal("repeat close changed report")
	}
	_, err = shifts.Review(ctx, shift.ID, 1, decimal.NewFromInt(1), &closed.Revision)
	expectKind(t, err, apperr.KindConflict)
	expectKind(t, sales.Create(ctx, newSale(1), nil), apperr.KindConflict)
	var old model.Sale
	must(t, db.First(&old, historical.ID).Error)
	if old.ShiftID != nil {
		t.Fatal("historical sale backfilled")
	}

	guides := repository.NewGuideRepository(db)
	draft := model.SOPDraft{Page: "payment", Role: "cashier", SourceIDs: []uint64{}, Payload: "{}",
		Body: "Synthetic reviewed guide.", Status: "review", Revision: 1, CreatedBy: 3}
	must(t, guides.CreateDraft(ctx, &draft))
	competing := draft
	competing.ID = 0
	must(t, guides.CreateDraft(ctx, &competing))
	live, err := guides.Publish(ctx, draft.ID, 1, 4)
	must(t, err)
	if live.Version != 1 || live.Body != draft.Body {
		t.Fatal("publication missing")
	}
	_, err = guides.Publish(ctx, competing.ID, 1, 3)
	expectKind(t, err, apperr.KindConflict)

	gin.SetMode(gin.TestMode)
	router := gin.New()
	tokens := security.NewTokenManager("synthetic-integration-test-secret-only", time.Hour)
	routes.Register(router, db, tokens)
	users := repository.NewUserRepository(db)
	token, expiresAt, err := tokens.Issue(1, "Synthetic Operator", "cashier")
	must(t, err)
	must(t, users.CreateSession(ctx, &model.User{ID: 1, PasswordHash: "unused-test-hash"}, security.TokenHash(token), expiresAt))
	for _, path := range []string{"/sop/drafts", "/sop/sources", fmt.Sprintf("/sop/drafts/%d", draft.ID)} {
		req := httptest.NewRequest("GET", "/api/v1"+path, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		resp := httptest.NewRecorder()
		router.ServeHTTP(resp, req)
		if resp.Code != 403 {
			t.Fatalf("%s: cashier got status %d", path, resp.Code)
		}
	}
	req := httptest.NewRequest("GET", "/api/v1/guides?page=payment&role=owner", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	resp := httptest.NewRecorder()
	router.ServeHTTP(resp, req)
	if resp.Code != 200 || !strings.Contains(resp.Body.String(), `"role":"cashier"`) ||
		strings.Contains(resp.Body.String(), `"payload"`) {
		t.Fatal("published guide role or privacy failure")
	}

	logoutReq := httptest.NewRequest("POST", "/api/v1/auth/logout", nil)
	logoutReq.Header.Set("Authorization", "Bearer "+token)
	logoutResp := httptest.NewRecorder()
	router.ServeHTTP(logoutResp, logoutReq)
	if logoutResp.Code != 200 {
		t.Fatalf("logout failed: %d", logoutResp.Code)
	}
	revokedReq := httptest.NewRequest("GET", "/api/v1/guides?page=payment", nil)
	revokedReq.Header.Set("Authorization", "Bearer "+token)
	revokedResp := httptest.NewRecorder()
	router.ServeHTTP(revokedResp, revokedReq)
	if revokedResp.Code != 401 {
		t.Fatalf("revoked token was accepted: %d", revokedResp.Code)
	}

	resetToken, resetExpiry, err := tokens.Issue(1, "Synthetic Operator", "cashier")
	must(t, err)
	must(t, users.CreateSession(ctx, &model.User{ID: 1, PasswordHash: "unused-test-hash"}, security.TokenHash(resetToken), resetExpiry))
	resetHash, err := security.HashPassword("synthetic-reset-password")
	must(t, err)
	must(t, users.UpdatePassword(ctx, &model.User{ID: 1, PasswordHash: resetHash}))
	valid, err := users.ValidSession(ctx, 1, security.TokenHash(resetToken))
	must(t, err)
	if valid {
		t.Fatal("password reset kept an existing session")
	}

	expectKind(t, users.UpdateStatus(ctx, &model.User{ID: 3, IsActive: false}), apperr.KindConflict)
	for _, id := range []uint64{5, 6} {
		owner := model.User{ID: id, RoleID: 1, Name: "Synthetic Owner",
			Email: fmt.Sprintf("owner%d@example.test", id), PasswordHash: "unused-test-hash", IsActive: true}
		must(t, db.Create(&owner).Error)
	}
	must(t, users.UpdateStatus(ctx, &model.User{ID: 3, IsActive: false}))
	ownerRace := make(chan struct{})
	ownerResults := make(chan error, 2)
	var ownerWG sync.WaitGroup
	for _, id := range []uint64{5, 6} {
		ownerWG.Add(1)
		go func(id uint64) {
			defer ownerWG.Done()
			<-ownerRace
			ownerResults <- users.UpdateStatus(ctx, &model.User{ID: id, IsActive: false})
		}(id)
	}
	close(ownerRace)
	ownerWG.Wait()
	close(ownerResults)
	var deactivated, blocked int
	for err := range ownerResults {
		if err == nil {
			deactivated++
		} else {
			expectKind(t, err, apperr.KindConflict)
			blocked++
		}
	}
	if deactivated != 1 || blocked != 1 {
		t.Fatalf("owner race: deactivated=%d blocked=%d", deactivated, blocked)
	}
	var activeOwners int64
	must(t, db.Model(&model.User{}).Joins("JOIN roles ON roles.id = users.role_id").
		Where("roles.name = ? AND users.is_active = TRUE", model.RoleOwner).Count(&activeOwners).Error)
	if activeOwners != 1 {
		t.Fatalf("active owners left = %d", activeOwners)
	}

	// An explicit row lock also exercises the exact SQL used by checkout/close.
	must(t, db.Transaction(func(tx *gorm.DB) error {
		var row model.Shift
		return tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&row, shift.ID).Error
	}))
}
