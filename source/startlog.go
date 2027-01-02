package main

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// startLog writes down what the printer reports while a print gets ready, until layer 3. The live
// view is timed from it. It holds temperatures, layers and times, and nothing about the person.
type startLog struct {
	on    bool
	began time.Time
	last  string
	rows  []string
}

func (s *startLog) add(st PrinterStatus, now time.Time) (done bool) {
	if !st.OK {
		return false
	}
	if idleState(st.State) {
		done = s.on && len(s.rows) > 1
		s.on, s.last = false, "idle"
		return done
	}
	if !s.on {
		if s.last != "idle" { // it was already under way when the app opened
			return false
		}
		*s = startLog{on: true, began: now, last: "", rows: []string{"seconds, state, nozzle, nozzle target, plate, plate target, layer, layers, progress, printer's clock"}}
	}
	if len(s.rows) > 900 || s.last == "done" {
		return false
	}
	row := fmt.Sprintf("%s, %.0f, %.0f, %.0f, %.0f, %.0f, %.0f, %.3f, %.0f", st.State, st.Nozzle, st.NozzleT, st.Bed, st.BedT, st.Layer, st.Layers, st.Progress, st.Elapsed)
	if row == s.last {
		return false
	}
	s.last = row
	s.rows = append(s.rows, fmt.Sprintf("%.0f, %s", now.Sub(s.began).Seconds(), row))
	// An old layer number can linger during warm-up, so only count layers once the nozzle is at full heat.
	if st.Layer >= 3 && st.Layer < 10 && st.Nozzle > 170 {
		s.last = "done"
		return true
	}
	return false
}

func (a *App) startLogPath() string { return filepath.Join(filepath.Dir(a.cfgPath()), "start-log.txt") }

func (a *App) startLogRoute(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/startlog", a.api(func(r *http.Request) (any, error) {
		a.mu.Lock()
		defer a.mu.Unlock()
		if s := &a.starts; s.on && len(s.rows) > 1 {
			return Dict{"text": strings.Join(s.rows, "\n")}, nil
		}
		b, _ := os.ReadFile(a.startLogPath())
		return Dict{"text": string(b)}, nil
	}))
}
