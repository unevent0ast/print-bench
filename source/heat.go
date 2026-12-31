package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// ---- Preheating ----
// The 5M answers "Success" to every control request, whether or not it did anything. So the only proof
// that it's heating is the temperature going up, and that's what decides what the app says.

const linePort = "8899" // the printer's older text command port

// Warming is what the app knows about a preheat it was asked for.
type Warming struct {
	Step   string   `json:"step"` // asking, trying, heating, failed, cooling, stuck, or empty
	Nozzle int      `json:"nozzle"`
	Bed    int      `json:"bed"`
	Via    string   `json:"via,omitempty"` // which request got it heating
	Log    []string `json:"log,omitempty"` // what was tried, for working out why it failed
}

var heatWait = [2]time.Duration{12 * time.Second, 30 * time.Second}

// lines sends commands to the text port and wants an "ok" for each one.
func (p Printer) lines(cmds ...string) error {
	c, err := net.DialTimeout("tcp", net.JoinHostPort(p.IP, linePort), 4*time.Second)
	if err != nil {
		return errors.New("its command port didn't answer")
	}
	defer c.Close()
	r := bufio.NewReader(c)
	say := func(cmd string) error {
		c.SetDeadline(time.Now().Add(6 * time.Second))
		if _, err := c.Write([]byte("~" + cmd + "\r\n")); err != nil {
			return errors.New("its command port hung up")
		}
		for n := 0; n < 40; n++ {
			l, err := r.ReadString('\n')
			l = strings.ToLower(strings.TrimSpace(l))
			if strings.Contains(l, "fail") || strings.HasPrefix(l, "error") {
				return errors.New("another app may be controlling it")
			}
			if l == "ok" {
				return nil
			}
			if err != nil {
				return errors.New("its command port didn't confirm")
			}
		}
		return errors.New("its command port didn't confirm")
	}
	if err := say("M601 S1"); err != nil {
		return err
	}
	defer say("M602")
	for _, x := range cmds {
		if err := say(x); err != nil {
			return err
		}
	}
	return nil
}

func (a *App) setWarming(k int64, w Warming) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.warm.Load() == k {
		a.warming = w
	}
}

// preheat asks the printer to warm up, checks that it does, and tries the other way in if it doesn't.
func (a *App) preheat(nozzle, bed int) error {
	p := a.printer()
	began, tried := time.Now(), []string{}
	note := func(what string) {
		st := p.Status()
		l := fmt.Sprintf("%2.0f s: %s. ", time.Since(began).Seconds(), what)
		if st.OK {
			l += fmt.Sprintf("Printer says %s, nozzle %.0f of %.0f, plate %.0f of %.0f", st.State, st.Nozzle, st.NozzleT, st.Bed, st.BedT)
		} else {
			l += "No answer: " + st.Error
		}
		tried = append(tried, l)
	}
	start := p.Status()
	note("Before, firmware " + start.Firmware)
	// The printer can hold on to an old target after its heaters go off, and then skip a request for the
	// same number as no change. Clearing it first makes every request a new one.
	if start.NozzleT > 0 || start.BedT > 0 {
		p.heat(-100, -100)
		time.Sleep(1500 * time.Millisecond)
		p.heat(nozzle-5, max(bed-5, 0)) // a new number, in case it still remembers the old one
		time.Sleep(1500 * time.Millisecond)
		note("Cleared the old target")
	}
	// Written down before the heat goes on, so the shutoff outlives this copy of the app.
	off := time.Now().Add(warmFor).Round(0)
	saveHeat(heatNote{off, nozzle, bed})
	if err := p.heat(nozzle, bed); err != nil {
		return err // it may have got through anyway, so the note stays
	}
	k := a.warm.Add(1)
	a.setWarming(k, Warming{Step: "asking", Nozzle: nozzle, Bed: bed})
	a.busy.Add(1)
	go func() {
		defer a.busy.Add(-1)
		// Never leave it hot by accident: cool down unless a print has begun or someone chose otherwise.
		if a.warmsUp(k, p, start, nozzle, bed, heatWait[0]) {
			a.setWarming(k, Warming{Step: "heating", Nozzle: nozzle, Bed: bed, Via: "the first request"})
		} else if a.stillWanted(k, p) {
			a.setWarming(k, Warming{Step: "trying", Nozzle: nozzle, Bed: bed})
			note("Asked once")
			// Again from zero, by way of a slightly different number.
			p.heat(-100, -100)
			time.Sleep(1500 * time.Millisecond)
			p.heat(nozzle-5, max(bed-5, 0))
			time.Sleep(1500 * time.Millisecond)
			p.heat(nozzle, bed)
			if a.warmsUp(k, p, start, nozzle, bed, heatWait[0]) {
				a.setWarming(k, Warming{Step: "heating", Nozzle: nozzle, Bed: bed, Via: "the second request"})
				a.keepWarm(k, p, off)
				return
			}
			if !a.stillWanted(k, p) {
				a.keepWarm(k, p, off)
				return
			}
			note("Asked again from zero")
			err := p.lines("M104 S"+strconv.Itoa(nozzle), "M140 S"+strconv.Itoa(bed))
			if a.warmsUp(k, p, start, nozzle, bed, heatWait[1]) {
				a.setWarming(k, Warming{Step: "heating", Nozzle: nozzle, Bed: bed, Via: "the other command port"})
			} else if a.stillWanted(k, p) {
				w := Warming{Step: "failed", Nozzle: nozzle, Bed: bed}
				if err != nil {
					note("Other port: " + err.Error())
				} else {
					note("Other port accepted it")
				}
				w.Log = tried
				a.coolNow(p) // so it can't start heating later, when nobody expects it
				a.heatOver(k)
				a.setWarming(k, w)
				return
			}
		}
		a.keepWarm(k, p, off)
	}()
	return nil
}

