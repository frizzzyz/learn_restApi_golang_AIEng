package handler

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"pos-api/internal/dto"
	"pos-api/internal/middleware"
	"pos-api/internal/response"
	"pos-api/internal/service"
	"pos-api/internal/sop"
)

type Guide struct{ service *service.GuideService }

func NewGuide(s *service.GuideService) *Guide { return &Guide{s} }
func (h *Guide) Get(c *gin.Context) {
	actor, _ := middleware.CurrentUser(c)
	v, err := h.service.Guide(c.Request.Context(), c.Query("page"), actor.Role)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "panduan terbit", v)
}
func (h *Guide) CreateSource(c *gin.Context) {
	var req dto.SOPSourceRequest
	if !bindJSON(c, &req) {
		return
	}
	actor, _ := middleware.CurrentUser(c)
	v, err := h.service.CreateSource(c.Request.Context(), actor.ID, req)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusCreated, "sumber disamarkan lokal; wajib ditinjau", gin.H{"source": v, "masking_version": sop.MaskingVersion})
}
func (h *Guide) Sources(c *gin.Context) {
	v, err := h.service.Sources(c.Request.Context())
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "sumber SOP", v)
}
func (h *Guide) Preview(c *gin.Context) {
	var req dto.SOPPreviewRequest
	if !bindJSON(c, &req) {
		return
	}
	actor, _ := middleware.CurrentUser(c)
	v, err := h.service.Preview(c.Request.Context(), actor.ID, req)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusCreated, "pratinjau pengiriman; belum dikirim", v)
}
func (h *Guide) Drafts(c *gin.Context) {
	v, err := h.service.Drafts(c.Request.Context())
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "draf SOP", v)
}
func (h *Guide) Draft(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	v, err := h.service.Draft(c.Request.Context(), id)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "draf SOP", v)
}
func (h *Guide) Generate(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	var req dto.SOPGenerateRequest
	if !bindJSON(c, &req) {
		return
	}
	v, err := h.service.Generate(c.Request.Context(), id, req)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "draf untuk tinjauan manusia", v)
}
func (h *Guide) Edit(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	var req dto.SOPEditRequest
	if !bindJSON(c, &req) {
		return
	}
	actor, _ := middleware.CurrentUser(c)
	v, err := h.service.Edit(c.Request.Context(), id, actor.ID, req)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "draf disimpan, belum diterbitkan", v)
}
func (h *Guide) Reject(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	var req dto.SOPActionRequest
	if !bindJSON(c, &req) {
		return
	}
	v, err := h.service.Reject(c.Request.Context(), id, req)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "draf ditolak", v)
}
func (h *Guide) Publish(c *gin.Context) {
	id, ok := parseID(c)
	if !ok {
		return
	}
	var req dto.SOPActionRequest
	if !bindJSON(c, &req) {
		return
	}
	actor, _ := middleware.CurrentUser(c)
	v, err := h.service.Publish(c.Request.Context(), id, actor.ID, req)
	if err != nil {
		abortWithError(c, err)
		return
	}
	response.OK(c, http.StatusOK, "panduan diterbitkan", v)
}
