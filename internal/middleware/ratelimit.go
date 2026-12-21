package middleware

import (
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"pos-api/internal/response"
)

type rateEntry struct {
	count int
	start time.Time
}

// RateLimiter membatasi jumlah request per kunci dalam satu jendela waktu.
// Disimpan di memori proses; cukup untuk satu instance API.
type RateLimiter struct {
	mu          sync.Mutex
	entries     map[string]rateEntry
	limit       int
	window      time.Duration
	lastCleanup time.Time
	now         func() time.Time
}

func NewRateLimiter(limit int, window time.Duration) *RateLimiter {
	return &RateLimiter{
		entries: make(map[string]rateEntry),
		limit:   limit,
		window:  window,
		now:     time.Now,
	}
}

func (l *RateLimiter) Allow(key string) bool {
	return l.allow(key, true)
}

// CanAttempt checks the failure budget without charging an unfinished login.
func (l *RateLimiter) CanAttempt(key string) bool {
	return l.allow(key, false)
}

func (l *RateLimiter) allow(key string, record bool) bool {
	now := l.now()

	l.mu.Lock()
	defer l.mu.Unlock()

	if now.Sub(l.lastCleanup) >= l.window {
		for entryKey, entry := range l.entries {
			if now.Sub(entry.start) >= l.window {
				delete(l.entries, entryKey)
			}
		}
		l.lastCleanup = now
	}

	entry, exists := l.entries[key]
	if !exists || now.Sub(entry.start) >= l.window {
		if !exists && len(l.entries) >= 10000 {
			return false
		}
		if record {
			l.entries[key] = rateEntry{count: 1, start: now}
		}
		return true
	}
	if entry.count >= l.limit {
		return false
	}
	if record {
		entry.count++
		l.entries[key] = entry
	}
	return true
}

func (l *RateLimiter) Reset(key string) {
	l.mu.Lock()
	delete(l.entries, key)
	l.mu.Unlock()
}

func (l *RateLimiter) RetryAfterSeconds() string {
	return strconv.Itoa(int(l.window.Seconds()))
}

// ConcurrencyLimit rejects excess work without keeping queued requests in memory.
func ConcurrencyLimit(max int) gin.HandlerFunc {
	slots := make(chan struct{}, max)
	return func(c *gin.Context) {
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
			c.Next()
		default:
			c.Header("Retry-After", "1")
			response.Fail(c, http.StatusTooManyRequests, "server sibuk, coba lagi nanti")
		}
	}
}

// PerUserConcurrencyLimit caps in-flight requests for each authenticated user.
func PerUserConcurrencyLimit(max int, message string) gin.HandlerFunc {
	var mu sync.Mutex
	active := make(map[uint64]int)
	return func(c *gin.Context) {
		user, ok := CurrentUser(c)
		if !ok {
			response.Fail(c, http.StatusUnauthorized, "sesi tidak berlaku")
			return
		}
		mu.Lock()
		if active[user.ID] >= max {
			mu.Unlock()
			c.Header("Retry-After", "1")
			response.Fail(c, http.StatusTooManyRequests, message)
			return
		}
		active[user.ID]++
		mu.Unlock()
		defer func() {
			mu.Lock()
			active[user.ID]--
			if active[user.ID] == 0 {
				delete(active, user.ID)
			}
			mu.Unlock()
		}()
		c.Next()
	}
}

func GlobalRateLimit(limiter *RateLimiter) gin.HandlerFunc {
	return func(c *gin.Context) {
		if !limiter.Allow("global") {
			c.Header("Retry-After", strconv.Itoa(int(limiter.window.Seconds())))
			response.Fail(c, http.StatusTooManyRequests, "terlalu banyak permintaan, coba lagi nanti")
			return
		}
		c.Next()
	}
}

func UserRateLimit(limiter *RateLimiter) gin.HandlerFunc {
	return func(c *gin.Context) {
		user, ok := CurrentUser(c)
		if !ok {
			response.Fail(c, http.StatusUnauthorized, "sesi tidak berlaku")
			return
		}
		if !limiter.Allow(strconv.FormatUint(user.ID, 10)) {
			c.Header("Retry-After", strconv.Itoa(int(limiter.window.Seconds())))
			response.Fail(c, http.StatusTooManyRequests, "terlalu banyak permintaan, coba lagi nanti")
			return
		}
		c.Next()
	}
}

func RateLimit(limiter *RateLimiter, message string) gin.HandlerFunc {
	retryAfter := strconv.Itoa(int(limiter.window.Seconds()))

	return func(c *gin.Context) {
		if !limiter.Allow(c.ClientIP()) {
			c.Header("Retry-After", retryAfter)
			response.Fail(c, http.StatusTooManyRequests, message)
			return
		}
		c.Next()
	}
}
