package main

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// ---- Spools ----

type Spool struct {
	ID       string  `json:"id"`
	Name     string  `json:"name"`
	Material string  `json:"material"`
	Color    string  `json:"color"`
	Full     float64 `json:"full"` // grams when new
	Left     float64 `json:"left"`
	Price    float64 `json:"price"` // for the whole spool
	Loaded   bool    `json:"loaded"`
	Gone     bool    `json:"gone"`
	Link     string  `json:"link,omitempty"` // where it was bought
}

func (s Spool) perGram() float64 {
	if s.Full <= 0 {
		return 0
	}
	return s.Price / s.Full
}

type QueueItem struct {
	Project string `json:"project"`
	N       int    `json:"n"`
}

// Active is the print being followed. It survives a restart of the app.
type Active struct {
	Project  string  `json:"project"`
	N        int     `json:"n"`
	Print    string  `json:"print"`
	File     string  `json:"file"`
	Name     string  `json:"name"`
	Began    int64   `json:"began"`
	Seen     bool    `json:"seen"`
	Progress float64 `json:"progress"`
}

// Desk is the day-to-day state: spools, the queue and the print in progress.
type Desk struct {
	Spools []Spool     `json:"spools"`
	Queue  []QueueItem `json:"queue"`
	Active *Active     `json:"active"`
	Notice string      `json:"notice"` // what the last print did, until it's dismissed
	Phone  string      `json:"phone"`  // private ntfy topic, only if the person turned it on
	Alerts bool        `json:"alerts"`
}

func deskPath() string { return filepath.Join(dataDir(), "desk.json") }

func (a *App) loadDesk() {
	a.desk = Desk{Alerts: true}
	if b, err := os.ReadFile(deskPath()); err == nil {
		json.Unmarshal(b, &a.desk)
	}
}

// editDesk changes the desk and saves it. Callers must not hold a.mu.
func (a *App) editDesk(f func(*Desk) error) (Desk, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.editDeskLocked(f)
}

func (a *App) editDeskLocked(f func(*Desk) error) (Desk, error) {
	d := a.desk
	d.Spools, d.Queue = append([]Spool{}, d.Spools...), append([]QueueItem{}, d.Queue...)
	if err := f(&d); err != nil {
		return a.desk, err
	}
	if err := writeFile(deskPath(), d, 0o600); err != nil {
		return a.desk, err
	}
	a.desk = d
	return d, nil
}

func (d Desk) loaded(material string) *Spool {
	for i := range d.Spools {
		if s := &d.Spools[i]; s.Loaded && !s.Gone && (material == "" || strings.EqualFold(s.Material, material)) {
			return s
		}
	}
	return nil
}

func grams(v *Version) float64 {
	if v.Info == nil {
		return 0
	}
	g, _ := strconv.ParseFloat(strings.TrimSpace(strings.Split(v.Info.Grams, ",")[0]), 64)
	return g
}

// ---- Following a print ----

func (d *Desk) use(id string, g float64) {
	for i := range d.Spools {
		if d.Spools[i].ID == id {
			d.Spools[i].Left = math.Round(math.Max(0, d.Spools[i].Left-g)*100) / 100
		}
	}
}

// began records a print that was just started and takes its filament off the spool.
func (a *App) began(p *Project, v *Version, l *PrintLog) {
	a.editDeskLocked(func(d *Desk) error {
		if s := d.loaded(v.Info.Filament); s != nil {
			l.Spool, l.Cost = s.ID, math.Round(l.Grams*s.perGram()*10000)/10000
			d.use(s.ID, l.Grams)
		}
		d.Active = &Active{Project: p.ID, N: v.N, Print: l.ID, File: l.File, Name: p.Name + " v" + strconv.Itoa(v.N), Began: l.At}
		d.Notice = ""
		for i, q := range d.Queue {
			if q.Project == p.ID && q.N == v.N {
				d.Queue = append(d.Queue[:i:i], d.Queue[i+1:]...)
				break
			}
		}
		return nil
	})
}

