package middleware_test

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"pos-api/internal/middleware"
)

func TestConcurrencyLimitRejectsAndReleases(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	entered := make(chan struct{})
	release := make(chan struct{})
	done := make(chan struct{})
	r.GET("/", middleware.ConcurrencyLimit(1), func(c *gin.Context) {
		if c.Query("hold") == "true" {
			close(entered)
			<-release
		}
		c.Status(http.StatusNoContent)
	})
	go func() {
		defer close(done)
		r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/?hold=true", nil))
	}()
	<-entered
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest("GET", "/", nil))
	close(release)
	<-done
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("expected throttling, got %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest("GET", "/", nil))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("slot was not released: %d", rec.Code)
	}
}

func TestGlobalRateLimitAcrossClientAddresses(t *testing.T) {
	r := gin.New()
	r.GET("/", middleware.GlobalRateLimit(middleware.NewRateLimiter(1, time.Minute)), func(c *gin.Context) { c.Status(http.StatusNoContent) })
	for i, addr := range []string{"192.0.2.1:1234", "192.0.2.2:1234"} {
		req := httptest.NewRequest("GET", "/", nil)
		req.RemoteAddr = addr
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if i == 0 && rec.Code != http.StatusNoContent || i == 1 && rec.Code != http.StatusTooManyRequests {
			t.Fatalf("request %d: %d", i, rec.Code)
		}
	}
}
