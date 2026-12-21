package handler

import (
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"pos-api/internal/dto"
	"pos-api/internal/middleware"
	"pos-api/internal/response"
	"pos-api/internal/security"
	"pos-api/internal/service"
)

type Auth struct {
	service  *service.AuthService
	accounts *middleware.RateLimiter
}

func (h *Auth) Logout(c *gin.Context) {
	user, ok := middleware.CurrentUser(c)
	if !ok {
		response.Fail(c, http.StatusUnauthorized, "sesi tidak berlaku")
		return
	}
	if err := h.service.Logout(c.Request.Context(), user.ID, user.TokenHash); err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "logout berhasil", nil)
}

func NewAuth(svc *service.AuthService, accounts *middleware.RateLimiter) *Auth {
	return &Auth{service: svc, accounts: accounts}
}

func (h *Auth) Login(c *gin.Context) {
	var req dto.LoginRequest
	if !bindJSON(c, &req) {
		return
	}

	// Keyed by a digest so the limiter never stores account emails.
	accountKey := security.TokenHash(strings.ToLower(strings.TrimSpace(req.Email)))
	if h.accounts != nil && !h.accounts.CanAttempt(accountKey) {
		c.Header("Retry-After", h.accounts.RetryAfterSeconds())
		response.Fail(c, http.StatusTooManyRequests, "terlalu banyak percobaan login untuk akun ini, coba lagi nanti")
		return
	}

	result, err := h.service.Login(c.Request.Context(), req)
	if err != nil {
		if h.accounts != nil && errors.Is(err, service.ErrInvalidCredentials) {
			h.accounts.Allow(accountKey)
		}
		abortWithError(c, err)
		return
	}
	if h.accounts != nil {
		h.accounts.Reset(accountKey)
	}
	response.OK(c, http.StatusOK, "login berhasil", result)
}
