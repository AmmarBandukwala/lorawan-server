package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/fieldnode/lorawan-server/ns/internal/engine"
	"github.com/fieldnode/lorawan-server/ns/internal/lorawan"
)

// writeEngineError maps the engine's errors onto HTTP statuses a client can act
// on. The distinction matters: 404 means provision the device, 409 means it
// exists but cannot receive a frame yet, and neither is worth retrying blindly.
func (s *apiServer) writeEngineError(w http.ResponseWriter, devEUI lorawan.EUI64, err error) {
	switch {
	case errors.Is(err, engine.ErrNotFound):
		// The engine's message names the DevEUI and says what is missing, which
		// is safe to show and far more useful than a bare "not found".
		notFound(w, err.Error())
	case errors.Is(err, engine.ErrPendingDownlinkExists):
		writeError(w, http.StatusConflict,
			"the device already has a downlink waiting; the network server keeps one "+
				"per device so a queue cannot silently reorder application frames. "+
				"DELETE the pending frame first")
	default:
		// Logged in full, reported in general: an internal message can carry SQL
		// or a connection string.
		s.log.Error("API request failed", "dev_eui", devEUI, "err", err)
		writeError(w, http.StatusInternalServerError, msgInternal)
	}
}

// pathDevEUI parses the {dev_eui} path segment. A malformed identifier is the
// client's problem and is reported as such rather than reaching the store.
func pathDevEUI(w http.ResponseWriter, r *http.Request) (lorawan.EUI64, bool) {
	raw := r.PathValue("dev_eui")
	v, err := lorawan.ParseEUI64(raw)
	if err != nil {
		badRequest(w, fmt.Sprintf("dev_eui %q is not 16 hex digits", raw))
		return lorawan.EUI64{}, false
	}
	return v, true
}

// devEUIUnprovisioned is the 404 body for a device the store does not have.
// The wording is part of the outward contract — the MCP client maps it to a
// named error — so it is spelled once here.
func devEUIUnprovisioned(eui lorawan.EUI64) string {
	return "dev_eui " + eui.String() + " is not provisioned"
}

// listHistoryQuery parses the query shared by the history endpoints (events and
// uplinks): an optional limit, refused unless it is a positive number, and an
// optional DevEUI filter, refused unless it parses. Refusing a malformed filter
// rather than passing it down matters — the store would answer with an empty
// list, and "nothing happened" is a very different claim from "you asked for a
// device that does not exist".
func listHistoryQuery(w http.ResponseWriter, r *http.Request) (limit int, devEUI string, ok bool) {
	limit = 50
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			badRequest(w, "limit must be a positive number")
			return 0, "", false
		}
		limit = n
	}
	devEUI = strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("dev_eui")))
	if devEUI != "" {
		if _, err := lorawan.ParseEUI64(devEUI); err != nil {
			badRequest(w, msgDevEUIHex)
			return 0, "", false
		}
	}
	return limit, devEUI, true
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		// The status line is already on the wire; logging is all that is left.
		slog.Default().Error("encode the API response", "err", err)
	}
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

// Failure messages for this API's 5xx responses.
//
// Unlike the console API, which returns snake_case codes a client can switch on,
// this API returns a sentence: its audience is an operator reading a curl
// response or a log line while debugging a live link, and "device store
// unavailable" tells them more than "device_query_failed" does. They are named
// here so the same failure always reads the same way, and so the wording of a
// failure that appears in four handlers is changed in one place.
//
// None of them repeats the internal error, which is logged in full: it can carry
// SQL or a connection string.
const (
	msgInternal         = "internal error"
	msgStoreUnavailable = "device store unavailable"
	msgDeviceSaveFailed = "device could not be saved"
	msgDeviceDeleteFail = "device could not be deleted"
	msgDeviceListFailed = "device list unavailable"
	msgEventListFailed  = "event history unavailable"
	msgDevEUIHex        = "dev_eui must be 16 hexadecimal characters"
)

func badRequest(w http.ResponseWriter, msg string) { writeError(w, http.StatusBadRequest, msg) }
func notFound(w http.ResponseWriter, msg string)   { writeError(w, http.StatusNotFound, msg) }

func unauthorized(w http.ResponseWriter, msg string) {
	// WWW-Authenticate makes a browser or curl report the reason instead of
	// failing with an opaque connection error.
	w.Header().Set("WWW-Authenticate", `Bearer realm="fieldnode-ns"`)
	writeError(w, http.StatusUnauthorized, msg)
}
