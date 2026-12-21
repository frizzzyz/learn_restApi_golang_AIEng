package service_test

import (
	"context"
	"testing"
	"time"

	"pos-api/internal/apperr"
	"pos-api/internal/dto"
	"pos-api/internal/model"
	"pos-api/internal/repository"
	"pos-api/internal/security"
	"pos-api/internal/service"
)

type fakeUserRepo struct {
	sessionHash    string
	create         func(*model.User) error
	updateStatus   func(*model.User) error
	findByEmail    func(string) (*model.User, error)
	findByID       func(uint64) (*model.User, error)
	findRoleByName func(string) (*model.Role, error)
	list           func(repository.UserFilter) ([]model.User, int64, error)
	countOwners    func(uint64) (int64, error)
}

func (f *fakeUserRepo) CreateSession(_ context.Context, _ *model.User, hash string, _ time.Time) error {
	f.sessionHash = hash
	return nil
}
func (f *fakeUserRepo) ValidSession(_ context.Context, _ uint64, hash string) (bool, error) {
	return hash == f.sessionHash && hash != "", nil
}
func (f *fakeUserRepo) RevokeSession(_ context.Context, _ uint64, _ string) error {
	f.sessionHash = ""
	return nil
}

func (f *fakeUserRepo) Create(_ context.Context, u *model.User) error {
	if f.create == nil {
		return nil
	}
	return f.create(u)
}

func (f *fakeUserRepo) UpdateStatus(_ context.Context, u *model.User) error {
	if f.updateStatus == nil {
		return nil
	}
	return f.updateStatus(u)
}

func (f *fakeUserRepo) UpdatePassword(context.Context, *model.User) error { return nil }

func (f *fakeUserRepo) CountActiveOwnersExcept(_ context.Context, id uint64) (int64, error) {
	if f.countOwners == nil {
		return 0, nil
	}
	return f.countOwners(id)
}

func (f *fakeUserRepo) FindByEmail(_ context.Context, email string) (*model.User, error) {
	if f.findByEmail == nil {
		return nil, nil
	}
	return f.findByEmail(email)
}

func (f *fakeUserRepo) FindByID(_ context.Context, id uint64) (*model.User, error) {
	if f.findByID == nil {
		return nil, apperr.NotFound("pengguna tidak ditemukan")
	}
	return f.findByID(id)
}

func (f *fakeUserRepo) FindRoleByName(_ context.Context, name string) (*model.Role, error) {
	if f.findRoleByName == nil {
		return nil, apperr.NotFound("role tidak ditemukan")
	}
	return f.findRoleByName(name)
}

func (f *fakeUserRepo) List(_ context.Context, filter repository.UserFilter) ([]model.User, int64, error) {
	if f.list == nil {
		return nil, 0, nil
	}
	return f.list(filter)
}

func tokenManager() *security.TokenManager {
	return security.NewTokenManager("secret-uji-yang-cukup-panjang-123456", time.Hour)
}

func activeUser(t *testing.T, email, password, role string) *model.User {
	t.Helper()
	hash, err := security.HashPassword(password)
	if err != nil {
		t.Fatalf("hash gagal: %v", err)
	}
	return &model.User{
		ID:           4,
		Name:         "Sari",
		Email:        email,
		PasswordHash: hash,
		IsActive:     true,
		Role:         &model.Role{ID: 3, Name: role},
	}
}

func TestLoginSucceedsWithCaseInsensitiveEmail(t *testing.T) {
	user := activeUser(t, "sari@toko.test", "rahasia123", model.RoleCashier)
	var lookedUp string
	repo := &fakeUserRepo{findByEmail: func(email string) (*model.User, error) {
		lookedUp = email
		return user, nil
	}}
	svc := service.NewAuthService(repo, tokenManager())

	result, err := svc.Login(context.Background(), dto.LoginRequest{
		Email:    "  Sari@Toko.Test ",
		Password: "rahasia123",
	})
	if err != nil {
		t.Fatalf("login seharusnya berhasil: %v", err)
	}
	if lookedUp != "sari@toko.test" {
		t.Fatalf("email harus dinormalisasi, dapat %q", lookedUp)
	}
	if result.Token == "" || result.TokenType != "Bearer" {
		t.Fatalf("token login tidak lengkap: %+v", result)
	}
	if result.User.Role != model.RoleCashier {
		t.Fatalf("role response salah: %q", result.User.Role)
	}

	claims, err := tokenManager().Parse(result.Token)
	if err != nil {
		t.Fatalf("token hasil login tidak bisa dibaca: %v", err)
	}
	if claims.Role != model.RoleCashier {
		t.Fatalf("role di token salah: %q", claims.Role)
	}
	if repo.sessionHash == result.Token || repo.sessionHash != security.TokenHash(result.Token) {
		t.Fatal("session must store the token digest only")
	}
	if err := svc.Logout(context.Background(), user.ID, repo.sessionHash); err != nil {
		t.Fatal(err)
	}
	if valid, _ := repo.ValidSession(context.Background(), user.ID, security.TokenHash(result.Token)); valid {
		t.Fatal("logged-out session remained valid")
	}
}