// finish writes down how a print ended. A stopped print gives back the filament it didn't use.
func (a *App) finish(outcome string, progress float64) {
	a.mu.Lock()
	act := a.desk.Active
	if act == nil {
		a.mu.Unlock()
		return
	}
	used, took := 1.0, time.Now().Unix()-act.Began
	if outcome == "stopped" {
		used = math.Max(0, math.Min(1, progress))
	} else if outcome == "never" {
		used = 0
	}
	back, spool, more := 0.0, "", ""
	if p, err := a.store.Load(act.Project); err == nil {
		if v := p.V(act.N); v != nil {
			for i := range v.Prints {
				if x := &v.Prints[i]; x.ID == act.Print {
					back, spool = x.Grams*(1-used), x.Spool
					x.Outcome, x.Secs = outcome, took
					x.Grams = math.Round(x.Grams*used*100) / 100
					x.Cost = math.Round(x.Cost*used*10000) / 10000
				}
			}
			a.store.Save(p)
		}
	}
	text := map[string]string{
		"done":    act.Name + " is finished. Let the plate cool before you take it off.",
		"stopped": fmt.Sprintf("%s stopped at %.0f%%.", act.Name, progress*100),
		"unknown": act.Name + " ended, but the app didn't see how. Add a note under Results.",
		"never":   act.Name + " was sent, but the printer didn't start it.",
	}[outcome]
	if outcome == "done" && len(a.desk.Queue) > 0 {
		if p, err := a.store.Load(a.desk.Queue[0].Project); err == nil {
			more = " Next in the queue: " + p.Name + "."
		}
	}
	d, _ := a.editDeskLocked(func(d *Desk) error {
		if spool != "" {
			d.use(spool, -back)
		}
		d.Active, d.Notice = nil, text+more
		return nil
	})
	a.mu.Unlock()
	if d.Alerts {
		notify("workbench", text+more)
	}
	if d.Phone != "" {
		phone(d.Phone, text+more)
	}
}

// follow looks at the printer now and then while a print is on, whether or not the window is open.
func (a *App) follow() {
	var cold coldWatch
	for {
		time.Sleep(followEvery)
		a.mu.Lock()
		act := a.desk.Active
		a.mu.Unlock()
		if act == nil {
			a.frozen.Store(false)
			cold = coldWatch{}
			continue
		}
		st := a.printer().Status()
		if !st.OK {
			continue
		}
		age := time.Now().Unix() - act.Began
		same := st.File == "" || strings.Contains(st.File, strings.TrimSuffix(act.File, ".gcode"))
		busy := !idleState(st.State)
		stuck := busy && same && cold.check(act.Print, st, time.Now())
		a.frozen.Store(stuck)
		if stuck && !cold.told {
			cold.told = true
			a.tell(act.Name + " hasn't started. The printer took it but isn't heating or moving. Switch the printer off, wait 10 seconds, and switch it on again.")
		}
		switch {
		case busy && same:
			if !act.Seen || st.Progress > act.Progress {
				a.editDesk(func(d *Desk) error {
					if d.Active != nil && d.Active.Print == act.Print {
						x := *d.Active
						x.Seen, x.Progress = true, math.Max(x.Progress, st.Progress)
						d.Active = &x
					}
					return nil
				})
			}
		case busy:
			a.finish("unknown", act.Progress) // something else is printing now
		case !act.Seen && age < 240:
			// The printer can take a moment to begin.
		case st.State == "completed" && same:
			a.finish("done", 1)
		case strings.HasPrefix(st.State, "cancel"):
			a.finish("stopped", act.Progress)
		case !act.Seen && age < 900:
			a.finish("never", 0)
		case act.Progress >= .97:
			a.finish("done", 1)
		case st.State == "error":
			a.finish("stopped", act.Progress)
		default:
			a.finish("unknown", act.Progress)
		}
	}
}

var followEvery = 12 * time.Second

func idleState(s string) bool {
	switch s {
	case "ready", "completed", "cancel", "cancelled", "error":
		return true
	}
	return false
}

// phone sends a short alert through ntfy.sh to a private topic the person chose to turn on.
func phone(topic, text string) error {
	req, err := http.NewRequest("POST", ntfyURL+topic, strings.NewReader(text))
	if err != nil {
		return err
	}
	req.Header.Set("Title", "workbench")
	res, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		return fmt.Errorf("the alert couldn't be sent. Check your internet connection")
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("the alert service answered with an error (HTTP %d)", res.StatusCode)
	}
	return nil
}

var ntfyURL = "https://ntfy.sh/"

// ---- Printer controls ----

func (p Printer) control(cmd string, args Dict) error {
	return p.post("/control", Dict{"payload": Dict{"cmd": cmd, "args": args}}, nil)
}

