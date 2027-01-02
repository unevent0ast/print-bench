package main

import (
	"testing"
	"time"
)

func TestStartLog(t *testing.T) {
	var s startLog
	now := time.Now()
	p := func(state string, n, layer float64) PrinterStatus {
		return PrinterStatus{OK: true, State: state, Nozzle: n, Layer: layer, Layers: 80}
	}
	s.add(p("printing", 260, 30), now)
	if s.on {
		t.Error("recorded a print that was already under way")
	}
	s.add(p("ready", 22, 0), now)
	s.add(p("printing", 22, 80), now.Add(time.Second)) // the last print's layer, still showing
	s.add(p("printing", 22, 80), now.Add(2*time.Second))
	s.add(p("printing", 264, 1), now.Add(3*time.Second))
	if len(s.rows) != 3 {
		t.Errorf("want a heading and 2 rows, got %d", len(s.rows))
	}
	if !s.add(p("printing", 264, 3), now.Add(4*time.Second)) {
		t.Error("should finish at layer 3")
	}
	if s.add(p("printing", 264, 4), now.Add(5*time.Second)) || len(s.rows) != 4 {
		t.Error("kept going after it was done")
	}
	s.add(p("completed", 264, 80), now)
	s.add(p("printing", 30, 0), now)
	if len(s.rows) != 2 {
		t.Error("didn't start over for the next print")
	}
}
