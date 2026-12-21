package middleware_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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

const testSecret = "secret-uji-middleware-yang-panjang-123456"

type fakeUserRepo struct {
	invalidSession bool
	user           *model.User
	err            error
}

func (f *fakeUserRepo) CreateSession(context.Context, *model.User, string, time.Time) error {
	return nil
}
func (f *fakeUserRepo) ValidSession(context.Context, uint64, string) (bool, error) {
	return !f.invalidSession, nil
}
func (f *fakeUserRepo) RevokeSession(context.Context, uint64, string) error {
	f.invalidSession = true
	return nil
}

func (f *fakeUserRepo) Create(context.Context, *model.User) error { return nil }

func (f *fakeUserRepo) UpdateStatus(context.Context, *model.User) error { return nil }

func (f *fakeUserRepo) UpdatePassword(context.Context, *model.User) error { return nil }

func (f *fakeUserRepo) CountActiveOwnersExcept(context.Context, uint64) (int64, error) {
	return 0, nil
}

func (f *fakeUserRepo) FindByEmail(context.Context, string) (*model.User, error) {
	return nil, nil
}

func (f *fakeUserRepo) FindRoleByName(context.Context, string) (*model.Role, error) {
	return nil, apperr.NotFound("role tidak ditemukan")
}

func (f *fakeUserRepo) List(context.Context, repository.UserFilter) ([]model.User, int64, error) {
	return nil, 0, nil
}

func (f *fakeUserRepo) FindByID(context.Context, uint64) (*model.User, error) {
	if f.err != nil {
		return nil, f.err
	}
	return f.user, nil
}

func newRouter(manager *security.TokenManager, repo repository.UserRepository) *gin.Engine {
	gin.SetMode(gin.TestMode)
	r := gin.New()

	protected := r.Group("")
	protected.Use(middleware.Auth(manager, repo))
	protected.GET("/read", func(c *gin.Context) {
		user, _ := middleware.CurrentUser(c)
		c.JSON(http.StatusOK, gin.H{"id": user.ID, "role": user.Role})
	})

	admin := protected.Group("")
	admin.Use(middleware.RequireRole(model.RoleOwner, model.RoleAdmin))
	admin.POST("/write", func(c *gin.Context) {
		c.Status(http.StatusNoContent)
	})

	return r
}

func signedToken(t *testing.T, manager *security.TokenManager, role string) string {
	t.Helper()
	token, _, err := manager.Issue(1, "Sari", role)
	if err != nil {
		t.Fatalf("issue token gagal: %v", err)
	}
	return token
}

func request(r *gin.Engine, method, path, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, nil)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec
}

func TestAuthRejectsMissingOrBrokenHeader(t *testing.T) {
	manager := security.NewTokenManager(testSecret, time.Hour)
	r := newRouter(manager, &fakeUserRepo{user: activeUser(model.RoleCashier)})

	cases := []struct {
		name   string
		header string
	}{
		{name: "tanpa header", header: ""},
		{name: "tanpa bearer", header: "abc"},
		{name: "skema lain", header: "Basic abc"},
		{name: "bearer kosong", header: "Bearer "},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/read", nil)
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			rec := httptest.NewRecorder()
			r.ServeHTTP(rec, req)
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("harus 401, dapat %d", rec.Code)
			}
		})
	}
}

