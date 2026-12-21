package database

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func TestSafeErrorDoesNotIncludeDriverDetails(t *testing.T) {
	err := SafeError(errors.New("synthetic private row content"))
	if err == nil || strings.Contains(err.Error(), "synthetic") {
		t.Fatal("driver detail was retained")
	}
	if SafeError(nil) != nil || !errors.Is(SafeError(context.Canceled), context.Canceled) {
		t.Fatal("nil or cancellation semantics changed")
	}
}