func (p Printer) heat(nozzle, bed int) error {
	return p.control("temperatureCtl_cmd", Dict{"rightNozzle": nozzle, "platform": bed, "leftNozzle": -200, "chamber": -200})
}

const warmFor = 20 * time.Minute

func (a *App) workRoutes(mux *http.ServeMux, num func(*http.Request) int) {
	view := func() Dict {
		a.mu.Lock()
		defer a.mu.Unlock()
		d := a.desk
		return Dict{"spools": append([]Spool{}, d.Spools...), "queue": append([]QueueItem{}, d.Queue...), "active": d.Active, "notice": d.Notice, "phone": d.Phone, "alerts": d.Alerts}
	}
	mux.HandleFunc("GET /api/desk", a.api(func(r *http.Request) (any, error) { return view(), nil }))
	do := func(path string, f func(*http.Request, *Desk) error) {
		mux.HandleFunc("POST /api/"+path, a.api(func(r *http.Request) (any, error) {
			if _, err := a.editDesk(func(d *Desk) error { return f(r, d) }); err != nil {
				return nil, err
			}
			return view(), nil
		}))
	}
	mux.HandleFunc("POST /api/lookup", a.api(func(r *http.Request) (any, error) {
		var q struct{ Text string }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		return lookupSpool(r.Context(), q.Text)
	}))
	do("spool", func(r *http.Request, d *Desk) error {
		var q struct {
			Spool
			Action string
		}
		if err := body(r, &q); err != nil {
			return err
		}
		at := -1
		for i := range d.Spools {
			if d.Spools[i].ID == q.ID {
				at = i
			}
		}
		if q.Action != "save" && at < 0 {
			return bad("that spool was removed")
		}
		switch q.Action {
		case "load":
			for i := range d.Spools {
				d.Spools[i].Loaded = i == at
			}
			return nil
		case "remove":
			d.Spools = append(d.Spools[:at:at], d.Spools[at+1:]...)
			return nil
		case "save":
		default:
			return bad("unknown action")
		}
		s := q.Spool
		s.Name, s.Material = strings.TrimSpace(s.Name), strings.ToUpper(strings.TrimSpace(s.Material))
		if s.Name == "" || len(s.Name) > 60 || s.Material == "" || len(s.Material) > 20 {
			return bad("give the spool a name and a material")
		}
		if !hexColor.MatchString(s.Color) {
			s.Color = "#808080"
		}
		if s.Full < 1 || s.Full > 20000 || s.Left < 0 || s.Left > s.Full || s.Price < 0 || s.Price > 5000 {
			return bad("check the weights and the price. What's left can't be more than a full spool")
		}
		s.Gone = false
		s.Link = tidyLink(s.Link)
		if at >= 0 {
			s.Loaded = d.Spools[at].Loaded
			d.Spools[at] = s
			return nil
		}
		s.ID = token(6)
		s.Loaded = len(d.Spools) == 0
		d.Spools = append(d.Spools, s)
		return nil
	})
	do("queue", func(r *http.Request, d *Desk) error {
		var q struct {
			Action  string
			Project string
			N       int
		}
		if err := body(r, &q); err != nil {
			return err
		}
		at := -1
		for i, x := range d.Queue {
			if x.Project == q.Project && x.N == q.N {
				at = i
			}
		}
		switch q.Action {
		case "add":
			if at < 0 && len(d.Queue) < 100 {
				if p, err := a.store.Load(q.Project); err != nil || p.V(q.N) == nil {
					return bad("version not found")
				}
				d.Queue = append(d.Queue, QueueItem{q.Project, q.N})
			}
		case "remove":
			if at >= 0 {
				d.Queue = append(d.Queue[:at:at], d.Queue[at+1:]...)
			}
		case "up":
			if at > 0 {
				d.Queue[at-1], d.Queue[at] = d.Queue[at], d.Queue[at-1]
			}
		default:
			return bad("unknown action")
		}
		return nil
	})
	do("notice", func(r *http.Request, d *Desk) error { d.Notice = ""; return nil })
	do("alerts", func(r *http.Request, d *Desk) error {
		var q struct{ Alerts, Phone, Test bool }
		if err := body(r, &q); err != nil {
			return err
		}
		d.Alerts = q.Alerts
		if q.Phone && d.Phone == "" {
			d.Phone = "printbench-" + token(12)
		} else if !q.Phone {
			d.Phone = ""
		}
		return nil
	})
	mux.HandleFunc("POST /api/alerts/test", a.api(func(r *http.Request) (any, error) {
		a.mu.Lock()
		d := a.desk
		a.mu.Unlock()
		if d.Alerts {
			notify("workbench", "This is what an alert looks like.")
		}
		if d.Phone != "" {
			if err := phone(d.Phone, "This is what an alert looks like."); err != nil {
				return nil, httpErr{502, err.Error()}
			}
		}
		return Dict{"ok": true}, nil
	}))
	mux.HandleFunc("POST /api/control", a.api(func(r *http.Request) (any, error) {
		var q struct {
			Action string
			Nozzle int
			Bed    int
			Speed  int
		}
		if err := body(r, &q); err != nil {
			return nil, err
		}
		p := a.printer()
		switch q.Action {
		case "light-on", "light-off":
			s := map[string]string{"light-on": "open", "light-off": "close"}[q.Action]
			return Dict{"ok": true}, p.control("lightControl_cmd", Dict{"status": s})
		case "speed":
			if q.Speed < 50 || q.Speed > 150 {
				return nil, bad("speed can go from 50%% to 150%%")
			}
			return Dict{"ok": true}, p.control("printerCtl_cmd", Dict{"speed": q.Speed, "zAxisCompensation": -200, "chamberFan": -200, "coolingFan": -200, "coolingLeftFan": -200})
		case "preheat", "cool":
			st := p.Status()
			if !st.OK {
				return nil, bad("%s", st.Error)
			}
			if !idleState(st.State) {
				return nil, bad("the printer is %s, so its temperatures were left alone", st.State)
			}
			if q.Action == "cool" {
				return Dict{"ok": true}, a.coolDown()
			}
			if st.State == "error" {
				return nil, bad("the printer is showing an error. Clear it on its own screen first")
			}
			if q.Nozzle < 0 || q.Nozzle > 240 || q.Bed < 0 || q.Bed > 110 {
				return nil, bad("those temperatures are outside the preheat limits")
			}
			if err := a.preheat(q.Nozzle, q.Bed); err != nil {
				return nil, err
			}
			return Dict{"ok": true}, nil
		}
		return nil, bad("unknown action")
	}))
	mux.HandleFunc("GET /api/history.csv", func(w http.ResponseWriter, r *http.Request) {
		type row struct {
			at int64
			c  []string
		}
		var rows []row
		names := map[string]string{}
		a.mu.Lock()
		for _, s := range a.desk.Spools {
			names[s.ID] = s.Name
		}
		a.mu.Unlock()
		for _, p := range a.store.All() {
			for _, v := range p.Versions {
				rating := ""
				if v.Feedback != nil {
					rating = v.Feedback.Rating
				}
				for _, x := range v.Prints {
					if !x.Started {
						continue
					}
					at := x.Time
					if x.At > 0 {
						at = time.Unix(x.At, 0).Format("2006-01-02 15:04")
					}
					rows = append(rows, row{x.At, []string{at, p.Group, p.Name, "v" + strconv.Itoa(v.N), outcomeName(x.Outcome), rating, fmt.Sprintf("%.2f", x.Grams), fmt.Sprintf("%.2f", x.Cost), fmt.Sprintf("%.0f", float64(x.Secs)/60), names[x.Spool], strings.Join(v.Tags, ", ")}})
				}
			}
		}
		sort.SliceStable(rows, func(i, j int) bool { return rows[i].at > rows[j].at })
		var b bytes.Buffer
		c := csv.NewWriter(&b)
		c.Write([]string{"When", "Project", "File", "Version", "Outcome", "Rating", "Filament (g)", "Cost ($)", "Minutes", "Spool", "Reasons"})
		for _, x := range rows {
			for i, s := range x.c { // a name that starts like a formula must stay text in a spreadsheet
				if s != "" && strings.ContainsRune("=+-@", rune(s[0])) {
					x.c[i] = "'" + s
				}
			}
			c.Write(x.c)
		}
		c.Flush()
		w.Header().Set("Content-Type", "text/csv; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="Print history.csv"`)
		w.Write(append([]byte("\ufeff"), b.Bytes()...))
	})
}

func outcomeName(s string) string {
	switch s {
	case "done":
		return "Finished"
	case "stopped":
		return "Stopped"
	case "never":
		return "Didn't start"
	}
	return ""
}
