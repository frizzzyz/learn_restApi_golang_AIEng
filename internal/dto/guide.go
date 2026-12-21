package dto

type SOPSourceRequest struct {
	Text    string   `json:"text" binding:"required,max=20000"`
	Redact  []string `json:"redact" binding:"max=500,dive,required,max=256"`
	SOPOnly bool     `json:"sop_only" binding:"required"`
}
type SOPPreviewRequest struct {
	Page      string   `json:"page" binding:"required,oneof=tables payment"`
	Role      string   `json:"role" binding:"required,oneof=owner admin cashier"`
	SourceIDs []uint64 `json:"source_ids" binding:"required,min=1,max=10,dive,min=1"`
}
type SOPGenerateRequest struct {
	Revision        int64  `json:"revision" binding:"required,min=1"`
	ReviewedPayload string `json:"reviewed_payload" binding:"required"`
	ConfirmSend     bool   `json:"confirm_send" binding:"required"`
	SOPOnly         bool   `json:"sop_only" binding:"required"`
}
type SOPActionRequest struct {
	Revision int64 `json:"revision" binding:"required,min=1"`
	Confirm  bool  `json:"confirm" binding:"required"`
}
type SOPEditRequest struct {
	Revision int64  `json:"revision" binding:"required,min=1"`
	Body     string `json:"body" binding:"required,max=20000"`
}
