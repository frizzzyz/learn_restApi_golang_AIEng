package security_test

import (
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"

	"pos-api/internal/security"
)

func TestTokenIssueAndParse(t *testing.T) {
	manager := security.NewTokenManager("secret-uji-yang-cukup-panjang-123456", time.Hour)

	token, expiresAt, err := manager.Issue(12, "Sari", "cashier")
	if err != nil {
		t.Fatalf("issue gagal: %v", err)
	}
	if token == "" {
		t.Fatal("token kosong")
	}
	if time.Until(expiresAt) <= 0 {
		t.Fatal("masa berlaku token harus di masa depan")
	}

	claims, err := manager.Parse(token)
	if err != nil {
		t.Fatalf("parse gagal: %v", err)
	}
	if claims.Subject != "12" {
		t.Fatalf("subject salah: %q", claims.Subject)
	}
	if claims.Role != "cashier" {
		t.Fatalf("role salah: %q", claims.Role)
	}
	if claims.Name != "Sari" {
		t.Fatalf("nama salah: %q", claims.Name)
	}
	if claims.Issuer != "pos-api" {
		t.Fatalf("issuer salah: %q", claims.Issuer)
	}
	second, _, err := manager.Issue(12, "Sari", "cashier")
	if err != nil || second == token || claims.ID == "" {
		t.Fatal("each login needs a distinct session token")
	}
}

func TestTokenRejectedWithOtherSecret(t *testing.T) {
	issuer := security.NewTokenManager("secret-uji-yang-cukup-panjang-123456", time.Hour)
	other := security.NewTokenManager("secret-lain-yang-juga-panjang-654321", time.Hour)

	token, _, err := issuer.Issue(1, "Owner", "owner")
	if err != nil {
		t.Fatalf("issue gagal: %v", err)
	}
	if _, err := other.Parse(token); err == nil {
		t.Fatal("token dengan tanda tangan lain harus ditolak")
	}
}

func TestTokenRejectedWhenExpired(t *testing.T) {
	manager := security.NewTokenManager("secret-uji-yang-cukup-panjang-123456", -time.Second)

	token, _, err := manager.Issue(1, "Owner", "owner")
	if err != nil {
		t.Fatalf("issue gagal: %v", err)
	}
	if _, err := manager.Parse(token); err == nil {
		t.Fatal("token kedaluwarsa harus ditolak")
	}
}

func TestTokenRejectsWrongSigningMethod(t *testing.T) {
	manager := security.NewTokenManager("secret-uji-yang-cukup-panjang-123456", time.Hour)

	unsigned := jwt.NewWithClaims(jwt.SigningMethodNone, jwt.RegisteredClaims{
		Issuer:    "pos-api",
		Subject:   "1",
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	})
	raw, err := unsigned.SignedString(jwt.UnsafeAllowNoneSignatureType)
	if err != nil {
		t.Fatalf("buat token none gagal: %v", err)
	}

	if _, err := manager.Parse(raw); err == nil {
		t.Fatal("token tanpa tanda tangan harus ditolak")
	}
}
