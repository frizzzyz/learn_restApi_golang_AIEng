package repository

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"pos-api/internal/apperr"
	"pos-api/internal/model"
)

type UserFilter struct {
	Search   string
	Role     string
	IsActive *bool
	Page     int
	Limit    int
}

type UserRepository interface {
	CreateSession(context.Context, *model.User, string, time.Time) error
	ValidSession(context.Context, uint64, string) (bool, error)
	RevokeSession(context.Context, uint64, string) error
	Create(ctx context.Context, user *model.User) error
	UpdateStatus(ctx context.Context, user *model.User) error
	UpdatePassword(ctx context.Context, user *model.User) error
	FindByEmail(ctx context.Context, email string) (*model.User, error)
	FindByID(ctx context.Context, id uint64) (*model.User, error)
	FindRoleByName(ctx context.Context, name string) (*model.Role, error)
	List(ctx context.Context, filter UserFilter) ([]model.User, int64, error)
	CountActiveOwnersExcept(ctx context.Context, userID uint64) (int64, error)
}

type userRepository struct {
	db *gorm.DB
}

func NewUserRepository(db *gorm.DB) UserRepository {
	return &userRepository{db: db}
}

func (r *userRepository) Create(ctx context.Context, user *model.User) error {
	err := r.db.WithContext(ctx).Create(user).Error
	return mapWriteError(err, "email sudah dipakai", "email")
}

func (r *userRepository) UpdateStatus(ctx context.Context, user *model.User) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Serialize status changes across API instances before counting owners.
		if err := tx.Exec("SELECT pg_advisory_xact_lock(?)", int64(731208002)).Error; err != nil {
			return err
		}
		if !user.IsActive {
			var current model.User
			if err := tx.Preload("Role").First(&current, user.ID).Error; err != nil {
				return err
			}
			if current.IsActive && current.Role != nil && current.Role.Name == model.RoleOwner {
				others, err := (&userRepository{db: tx}).CountActiveOwnersExcept(ctx, user.ID)
				if err != nil {
					return err
				}
				if others == 0 {
					return apperr.Conflict("harus ada minimal satu owner aktif", apperr.Field{Field: "is_active", Message: "owner aktif terakhir tidak boleh dinonaktifkan"})
				}
			}
		}
		result := tx.
			Model(user).
			Select("IsActive").
			Updates(user)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return apperr.NotFound("pengguna tidak ditemukan")
		}
		return nil
	}, &sql.TxOptions{Isolation: sql.LevelReadCommitted})
}

// Password changes and session revocation commit together, including seed resets.
func (r *userRepository) UpdatePassword(ctx context.Context, user *model.User) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		result := tx.
			Model(user).
			Select("PasswordHash").
			Updates(user)
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return apperr.NotFound("pengguna tidak ditemukan")
		}
		return tx.Where("user_id = ?", user.ID).Delete(&model.Session{}).Error
	})
}

func (r *userRepository) CreateSession(ctx context.Context, user *model.User, hash string, expires time.Time) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var current model.User
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&current, user.ID).Error; err != nil {
			return err
		}
		// A concurrent password reset must not leave a session for the old password.
		if !current.IsActive || current.PasswordHash != user.PasswordHash {
			return apperr.Unauthorized("sesi tidak berlaku, silakan login ulang")
		}
		if err := tx.Where("user_id = ? AND expires_at <= ?", user.ID, time.Now()).Delete(&model.Session{}).Error; err != nil {
			return err
		}
		return tx.Create(&model.Session{TokenHash: hash, UserID: user.ID, ExpiresAt: expires}).Error
	})
}

func (r *userRepository) ValidSession(ctx context.Context, userID uint64, hash string) (bool, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&model.Session{}).Where("token_hash = ? AND user_id = ? AND expires_at > ?", hash, userID, time.Now()).Count(&count).Error
	return count == 1, err
}

func (r *userRepository) RevokeSession(ctx context.Context, userID uint64, hash string) error {
	return r.db.WithContext(ctx).Where("token_hash = ? AND user_id = ?", hash, userID).Delete(&model.Session{}).Error
}

// FindByEmail dipakai saat login, jadi email yang tidak terdaftar bukan error.
func (r *userRepository) FindByEmail(ctx context.Context, email string) (*model.User, error) {
	var user model.User
	err := r.db.WithContext(ctx).
		Preload("Role").
		Where("lower(email) = lower(?)", email).
		First(&user).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *userRepository) FindByID(ctx context.Context, id uint64) (*model.User, error) {
	var user model.User
	err := r.db.WithContext(ctx).
		Preload("Role").
		First(&user, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, apperr.NotFound("pengguna tidak ditemukan")
	}
	if err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *userRepository) FindRoleByName(ctx context.Context, name string) (*model.Role, error) {
	var role model.Role
	err := r.db.WithContext(ctx).Where("name = ?", name).First(&role).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, apperr.NotFound("role tidak ditemukan")
	}
	if err != nil {
		return nil, err
	}
	return &role, nil
}

func (r *userRepository) List(ctx context.Context, filter UserFilter) ([]model.User, int64, error) {
	query := r.db.WithContext(ctx).Model(&model.User{})
	if filter.Search != "" {
		pattern := likePattern(filter.Search)
		query = query.Where("users.name ILIKE ? OR users.email ILIKE ?", pattern, pattern)
	}
	if filter.Role != "" {
		query = query.Joins("JOIN roles ON roles.id = users.role_id").
			Where("roles.name = ?", filter.Role)
	}
	if filter.IsActive != nil {
		query = query.Where("users.is_active = ?", *filter.IsActive)
	}

	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}

	users := make([]model.User, 0, filter.Limit)
	err := query.
		Select("users.*").
		Preload("Role").
		Order("users.name ASC").
		Limit(filter.Limit).
		Offset((filter.Page - 1) * filter.Limit).
		Find(&users).Error
	if err != nil {
		return nil, 0, err
	}
	return users, total, nil
}

// CountActiveOwnersExcept dipakai supaya sistem tidak kehilangan owner aktif
// terakhir saat menonaktifkan pengguna.
func (r *userRepository) CountActiveOwnersExcept(ctx context.Context, userID uint64) (int64, error) {
	var total int64
	err := r.db.WithContext(ctx).
		Model(&model.User{}).
		Joins("JOIN roles ON roles.id = users.role_id").
		Where("roles.name = ? AND users.is_active = TRUE AND users.id <> ?", model.RoleOwner, userID).
		Count(&total).Error
	return total, err
}
