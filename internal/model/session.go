package model

import "time"

type Session struct {
	TokenHash string `gorm:"primaryKey"`
	UserID    uint64
	ExpiresAt time.Time
}
