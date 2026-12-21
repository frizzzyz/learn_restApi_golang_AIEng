package routes_test

import (
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"pos-api/internal/routes"
	"pos-api/internal/security"
)

func TestOperationsRequireAuthentication(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	routes.Register(router, nil, security.NewTokenManager("synthetic-route-test-secret-only", time.Hour))
	for _, endpoint := range []struct{ method, path string }{
		{"POST", "/auth/logout"},
		{"GET", "/guides?page=tables"},
		{"POST", "/shifts/open"},
		{"GET", "/shifts/current"},
		{"POST", "/shifts/1/preview"},
		{"POST", "/shifts/1/close"},
		{"GET", "/sop/sources"},
		{"POST", "/sop/sources"},
		{"GET", "/sop/drafts"},
		{"POST", "/sop/drafts"},
		{"GET", "/sop/drafts/1"},
		{"PUT", "/sop/drafts/1"},
		{"POST", "/sop/drafts/1/generate"},
		{"POST", "/sop/drafts/1/reject"},
		{"POST", "/sop/drafts/1/publish"},
	} {
		req := httptest.NewRequest(endpoint.method, "/api/v1"+endpoint.path, strings.NewReader(`{}`))
		req.Header.Set("Content-Type", "application/json")
		resp := httptest.NewRecorder()
		router.ServeHTTP(resp, req)
		if resp.Code != 401 {
			t.Errorf("%s %s: expected 401, got %d", endpoint.method, endpoint.path, resp.Code)
		}
	}
}
