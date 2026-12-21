package model

import "time"

type SOPSource struct {
	ID        uint64    `gorm:"primaryKey" json:"id"`
	Text      string    `json:"text"`
	CreatedBy uint64    `json:"created_by"`
	CreatedAt time.Time `json:"created_at"`
}

func (SOPSource) TableName() string { return "sop_sources" }

type SOPDraft struct {
	ID          uint64    `gorm:"primaryKey" json:"id"`
	Page        string    `json:"page"`
	Role        string    `json:"role"`
	SourceIDs   []uint64  `gorm:"serializer:json" json:"source_ids"`
	Payload     string    `json:"payload"`
	Body        string    `json:"body"`
	Status      string    `json:"status"`
	Revision    int64     `json:"revision"`
	BaseVersion int64     `json:"base_version"`
	CreatedBy   uint64    `json:"created_by"`
	PublishedBy *uint64   `json:"published_by"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

func (SOPDraft) TableName() string { return "sop_drafts" }

type Guide struct {
	ID      uint64  `gorm:"primaryKey" json:"-"`
	Page    string  `json:"page"`
	Role    string  `json:"role"`
	Body    string  `json:"body"`
	Version int64   `json:"version"`
	DraftID *uint64 `json:"draft_id"`
}
