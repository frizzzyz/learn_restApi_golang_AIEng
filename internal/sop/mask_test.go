package sop

import (
	"strings"
	"testing"
)

func TestMaskLocalSensitiveSpans(t *testing.T) {
	got, err := Mask("Hubungi NAMA SINTETIS di sample@example.test atau +62 812-3456-7890. Gunakan 2 langkah.", []string{"nama sintetis", "sample"})
	if err != nil {
		t.Fatal(err)
	}
	want := "Hubungi [DISAMARKAN] di [DISAMARKAN] atau [DISAMARKAN]. Gunakan 2 langkah."
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestMaskRejectsCredentialsBeforeRedaction(t *testing.T) {
	for _, text := range []string{
		"api_key=fake-synthetic", "Bearer synthetic-value",
		"ｐａｓｓｗｏｒｄ＝synthetic", "sec\u200bret=synthetic",
		"-----BEGIN PRIVATE KEY-----", "https://synthetic:synthetic@example.test",
		"kontrol\x00", "",
	} {
		if _, err := Mask(text, []string{text}); err == nil {
			t.Fatalf("accepted %q", text)
		}
	}
}

func TestMaskUnicodeAndBounds(t *testing.T) {
	got, err := Mask("０８１２３４５６７８９ dan nama\u200b sintetis", []string{"nama sintetis"})
	if err != nil || strings.Contains(got, "081") || strings.Contains(got, "nama") {
		t.Fatalf("%q %v", got, err)
	}
	for _, input := range []struct {
		text   string
		redact []string
	}{
		{strings.Repeat("x", 80001), nil}, {"SOP", []string{" "}}, {"SOP", []string{strings.Repeat("x", 257)}},
	} {
		if _, err := Mask(input.text, input.redact); err == nil {
			t.Fatal("invalid input accepted")
		}
	}
}

func TestResponseRejectsToolCallsTruncationAndBlockedContent(t *testing.T) {
	for _, body := range []string{
		`{}`,
		`{"candidates":[{"finishReason":"MAX_TOKENS","content":{"role":"model","parts":[{"text":"partial"}]}}]}`,
		`{"candidates":[{"finishReason":"STOP","content":{"role":"model","parts":[{"functionCall":{"name":"checkout"}}]}}]}`,
		`{"candidates":[{"finishReason":"STOP","safetyRatings":[{"blocked":true}],"content":{"role":"model","parts":[{"text":"blocked"}]}}]}`,
		`{"promptFeedback":{"blockReason":"SAFETY"},"candidates":[]}`,
		`{"candidates":[{"finishReason":"STOP","content":{"role":"model","parts":[{"text":"thought","thought":true}]}}]}`,
	} {
		if _, err := responseText([]byte(body)); err == nil {
			t.Fatalf("accepted %s", body)
		}
	}
	got, err := responseText([]byte(`{"candidates":[{"finishReason":"STOP","content":{"role":"model","parts":[{"text":"Periksa "},{"text":"pesanan."}]}}]}`))
	if err != nil || got != "Periksa pesanan." {
		t.Fatalf("%q %v", got, err)
	}
}
