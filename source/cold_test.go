package main

import (
	"testing"
	"time"
)

func TestCold(t *testing.T) {
	at := func(m float64) time.Time { return time.Unix(1e9, 0).Add(time.Duration(m * float64(time.Minute))) }
	run := func(f func(m float64) PrinterStatus) bool {
		var c coldWatch
		hit := false
		for m := 0.0; m < 12; m += .2 {
			hit = c.check("a", f(m), at(m)) || hit
		}
		return hit
	}
	if !run(func(m float64) PrinterStatus { return PrinterStatus{State: "printing", Nozzle: 21, Bed: 20} }) {
		t.Error("missed a frozen printer")
	}
	if !run(func(m float64) PrinterStatus { return PrinterStatus{State: "busy", Nozzle: 58 - 3*m, Bed: 38 - m} }) {
		t.Error("missed a frozen printer that was cooling")
	}
	if run(func(m float64) PrinterStatus { return PrinterStatus{State: "heating", Nozzle: 21, Bed: 20 + 4*m} }) {
		t.Error("slow bed heating isn't frozen")
	}
	if run(func(m float64) PrinterStatus { return PrinterStatus{State: "paused", Nozzle: 21, Bed: 20} }) {
		t.Error("paused isn't frozen")
	}
	if run(func(m float64) PrinterStatus {
		return PrinterStatus{State: "printing", Nozzle: 21, Bed: 20, Progress: .1}
	}) {
		t.Error("moving isn't frozen")
	}
}