func TestLoginRejectsUnknownEmailWithSameMessage(t *testing.T) {
	repo := &fakeUserRepo{findByEmail: func(string) (*model.User, error) { return nil, nil }}
	svc := service.NewAuthService(repo, tokenManager())

	_, err := svc.Login(context.Background(), dto.LoginRequest{
		Email:    "tidak-ada@toko.test",
		Password: "apa-saja",
	})
	assertErrorKind(t, err, apperr.KindUnauthorized)
}

func TestLoginRejectsWrongPassword(t *testing.T) {
	user := activeUser(t, "sari@toko.test", "rahasia123", model.RoleCashier)
	repo := &fakeUserRepo{findByEmail: func(string) (*model.User, error) { return user, nil }}
	svc := service.NewAuthService(repo, tokenManager())

	_, err := svc.Login(context.Background(), dto.LoginRequest{
		Email:    "sari@toko.test",
		Password: "salah",
	})
	assertErrorKind(t, err, apperr.KindUnauthorized)
}

func TestLoginRejectsInactiveUserAfterPasswordCheck(t *testing.T) {
	user := activeUser(t, "sari@toko.test", "rahasia123", model.RoleCashier)
	user.IsActive = false
	repo := &fakeUserRepo{findByEmail: func(string) (*model.User, error) { return user, nil }}
	svc := service.NewAuthService(repo, tokenManager())

	_, err := svc.Login(context.Background(), dto.LoginRequest{
		Email:    "sari@toko.test",
		Password: "rahasia123",
	})
	assertErrorKind(t, err, apperr.KindForbidden)
}

func TestCreateUserRejectsDuplicateEmail(t *testing.T) {
	repo := &fakeUserRepo{
		findRoleByName: func(string) (*model.Role, error) {
			return &model.Role{ID: 3, Name: model.RoleCashier}, nil
		},
		findByEmail: func(string) (*model.User, error) {
			return &model.User{ID: 7}, nil
		},
	}
	svc := service.NewUserService(repo)

	_, err := svc.Create(context.Background(), dto.CreateUserRequest{
		Name:     "Sari",
		Email:    "sari@toko.test",
		Password: "rahasia123",
		Role:     model.RoleCashier,
	})
	assertFieldError(t, err, apperr.KindConflict, "email")
}

func TestCreateUserStoresHashNotPlainPassword(t *testing.T) {
	var saved *model.User
	repo := &fakeUserRepo{
		findRoleByName: func(name string) (*model.Role, error) {
			return &model.Role{ID: 2, Name: name}, nil
		},
		create: func(u *model.User) error {
			saved = u
			return nil
		},
	}
	svc := service.NewUserService(repo)

	_, err := svc.Create(context.Background(), dto.CreateUserRequest{
		Name:     "  Sari ",
		Email:    " SARI@toko.test ",
		Password: "rahasia123",
		Role:     "CASHIER",
	})
	if err != nil {
		t.Fatalf("buat pengguna seharusnya berhasil: %v", err)
	}
	if saved == nil {
		t.Fatal("pengguna tidak disimpan")
	}
	if saved.PasswordHash == "rahasia123" || saved.PasswordHash == "" {
		t.Fatal("password harus disimpan sebagai hash")
	}
	if saved.Email != "sari@toko.test" {
		t.Fatalf("email harus huruf kecil, dapat %q", saved.Email)
	}
	if saved.Name != "Sari" {
		t.Fatalf("nama harus dirapikan, dapat %q", saved.Name)
	}
	if saved.RoleID != 2 {
		t.Fatalf("role id salah: %d", saved.RoleID)
	}
}

func TestCreateUserRejectsUnknownRole(t *testing.T) {
	svc := service.NewUserService(&fakeUserRepo{})

	_, err := svc.Create(context.Background(), dto.CreateUserRequest{
		Name:     "Sari",
		Email:    "sari@toko.test",
		Password: "rahasia123",
		Role:     "superadmin",
	})
	assertFieldError(t, err, apperr.KindValidation, "role")
}

func assertErrorKind(t *testing.T, err error, kind apperr.Kind) {
	t.Helper()

	appErr, ok := err.(*apperr.Error)
	if !ok {
		t.Fatalf("harus mengembalikan apperr, dapat %v", err)
	}
	if appErr.Kind != kind {
		t.Fatalf("kind salah: dapat %d, mau %d (%v)", appErr.Kind, kind, err)
	}
}
