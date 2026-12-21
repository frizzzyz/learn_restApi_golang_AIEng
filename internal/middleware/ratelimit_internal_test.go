package middleware

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func TestFailureBudgetCheckDoesNotConsumeAndExpires(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	limiter := NewRateLimiter(5, 30*time.Minute)
	limiter.now = func() time.Time { return now }
	for i := 0; i < 10; i++ {
		if !limiter.CanAttempt("account") {
			t.Fatal("checks consumed the budget")
		}
	}
	if len(limiter.entries) != 0 {
		t.Fatal("checks should not allocate entries")
	}
	for i := 0; i < 5; i++ {
		if !limiter.CanAttempt("account") || !limiter.Allow("account") {
			t.Fatalf("failure %d was blocked early", i)
		}
	}
	if limiter.CanAttempt("account") {
		t.Fatal("five failures did not block")
	}
	now = now.Add(30*time.Minute - time.Nanosecond)
	if limiter.CanAttempt("account") {
		t.Fatal("window expired early")
	}
	now = now.Add(time.Nanosecond)
	if !limiter.CanAttempt("account") || len(limiter.entries) != 0 {
		t.Fatal("expired failure entry was not cleaned up")
	}
	for i := 0; i < 5; i++ {
		limiter.Allow("account")
	}
	limiter.Reset("account")
	if !limiter.CanAttempt("account") || len(limiter.entries) != 0 {
		t.Fatal("successful-login reset did not clear the budget")
	}
}

func TestFailureBudgetKeepsMemoryBound(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	limiter := NewRateLimiter(5, 30*time.Minute)
	limiter.now = func() time.Time { return now }
	for i := 0; i < 10000; i++ {
		if !limiter.Allow(fmt.Sprint(i)) {
			t.Fatal("unexpected capacity rejection")
		}
	}
	if limiter.CanAttempt("new") || limiter.Allow("new") || len(limiter.entries) != 10000 {
		t.Fatal("capacity limit was not preserved")
	}
	now = now.Add(30 * time.Minute)
	if !limiter.CanAttempt("new") || len(limiter.entries) != 0 {
		t.Fatal("capacity did not recover after cleanup")
	}
}

func TestPerUserConcurrencyLimitIsolatesUsers(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	entered := make(chan struct{})
	release := make(chan struct{})
	done := make(chan struct{})
	limit := PerUserConcurrencyLimit(1, "masih berjalan")
	asUser := func(id uint64) gin.HandlerFunc {
		return func(c *gin.Context) {
			c.Set(userContextKey, AuthUser{ID: id})
			c.Next()
		}
	}
	r.GET("/a", asUser(1), limit, func(c *gin.Context) {
		if c.Query("hold") == "true" {
			close(entered)
			<-release
		}
		c.Status(http.StatusNoContent)
	})
	r.GET("/b", asUser(2), limit, func(c *gin.Context) { c.Status(http.StatusNoContent) })

	go func() {
		defer close(done)
		r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/a?hold=true", nil))
	}()
	<-entered

	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/a", nil))
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("same user was not limited: %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/b", nil))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("other user was blocked: %d", rec.Code)
	}

	close(release)
	<-done
	rec = httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/a", nil))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("slot was not released: %d", rec.Code)
	}
}

func TestRateLimiterResetClearsWindow(t *testing.T) {
	limiter := NewRateLimiter(2, time.Minute)
	if !limiter.Allow("akun") || !limiter.Allow("akun") || limiter.Allow("akun") {
		t.Fatal("unexpected allow sequence")
	}
	if limiter.RetryAfterSeconds() != "60" {
		t.Fatalf("retry after = %q", limiter.RetryAfterSeconds())
	}
	limiter.Reset("akun")
	if !limiter.Allow("akun") {
		t.Fatal("reset did not clear the limit")
	}
}
