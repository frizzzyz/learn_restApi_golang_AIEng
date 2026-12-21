package service

import (
	"context"
	"strings"

	"pos-api/internal/apperr"
	"pos-api/internal/dto"
	"pos-api/internal/repository"
	"pos-api/internal/security"
)

type AuthService struct {
	users     repository.UserRepository
	tokens    *security.TokenManager
	dummyHash string
}

var ErrInvalidCredentials error = apperr.Unauthorized("email atau kata sandi salah")

func NewAuthService(users repository.UserRepository, tokens *security.TokenManager) *AuthService {
	// Hash tiruan supaya waktu respons untuk email yang tidak terdaftar
	// kurang lebih sama dengan email yang ada.
	dummyHash, _ := security.HashPassword("dummy-password-untuk-timing")
	return &AuthService{users: users, tokens: tokens, dummyHash: dummyHash}
}

func (s *AuthService) Login(ctx context.Context, req dto.LoginRequest) (dto.LoginResponse, error) {
	email := strings.ToLower(strings.TrimSpace(req.Email))

	user, err := s.users.FindByEmail(ctx, email)
	if err != nil {
		return dto.LoginResponse{}, err
	}

	if user == nil {
		_, _ = security.VerifyPassword(req.Password, s.dummyHash)
		return dto.LoginResponse{}, invalidCredentials()
	}

	valid, err := security.VerifyPassword(req.Password, user.PasswordHash)
	if err != nil {
		return dto.LoginResponse{}, err
	}
	if !valid {
		return dto.LoginResponse{}, invalidCredentials()
	}

	// Pesan berbeda hanya diberikan setelah password terbukti benar,
	// jadi tidak membocorkan email mana yang terdaftar.
	if !user.IsActive {
		return dto.LoginResponse{}, apperr.Forbidden("akun tidak aktif, hubungi owner")
	}
	if user.Role == nil {
		return dto.LoginResponse{}, apperr.Forbidden("role pengguna tidak dikenal")
	}

	token, expiresAt, err := s.tokens.Issue(user.ID, user.Name, user.Role.Name)
	if err != nil {
		return dto.LoginResponse{}, err
	}

	if err := s.users.CreateSession(ctx, user, security.TokenHash(token), expiresAt); err != nil {
		return dto.LoginResponse{}, err
	}
	return dto.LoginResponse{
		Token:     token,
		TokenType: "Bearer",
		ExpiresAt: expiresAt,
		User:      dto.NewUserResponse(user),
	}, nil
}

func (s *AuthService) Logout(ctx context.Context, userID uint64, tokenHash string) error {
	return s.users.RevokeSession(ctx, userID, tokenHash)
}

func invalidCredentials() error {
	return ErrInvalidCredentials
}