func TestAuthAcceptsValidToken(t *testing.T) {
	manager := security.NewTokenManager(testSecret, time.Hour)
	r := newRouter(manager, &fakeUserRepo{user: activeUser(model.RoleCashier)})

	rec := request(r, http.MethodGet, "/read", signedToken(t, manager, model.RoleCashier))
	if rec.Code != http.StatusOK {
		t.Fatalf("harus 200, dapat %d: %s", rec.Code, rec.Body.String())
	}

	var body struct {
		ID   uint64 `json:"id"`
		Role string `json:"role"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body tidak valid: %v", err)
	}
	if body.Role != model.RoleCashier {
		t.Fatalf("role dari database harus dipakai, dapat %q", body.Role)
	}
}

func TestAuthRejectsRevokedOrMissingSession(t *testing.T) {
	manager := security.NewTokenManager(testSecret, time.Hour)
	repo := &fakeUserRepo{user: activeUser(model.RoleCashier), invalidSession: true}
	rec := request(newRouter(manager, repo), http.MethodGet, "/read", signedToken(t, manager, model.RoleCashier))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", rec.Code)
	}
}

func TestAuthRejectsExpiredToken(t *testing.T) {
	manager := security.NewTokenManager(testSecret, -time.Minute)
	repo := &fakeUserRepo{user: activeUser(model.RoleCashier)}
	rec := request(newRouter(manager, repo), http.MethodGet, "/read", signedToken(t, manager, model.RoleCashier))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for expired token, got %d", rec.Code)
	}
}

func TestLogoutRevokesAuthenticatedSession(t *testing.T) {
	manager := security.NewTokenManager(testSecret, time.Hour)
	repo := &fakeUserRepo{user: activeUser(model.RoleCashier)}
	router := newRouter(manager, repo)
	auth := handler.NewAuth(service.NewAuthService(repo, manager), middleware.NewRateLimiter(10, time.Minute))
	router.POST("/logout", middleware.Auth(manager, repo), auth.Logout)
	token := signedToken(t, manager, model.RoleCashier)
	rec := request(router, http.MethodPost, "/logout", token)
	if rec.Code != http.StatusOK {
		t.Fatalf("logout failed: %d", rec.Code)
	}
	rec = request(router, http.MethodGet, "/read", token)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("revoked session was accepted: %d", rec.Code)
	}
	rec = request(router, http.MethodPost, "/logout", token)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("invalid session logout should return 401: %d", rec.Code)
	}
}

func TestRequireRoleBlocksCashier(t *testing.T) {
	manager := security.NewTokenManager(testSecret, time.Hour)
	r := newRouter(manager, &fakeUserRepo{user: activeUser(model.RoleCashier)})

	rec := request(r, http.MethodPost, "/write", signedToken(t, manager, model.RoleCashier))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("cashier harus ditolak, dapat %d", rec.Code)
	}
}

func TestRequireRoleAllowsOwner(t *testing.T) {
	manager := security.NewTokenManager(testSecret, time.Hour)
	r := newRouter(manager, &fakeUserRepo{user: activeUser(model.RoleOwner)})

	rec := request(r, http.MethodPost, "/write", signedToken(t, manager, model.RoleOwner))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("owner harus diizinkan, dapat %d: %s", rec.Code, rec.Body.String())
	}
}

func TestAuthBlocksDeactivatedUser(t *testing.T) {
	manager := security.NewTokenManager(testSecret, time.Hour)
	inactive := activeUser(model.RoleCashier)
	inactive.IsActive = false
	r := newRouter(manager, &fakeUserRepo{user: inactive})

	rec := request(r, http.MethodGet, "/read", signedToken(t, manager, model.RoleCashier))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("pengguna nonaktif harus 403, dapat %d", rec.Code)
	}
}

func TestAuthRejectsDeletedUser(t *testing.T) {
	manager := security.NewTokenManager(testSecret, time.Hour)
	r := newRouter(manager, &fakeUserRepo{err: apperr.NotFound("pengguna tidak ditemukan")})

	rec := request(r, http.MethodGet, "/read", signedToken(t, manager, model.RoleCashier))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("pengguna terhapus harus 401, dapat %d", rec.Code)
	}
}

func TestAuthRejectsTokenFromOtherSecret(t *testing.T) {
	manager := security.NewTokenManager(testSecret, time.Hour)
	other := security.NewTokenManager("secret-palsu-yang-juga-panjang-654321", time.Hour)
	r := newRouter(manager, &fakeUserRepo{user: activeUser(model.RoleOwner)})

	rec := request(r, http.MethodGet, "/read", signedToken(t, other, model.RoleOwner))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("token dengan secret lain harus 401, dapat %d", rec.Code)
	}
}

func activeUser(role string) *model.User {
	return &model.User{
		ID:       1,
		Name:     "Sari",
		Email:    "sari@toko.test",
		IsActive: true,
		Role:     &model.Role{ID: 1, Name: role},
	}
}