// keepWarm waits for a print to take over, and turns the heat off if none does.
func (a *App) keepWarm(k int64, p Printer, off time.Time) {
	for time.Now().Before(off) {
		time.Sleep(3 * time.Second)
		if a.warm.Load() != k {
			return
		}
		if st := p.Status(); st.OK && !idleState(st.State) {
			a.setWarming(k, Warming{}) // a print has it now
			a.heatOver(k)
			return
		}
	}
	if a.stillWanted(k, p) {
		a.coolDown()
	} else {
		a.heatOver(k)
	}
}

func (a *App) stillWanted(k int64, p Printer) bool {
	if a.warm.Load() != k {
		return false
	}
	st := p.Status()
	return !st.OK || idleState(st.State)
}

// warmsUp watches for a real rise, or for being at the temperature already.
func (a *App) warmsUp(k int64, p Printer, from PrinterStatus, nozzle, bed int, wait time.Duration) bool {
	for end := time.Now().Add(wait); time.Now().Before(end) && a.warm.Load() == k; time.Sleep(2 * time.Second) {
		st := p.Status()
		if !st.OK {
			continue
		}
		if st.Nozzle >= float64(nozzle)-5 && st.Bed >= float64(bed)-5 || st.Nozzle > from.Nozzle+4 || st.Bed > from.Bed+3 {
			return true
		}
	}
	return false
}

// coolNow turns both heaters off by both routes, and says so only if at least one was accepted.
func (a *App) coolNow(p Printer) error {
	one := p.heat(-100, -100)
	two := p.lines("M104 S0", "M140 S0")
	if one != nil && two != nil {
		return one
	}
	return nil
}

// coolDown turns the heaters off, then makes sure the temperature is falling. If it isn't, it says so loudly.
func (a *App) coolDown() error {
	p := a.printer()
	k := a.warm.Add(1)
	from := p.Status()
	a.setWarming(k, Warming{Step: "cooling"})
	saveHeat(heatNote{Off: time.Now().Round(0)}) // due now, until the temperature proves it's off
	err := a.coolNow(p)
	a.busy.Add(1)
	go func() {
		defer a.busy.Add(-1)
		for try := 0; try < 4; try++ {
			time.Sleep(heatWait[1])
			if a.warm.Load() != k {
				return
			}
			st := p.Status()
			if st.OK && (!idleState(st.State) || st.Nozzle < 50 || st.Nozzle < from.Nozzle-3) {
				a.setWarming(k, Warming{})
				a.heatOver(k)
				return
			}
			if st.OK {
				from = st
			}
			a.coolNow(p)
		}
		a.setWarming(k, Warming{Step: "stuck"})
		a.tell("The printer may still be hot. Turn its heaters off on its own screen.")
	}()
	return err
}

