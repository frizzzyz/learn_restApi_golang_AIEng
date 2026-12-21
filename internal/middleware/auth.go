package middleware

import (
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"pos-api/internal/apperr"
	"pos-api/internal/repository"
	"pos-api/internal/response"
	"pos-api/internal/security"
)

const userContextKey = "auth_user"

// AuthUser adalah data pengguna yang sudah diverifikasi pada request ini.
type AuthUser struct {
	ID        uint64
	Name      string
	Role      string
	TokenHash string
}

// Auth memverifikasi Bearer token, lalu memuat ulang pengguna dari database.
// Dengan begitu pengguna yang dinonaktifkan langsung kehilangan akses tanpa
// menunggu token kedaluwarsa.
func Auth(tokens *security.TokenManager, users repository.UserRepository) gin.HandlerFunc {
	return func(c *gin.Context) {
		rawToken, ok := bearerToken(c.GetHeader("Authorization"))
		if !ok {
			response.Fail(c, http.StatusUnauthorized, "token tidak ditemukan", response.FieldError{
				Field:   "authorization",
				Message: "sertakan header Authorization: Bearer <token>",
			})
			return
		}

		claims, err := tokens.Parse(rawToken)
		if err != nil {
			response.Fail(c, http.StatusUnauthorized, "token tidak valid")
			return
		}

		userID, err := strconv.ParseUint(claims.Subject, 10, 64)
		if err != nil || userID == 0 {
			response.Fail(c, http.StatusUnauthorized, "token tidak valid")
			return
		}

		hash := security.TokenHash(rawToken)
		valid, err := users.ValidSession(c.Request.Context(), userID, hash)
		if err != nil {
			log.Printf("auth: gagal memeriksa sesi")
			response.Fail(c, http.StatusInternalServerError, "terjadi kesalahan pada server")
			return
		}
		if !valid {
			response.Fail(c, http.StatusUnauthorized, "sesi tidak berlaku, silakan login ulang")
			return
		}
		user, err := users.FindByID(c.Request.Context(), userID)
		if err != nil {
			var appErr *apperr.Error
			if errors.As(err, &appErr) && appErr.Kind == apperr.KindNotFound {
				response.Fail(c, http.StatusUnauthorized, "sesi tidak berlaku, silakan login ulang")
				return
			}
			log.Printf("auth: gagal memuat pengguna")
			response.Fail(c, http.StatusInternalServerError, "terjadi kesalahan pada server")
			return
		}

		if !user.IsActive {
			response.Fail(c, http.StatusForbidden, "akun tidak aktif, hubungi owner")
			return
		}
		if user.Role == nil {
			response.Fail(c, http.StatusForbidden, "role pengguna tidak dikenal")
			return
		}

		c.Set(userContextKey, AuthUser{ID: user.ID, Name: user.Name, Role: user.Role.Name, TokenHash: hash})
		c.Next()
	}
}

// RequireRole hanya mengizinkan role yang disebut. Wajib dipasang setelah Auth.
func RequireRole(roles ...string) gin.HandlerFunc {
	allowed := make(map[string]struct{}, len(roles))
	for _, role := range roles {
		allowed[role] = struct{}{}
	}

	return func(c *gin.Context) {
		user, ok := CurrentUser(c)
		if !ok {
			response.Fail(c, http.StatusUnauthorized, "token tidak ditemukan")
			return
		}
		if _, ok := allowed[user.Role]; !ok {
			response.Fail(c, http.StatusForbidden, "role Anda tidak boleh melakukan tindakan ini")
			return
		}
		c.Next()
	}
}

func CurrentUser(c *gin.Context) (AuthUser, bool) {
	value, exists := c.Get(userContextKey)
	if !exists {
		return AuthUser{}, false
	}
	user, ok := value.(AuthUser)
	return user, ok
}

func bearerToken(header string) (string, bool) {
	scheme, token, found := strings.Cut(strings.TrimSpace(header), " ")
	if !found || !strings.EqualFold(scheme, "Bearer") {
		return "", false
	}
	token = strings.TrimSpace(token)
	return token, token != ""
}
