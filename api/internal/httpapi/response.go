package httpapi

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

// decodeJSONBody reads a request body into target, refusing a body larger than
// maxBytes, unknown fields, and any content after the first JSON object; each
// refusal is reported as ErrInvalidJSON. Unknown fields are refused rather than
// ignored because a client that misspelled a key would otherwise get a 200 and
// believe the field had been applied, and the trailing check rejects a body that
// is two objects pasted together. It reports whether target was populated from a
// body that passed every check, so a handler that fails here has already answered
// the request and only needs to return.
func decodeJSONBody(w http.ResponseWriter, r *http.Request, maxBytes int64, target any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		writeError(w, http.StatusBadRequest, ErrInvalidJSON)
		return false
	}
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, ErrInvalidJSON)
		return false
	}
	return true
}

func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

func relativeTime(now time.Time, value *time.Time) string {
	if value == nil {
		return "Never"
	}
	age := now.Sub(*value)
	if age < time.Minute {
		return "just now"
	}
	if age < time.Hour {
		return fmt.Sprintf("%d min ago", int(age.Minutes()))
	}
	if age < 24*time.Hour {
		return fmt.Sprintf("%d hours ago", int(age.Hours()))
	}
	return fmt.Sprintf("%d days ago", int(age.Hours()/24))
}
