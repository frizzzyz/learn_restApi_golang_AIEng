package handler_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"pos-api/internal/apperr"
	"pos-api/internal/handler"
	"pos-api/internal/middleware"
	"pos-api/internal/model"
	"pos-api/internal/repository"
	"pos-api/internal/security"
	"pos-api/internal/service"
)

type loginRepo struct {
	repository.UserRepository
	user       *model.User
	findErr    error
	sessionErr error
	lookups    int
}

func (r *loginRepo) FindByEmail(context.Context, string) (*model.User, error) {
	r.lookups++
	return r.user, r.findErr
}

func (r *loginRepo) CreateSession(context.Context, *model.User, string, time.Time) error {
	return r.sessionErr
}

func loginFixture(t *testing.T) (*loginRepo, *gin.Engine) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	hash, err := security.HashPassword("password-sintetis-123")
	if err != nil {
		t.Fatal(err)
	}
	repo := &loginRepo{user: &model.User{
		ID:           7,
		Name:         "Synthetic Cashier",
		Email:        "kasir@example.test",
		PasswordHash: hash,
		IsActive:     true,
		Role:         &model.Role{Name: model.RoleCashier},
	}}
	tokens := security.NewTokenManager("synthetic-handler-test-secret-only", time.Hour)
	auth := handler.NewAuth(service.NewAuthService(repo, tokens), middleware.NewRateLimiter(5, 30*time.Minute))
	r := gin.New()
	r.POST("/login", auth.Login)

	return repo, r
}

func loginAttempt(r *gin.Engine, email, password string) *httptest.ResponseRecorder {
	body := `{"email":"` + email + `","password":"` + password + `"}`
	req := httptest.NewRequest(http.MethodPost, "/login", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec
}

func TestLoginThrottlesAccountAndResetsOnSuccess(t *testing.T) {
	repo, r := loginFixture(t)
	for i := 0; i < 4; i++ {
		if code := loginAttempt(r, "kasir@example.test", "password-salah").Code; code != http.StatusUnauthorized {
			t.Fatalf("failure %d: expected 401, got %d", i, code)
		}
	}
	if code := loginAttempt(r, "KASIR@example.test", "password-sintetis-123").Code; code != http.StatusOK {
		t.Fatalf("successful login should reset failures: %d", code)
	}
	for i := 0; i < 5; i++ {
		if code := loginAttempt(r, "kasir@example.test", "password-salah").Code; code != http.StatusUnauthorized {
			t.Fatalf("failure %d after reset: expected 401, got %d", i, code)
		}
	}
	before := repo.lookups
	rec := loginAttempt(r, "KASIR@example.test", "password-sintetis-123")
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") != "1800" {
		t.Fatalf("account was not throttled: %d", rec.Code)
	}
	if repo.lookups != before {
		t.Fatal("blocked login reached the repository")
	}
}

func TestLoginOnlyChargesCredentialFailures(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		change func(*loginRepo)
	}{
		{"repository error", http.StatusInternalServerError, func(r *loginRepo) { r.findErr = errors.New("synthetic repository failure") }},
		{"session error", http.StatusInternalServerError, func(r *loginRepo) { r.sessionErr = errors.New("synthetic session failure") }},
		{"session unauthorized", http.StatusUnauthorized, func(r *loginRepo) { r.sessionErr = apperr.Unauthorized("sesi tidak berlaku") }},
		{"inactive", http.StatusForbidden, func(r *loginRepo) { r.user.IsActive = false }},
		{"missing role", http.StatusForbidden, func(r *loginRepo) { r.user.Role = nil }},
		{"invalid stored hash", http.StatusInternalServerError, func(r *loginRepo) { r.user.PasswordHash = "synthetic-invalid-hash" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo, router := loginFixture(t)
			original := *repo.user
			// Keep one existing failure to also detect accidental resets on errors.
			if code := loginAttempt(router, "kasir@example.test", "password-salah").Code; code != http.StatusUnauthorized {
				t.Fatalf("initial credential failure: %d", code)
			}
			tc.change(repo)
			for i := 0; i < 6; i++ {
				if code := loginAttempt(router, "kasir@example.test", "password-sintetis-123").Code; code != tc.status {
					t.Fatalf("technical attempt %d: got %d, want %d", i, code, tc.status)
				}
			}
			*repo.user = original
			repo.findErr, repo.sessionErr = nil, nil
			for i := 0; i < 4; i++ {
				if code := loginAttempt(router, "kasir@example.test", "password-salah").Code; code != http.StatusUnauthorized {
					t.Fatalf("remaining credential attempt %d: %d", i, code)
				}
			}
			rec := loginAttempt(router, "kasir@example.test", "password-salah")
			if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") != "1800" {
				t.Fatalf("expected account limit after five failures: %d", rec.Code)
			}
		})
	}
}

func TestLoginUnknownEmailCountsAsCredentialFailure(t *testing.T) {
	repo, router := loginFixture(t)
	repo.user = nil
	for i := 0; i < 5; i++ {
		if code := loginAttempt(router, "unknown@example.test", "password-salah").Code; code != http.StatusUnauthorized {
			t.Fatalf("attempt %d: %d", i, code)
		}
	}
	rec := loginAttempt(router, "UNKNOWN@example.test", "password-salah")
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") != "1800" {
		t.Fatalf("unknown email was not throttled: %d", rec.Code)
	}
}
