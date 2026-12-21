package handler

import (
	"errors"
	"log"
	"net/http"

	"github.com/gin-gonic/gin"

	"pos-api/internal/apperr"
	"pos-api/internal/response"
)

func abortWithError(c *gin.Context, err error) {
	var appErr *apperr.Error
	if errors.As(err, &appErr) {
		status := http.StatusInternalServerError
		switch appErr.Kind {
		case apperr.KindValidation:
			status = http.StatusBadRequest
		case apperr.KindUnauthorized:
			status = http.StatusUnauthorized
		case apperr.KindForbidden:
			status = http.StatusForbidden
		case apperr.KindNotFound:
			status = http.StatusNotFound
		case apperr.KindConflict:
			status = http.StatusConflict
		}

		fields := make([]response.FieldError, 0, len(appErr.Fields))
		for _, field := range appErr.Fields {
			fields = append(fields, response.FieldError{Field: field.Field, Message: field.Message})
		}

		response.Fail(c, status, appErr.Message, fields...)
		return
	}

	log.Printf("error internal %s %s", c.Request.Method, c.FullPath())
	response.Fail(c, http.StatusInternalServerError, "terjadi kesalahan pada server")
}
