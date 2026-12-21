package sop

import (
	"errors"
	"regexp"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

const MaskingVersion = "go-local-v1"
const marker = "[DISAMARKAN]"

var credential = regexp.MustCompile(`(?i)-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+\S+|\b(?:[a-z][a-z0-9]*_)*(?:api[_ -]?key|password|passwd|secret|access[_ -]?token|refresh[_ -]?token|authorization)\b["']?\s*[:=]\s*\S+|\bAIza[0-9A-Za-z_-]{20,}|\bsk-[0-9A-Za-z_-]{12,}|\bgh[pousr]_[0-9A-Za-z]{20,}|\beyJ[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+|\b[a-z][a-z0-9+.-]*://[^/\s:@]+:[^/\s@]+@`)
var email = regexp.MustCompile(`[\pL\pN_.!#$%&'*+/=?^` + "`" + `{|}~-]+@[\pL\pN_-]+(?:\.[\pL\pN_-]+)+`)
var number = regexp.MustCompile(`(?:\+|\()?\p{Nd}[\p{Nd} .()/-]*`)

func normalize(text string) (string, error) {
	if !utf8.ValidString(text) {
		return "", errors.New("teks harus UTF-8")
	}
	text = norm.NFKC.String(text)
	var out strings.Builder
	for _, c := range text {
		if unicode.IsControl(c) && c != '\n' && c != '\r' && c != '\t' {
			return "", errors.New("karakter kontrol tidak didukung")
		}
		if !unicode.Is(unicode.Cf, c) {
			out.WriteRune(c)
		}
	}
	return out.String(), nil
}

// This mirrors the CLI masker; overlapping spans are merged before replacement.
func Mask(text string, redact []string) (string, error) {
	if len(text) > 80000 || len(redact) > 500 {
		return "", errors.New("materi terlalu besar")
	}
	text, err := normalize(text)
	if err != nil {
		return "", err
	}
	if strings.TrimSpace(text) == "" {
		return "", errors.New("materi kosong")
	}
	if credential.MatchString(text) {
		return "", errors.New("materi ditolak karena pola kredensial")
	}
	spans := email.FindAllStringIndex(text, -1)
	for _, span := range number.FindAllStringIndex(text, -1) {
		v := strings.TrimRight(text[span[0]:span[1]], " .()/-")
		digits := 0
		for _, c := range v {
			if unicode.IsDigit(c) {
				digits++
			}
		}
		if digits >= 7 {
			spans = append(spans, []int{span[0], span[0] + len(v)})
		}
	}
	for _, value := range redact {
		if utf8.RuneCountInString(value) > 256 {
			return "", errors.New("nilai redact terlalu panjang")
		}
		value, err = normalize(value)
		if err != nil {
			return "", err
		}
		value = strings.TrimSpace(value)
		if value == "" {
			return "", errors.New("nilai redact kosong")
		}
		re := regexp.MustCompile("(?i)" + regexp.QuoteMeta(value))
		spans = append(spans, re.FindAllStringIndex(text, -1)...)
	}
	sort.Slice(spans, func(i, j int) bool { return spans[i][0] < spans[j][0] })
	merged := make([][]int, 0, len(spans))
	for _, span := range spans {
		if len(merged) > 0 && span[0] <= merged[len(merged)-1][1] {
			if span[1] > merged[len(merged)-1][1] {
				merged[len(merged)-1][1] = span[1]
			}
		} else {
			merged = append(merged, span)
		}
	}
	var out strings.Builder
	offset := 0
	for _, span := range merged {
		out.WriteString(text[offset:span[0]])
		out.WriteString(marker)
		offset = span[1]
	}
	out.WriteString(text[offset:])
	return out.String(), nil
}
