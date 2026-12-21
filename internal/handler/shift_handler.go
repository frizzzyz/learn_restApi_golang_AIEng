package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"pos-api/internal/dto"
	"pos-api/internal/middleware"
	"pos-api/internal/response"
	"pos-api/internal/service"
)

type Shift struct{ service *service.ShiftService }

func NewShift(s *service.ShiftService) *Shift { return &Shift{s} }
func (h *Shift) Open(c *gin.Context) {
	var req struct {
		Confirm bool `json:"confirm" binding:"required"`
	}
	if !bindJSON(c, &req) {
		return
	}
	actor, _ := middleware.CurrentUser(c)
	v, err := h.service.Open(c.Request.Context(), actor.ID)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusCreated, "shift dibuka", v)
}
func (h *Shift) Current(c *gin.Context) {
	actor, _ := middleware.CurrentUser(c)
	v, err := h.service.Current(c.Request.Context(), actor.ID)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "shift aktif", v)
}
func (h *Shift) Preview(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	var req dto.ShiftPreviewRequest
	if !bindJSON(c, &req) {
		return
	}
	actor, _ := middleware.CurrentUser(c)
	v, err := h.service.Review(c.Request.Context(), id, actor.ID, req.CountedCash, nil, false)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "pratinjau shift", v)
}
func (h *Shift) Close(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	var req dto.ShiftCloseRequest
	if !bindJSON(c, &req) {
		return
	}
	actor, _ := middleware.CurrentUser(c)
	v, err := h.service.Review(c.Request.Context(), id, actor.ID, req.CountedCash, &req.Revision, req.Confirm)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "shift ditutup", v)
}