// tell sends an alert the way the person chose to get them.
func (a *App) tell(text string) {
	a.mu.Lock()
	on, topic := a.desk.Alerts, a.desk.Phone
	a.mu.Unlock()
	if on {
		notify("workbench", text)
	}
	if topic != "" {
		phone(topic, text)
	}
}

// ---- A shutoff that survives the app ----
// Updating, crashing or restarting the PC all end this copy of the app, and its timer with it. So the shutoff time is
// kept in a file from before the heat goes on until the printer is seen cooling or printing. The next copy to start
// finds the file and finishes the job.

type heatNote struct {
	Off         time.Time // wall clock, so time the PC spends asleep counts
	Nozzle, Bed int
}

func heatPath() string { return filepath.Join(dataDir(), "heat.json") }

func saveHeat(h heatNote) {
	if err := writeFile(heatPath(), h, 0o600); err != nil {
		log.Println("heat note:", err)
	}
}

// heatOver forgets the shutoff, unless a newer preheat has taken its place.
func (a *App) heatOver(k int64) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.warm.Load() == k {
		os.Remove(heatPath())
	}
}

// resumeHeat picks up a shutoff that an earlier copy of the app left behind.
func (a *App) resumeHeat(updated bool) {
	a.mu.Lock()
	ip := a.cfg.IP
	a.mu.Unlock()
	if ip == "" {
		return
	}
	a.busy.Add(1) // the app stays open until this is settled
	defer a.busy.Add(-1)
	k, p := a.warm.Load(), a.printer()
	var h heatNote
	if b, err := os.ReadFile(heatPath()); err == nil {
		if json.Unmarshal(b, &h) != nil {
			h = heatNote{} // unreadable: treat it as due
		}
	} else if updated {
		// Versions before 2.4.4 didn't leave a note. A printer that reaches full heat with nothing to print, right
		// after an update, gets one.
		found := false
		for n := 0; n < 40 && !found && a.warm.Load() == k; n++ {
			if n > 0 {
				time.Sleep(10 * time.Second)
			}
			st := p.Status()
			if st.OK && !idleState(st.State) {
				return
			}
			found = st.OK && st.NozzleT > 100 && st.Nozzle > st.NozzleT-15
			h = heatNote{time.Now().Add(warmFor).Round(0), int(st.NozzleT), int(st.BedT)}
		}
		if !found || a.warm.Load() != k {
			return
		}
		saveHeat(h)
	} else {
		return
	}
	if !a.warm.CompareAndSwap(k, k+1) {
		return // someone has already asked for something else
	}
	k++
	if time.Now().Before(h.Off) {
		a.setWarming(k, Warming{Step: "heating", Nozzle: h.Nozzle, Bed: h.Bed})
	}
	a.keepWarm(k, p, h.Off)
}

// ---- A printer that has locked up ----
// The part that runs the screen and the network can carry on after the part that runs the heaters and motors has
// stopped. It then takes a print, says it's printing, and stays cold at 0% until it's switched off and on.

type coldWatch struct {
	print string
	since time.Time
	n, b  float64
	told  bool
}

const coldFor = 4 * time.Minute

// check says whether this print has sat cold and unmoving for too long.
func (c *coldWatch) check(print string, st PrinterStatus, now time.Time) bool {
	paused := strings.HasPrefix(st.State, "paus")
	if c.print != print || c.since.IsZero() || paused || st.Progress > 0 || st.Layer > 0 || st.Nozzle > c.n+4 || st.Bed > c.b+2 || st.Nozzle > 60 || st.Bed > 40 {
		*c = coldWatch{print: print, since: now, n: st.Nozzle, b: st.Bed}
		return false
	}
	c.n, c.b = min(c.n, st.Nozzle), min(c.b, st.Bed)
	return now.Sub(c.since) >= coldFor
}
