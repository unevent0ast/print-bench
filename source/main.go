package main

import (
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"mime"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const version = "2.5.0"

//go:embed web
var webFS embed.FS

type Config struct {
	IP       string             `json:"ip"`
	Serial   string             `json:"serial"`
	Code     string             `json:"code"` // encrypted for this Windows account
	OrcaExe  string             `json:"orcaExe"`
	OrcaRoot string             `json:"orcaRoot"`
	Last     Combo              `json:"last"`
	Picks    []Pick             `json:"picks"`
	Groups   []string           `json:"groups"`            // project folders, including empty ones
	Prices   map[string]float64 `json:"prices"`            // what the person pays per kg, by material
	Offered  string             `json:"offered,omitempty"` // the newest update the person has been shown
}

type App struct {
	drawing sync.Mutex
	mu      sync.Mutex // guards cfg and project changes
	updMu   sync.Mutex
	sending sync.Mutex // one print at a time
	cfg     Config
	store   Store
	desk    Desk
	warm    atomic.Int64
	warming Warming
	starts  startLog
	frozen  atomic.Bool // it has a print but isn't heating or moving
	idle    atomic.Int32
	busy    atomic.Int32
	quit    chan struct{}
	once    sync.Once
}

func (a *App) cfgPath() string { return filepath.Join(dataDir(), "settings.json") }

func (a *App) printer() Printer {
	a.mu.Lock()
	defer a.mu.Unlock()
	return Printer{a.cfg.IP, a.cfg.Serial, unprotect(a.cfg.Code)}
}

func (a *App) orca() (string, string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	return orDefault(a.cfg.OrcaExe, findOrca()), orDefault(a.cfg.OrcaRoot, orcaRoot())
}

func (a *App) library() (*Library, error) { _, r := a.orca(); return LoadLibrary(r) }

func (a *App) defaults(l *Library) Combo {
	a.mu.Lock()
	c, ip := a.cfg.Last, a.cfg.IP
	a.mu.Unlock()
	ms := l.List("machine", "")
	if l.Get("machine", c.Machine) == nil {
		c.Machine = ""
		for _, m := range ms {
			if m.Host != "" && m.Host == ip {
				c.Machine = m.Name
				break
			}
		}
		if c.Machine == "" && len(ms) > 0 {
			c.Machine = ms[0].Name
			for _, m := range ms {
				if m.Name == "Flashforge Adventurer 5M 0.4 Nozzle" {
					c.Machine = m.Name
				}
			}
		}
	}
	for _, x := range []struct {
		kind string
		p    *string
	}{{"process", &c.Process}, {"filament", &c.Filament}} {
		list := l.List(x.kind, c.Machine)
		ok := false
		for _, p := range list {
			ok = ok || p.Name == *x.p
		}
		if !ok {
			*x.p = ""
			if len(list) > 0 {
				*x.p = list[0].Name
			}
		}
	}
	if c.Plate == "" {
		c.Plate = "smooth"
	}
	return c
}

type httpErr struct {
	code int
	msg  string
}

func (e httpErr) Error() string { return e.msg }
func bad(f string, a ...any) error {
	return httpErr{400, fmt.Sprintf(f, a...)}
}

type handler func(r *http.Request) (any, error)

func sentence(s string) string {
	if s == "" {
		return s
	}
	s = strings.ToUpper(s[:1]) + s[1:]
	if !strings.HasSuffix(s, ".") && !strings.HasSuffix(s, "?") {
		s += "."
	}
	return s
}

func (a *App) api(h handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		a.busy.Add(1)
		defer a.busy.Add(-1)
		if r.Method == "POST" {
			r.Body = http.MaxBytesReader(w, r.Body, 4<<30)
		}
		out, err := h(r)
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		if err != nil {
			code := 500
			var he httpErr
			if errors.As(err, &he) {
				code = he.code
			}
			w.WriteHeader(code)
			out = Dict{"error": sentence(err.Error())}
		}
		json.NewEncoder(w).Encode(out)
	}
}

func body(r *http.Request, v any) error {
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		return bad("the request couldn't be read")
	}
	return nil
}

// edit loads a project, runs f on it, and saves it. Slow work must happen outside it.
func (a *App) edit(id string, n int, f func(*Project, *Version) error) (any, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	p, err := a.store.Load(id)
	if err != nil {
		return nil, httpErr{404, err.Error()}
	}
	v := p.V(n)
	if v == nil && n != 0 {
		return nil, httpErr{404, "version not found"}
	}
	if err := f(p, v); err != nil {
		return nil, err
	}
	return p, a.store.Save(p)
}

func (a *App) read(id string, n int) (*Project, *Version, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	p, err := a.store.Load(id)
	if err != nil {
		return nil, nil, httpErr{404, err.Error()}
	}
	v := p.V(n)
	if v == nil {
		return nil, nil, httpErr{404, "version not found"}
	}
	return p, v, nil
}

func (a *App) importFile(dir, name string, src io.Reader) (*Version, error) {
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(name), "."))
	switch ext {
	case "stp":
		ext = "step"
	case "gco", "g":
		ext = "gcode"
	}
	switch ext {
	case "stl", "obj", "step", "3mf", "gcode":
	default:
		return nil, bad("that file type isn't supported. Use STL, 3MF, OBJ, STEP or G-code")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "original."+ext)
	f, err := os.Create(path)
	if err != nil {
		return nil, err
	}
	_, err = io.Copy(f, src)
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		return nil, err
	}
	v := &Version{Created: now(), Source: filepath.Base(strings.ReplaceAll(name, `\`, "/")), Type: ext, Transform: Transform{Scale: 100}}
	if ext == "gcode" {
		g, err := ReadGcode(path)
		if err != nil {
			return nil, bad("this G-code file couldn't be read")
		}
		v.Info, v.Checks = g, g.Checks(nil)
		v.Size = [3]float64{}
		return v, os.Rename(path, filepath.Join(dir, "print.gcode"))
	}
	var t []Tri
	if ext == "stl" {
		t, err = readSTL(path)
	} else {
		exe, _ := a.orca()
		t, err = toSTL(exe, path)
	}
	if err != nil {
		return nil, bad("%s", err.Error())
	}
	v.Size = size(t)
	v.Checks = meshChecks(v.Size)
	return v, writeSTL(filepath.Join(dir, "model.stl"), t)
}

func (a *App) routes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/state", a.api(func(r *http.Request) (any, error) {
		a.mu.Lock()
		c := a.cfg
		a.mu.Unlock()
		exe, root := a.orca()
		out := Dict{"version": version, "ip": c.IP, "serial": c.Serial, "hasCode": c.Code != "", "orcaExe": exe, "orcaRoot": root, "settings": settings, "setups": append([]Pick{}, c.Picks...), "materials": quickMaterials, "prices": c.Prices}
		ps := a.store.All()
		out["projects"], out["groups"] = ps, allGroups(c.Groups, ps)
		_, err := os.Stat(exe)
		out["orcaOK"] = exe != "" && err == nil
		if l, err := LoadLibrary(root); err != nil {
			out["profileError"] = sentence(err.Error())
		} else {
			d := a.defaults(l)
			out["defaults"], out["machines"] = d, l.List("machine", "")
		}
		return out, nil
	}))
	mux.HandleFunc("GET /api/profiles", a.api(func(r *http.Request) (any, error) {
		l, err := a.library()
		if err != nil {
			return nil, err
		}
		m := r.URL.Query().Get("machine")
		return Dict{"process": l.List("process", m), "filament": l.List("filament", m)}, nil
	}))
	mux.HandleFunc("POST /api/values", a.api(func(r *http.Request) (any, error) {
		var c Combo
		if err := body(r, &c); err != nil {
			return nil, err
		}
		l, err := a.library()
		if err != nil {
			return nil, err
		}
		_, p, f, err := l.combo(c)
		if err != nil {
			return nil, bad("%s", err.Error())
		}
		vals := map[string]string{}
		for _, s := range settings {
			d := p
			if s.Kind == "filament" {
				d = f
			}
			if x := str(d[s.Key]); x != "nil" {
				vals[s.Kind+"."+s.Key] = x
			}
		}
		nz, bed := tempLimits(str(f["filament_type"]))
		return Dict{"values": vals, "material": str(f["filament_type"]), "perKg": str(f["filament_cost"]), "maxNozzle": nz, "maxBed": bed}, nil
	}))
	mux.HandleFunc("POST /api/setup", a.api(func(r *http.Request) (any, error) {
		var q struct{ IP, Serial, Code, OrcaExe, OrcaRoot string }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		q.IP, q.Serial, q.Code = strings.TrimSpace(q.IP), strings.ToUpper(strings.TrimSpace(q.Serial)), strings.TrimSpace(q.Code)
		ip := net.ParseIP(q.IP)
		if ip == nil || ip.To4() == nil || !(ip.IsPrivate() || ip.IsLoopback()) {
			return nil, bad("the printer address should look like 192.168.1.50")
		}
		p := a.printer()
		p.IP, p.Serial = q.IP, q.Serial
		if q.Code != "" {
			p.Code = q.Code
		}
		st := p.Status()
		if !st.OK && strings.Contains(st.Error, "SN is different") && !strings.HasPrefix(p.Serial, "SN") {
			p.Serial = "SN" + p.Serial // the label leaves out the SN the printer expects
			st = p.Status()
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		enc := a.cfg.Code
		if q.Code != "" {
			e, err := protect(q.Code)
			if err != nil {
				return nil, fmt.Errorf("the check code couldn't be stored safely: %w", err)
			}
			enc = e
		}
		a.cfg.IP, a.cfg.Serial, a.cfg.Code = p.IP, p.Serial, enc
		if q.OrcaExe != "" {
			if s, err := os.Stat(q.OrcaExe); err != nil || s.IsDir() {
				return nil, bad("OrcaSlicer isn't at that location. Point to orca-slicer.exe")
			}
			a.cfg.OrcaExe = q.OrcaExe
		}
		if q.OrcaRoot != "" {
			a.cfg.OrcaRoot = q.OrcaRoot
		}
		return st, writeFile(a.cfgPath(), a.cfg, 0o600)
	}))
	mux.HandleFunc("GET /api/printer", a.api(func(r *http.Request) (any, error) {
		st := a.printer().Status()
		a.mu.Lock()
		defer a.mu.Unlock()
		if a.starts.add(st, time.Now()) {
			os.WriteFile(a.startLogPath(), []byte(strings.Join(a.starts.rows, "\n")), 0o600)
		}
		if a.warming.Step != "" {
			w := a.warming
			st.Warming = &w
		}
		st.Frozen = st.OK && !idleState(st.State) && a.frozen.Load()
		return st, nil
	}))
	mux.HandleFunc("POST /api/job", a.api(func(r *http.Request) (any, error) {
		var q struct{ Action string }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		switch q.Action {
		case "pause", "continue", "cancel":
			return Dict{"ok": true}, a.printer().Job(q.Action)
		}
		return nil, bad("unknown action")
	}))

	// One file: a new project, or a new version of an existing one.
	mux.HandleFunc("POST /api/import", a.api(func(r *http.Request) (any, error) {
		q := r.URL.Query()
		tmp, err := os.MkdirTemp(dataDir(), "import")
		if err != nil {
			return nil, err
		}
		defer os.RemoveAll(tmp)
		v, err := a.importFile(filepath.Join(tmp, "v"), q.Get("name"), r.Body)
		if err != nil {
			return nil, err
		}
		id, fresh := q.Get("project"), false
		a.mu.Lock()
		var p *Project
		if id == "" {
			fresh = true
			p = &Project{ID: token(8), Group: cleanGroup(q.Get("group")), Name: strings.TrimSuffix(v.Source, filepath.Ext(v.Source))}
		} else if p, err = a.store.Load(id); err != nil {
			a.mu.Unlock()
			return nil, httpErr{404, err.Error()}
		}
		a.mu.Unlock()
		var def Combo
		if l, err := a.library(); err == nil {
			def = a.defaults(l)
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		if !fresh {
			if p, err = a.store.Load(id); err != nil {
				return nil, err
			}
		}
		v.N, v.UID, v.Combo, v.Note = p.next(), token(8), def, strings.TrimSpace(q.Get("note"))
		if len(p.Versions) > 0 {
			last := p.Versions[len(p.Versions)-1]
			if last.Combo.Process != "" {
				v.Combo = last.Combo
			}
			if v.Note == "" {
				v.Note = "New model file"
			}
		}
		if err := os.MkdirAll(a.store.dir(p.ID), 0o755); err != nil {
			return nil, err
		}
		if err := os.Rename(filepath.Join(tmp, "v"), a.store.vdir(p, v)); err != nil {
			return nil, err
		}
		p.Versions = append(p.Versions, v)
		return p, a.store.Save(p)
	}))
	mux.HandleFunc("POST /api/project/{id}/rename", a.api(func(r *http.Request) (any, error) {
		var q struct{ Name string }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		q.Name = strings.TrimSpace(q.Name)
		if q.Name == "" || len(q.Name) > 100 {
			return nil, bad("give it a name under 100 characters")
		}
		return a.edit(r.PathValue("id"), 0, func(p *Project, _ *Version) error { p.Name = q.Name; return nil })
	}))
	num := func(r *http.Request) int { x, _ := strconv.Atoi(r.PathValue("n")); return x }
	mux.HandleFunc("POST /api/project/{id}/{n}/setup", a.api(func(r *http.Request) (any, error) {
		var q struct {
			Combo     Combo
			Transform Transform
		}
		if err := body(r, &q); err != nil {
			return nil, err
		}
		if q.Transform.Scale < 1 || q.Transform.Scale > 10000 {
			return nil, bad("scale must be between 1%% and 10000%%")
		}
		if q.Transform.Copies < 0 || q.Transform.Copies > 400 {
			return nil, bad("copies can go from 1 to 400")
		}
		if q.Transform.Copies == 1 {
			q.Transform.Copies = 0
		}
		return a.setCombo(r.PathValue("id"), num(r), q.Combo, q.Transform)
	}))
	mux.HandleFunc("GET /api/project/{id}/{n}/model.stl", func(w http.ResponseWriter, r *http.Request) {
		p, v, err := a.read(r.PathValue("id"), num(r))
		if err != nil {
			http.Error(w, "not found", 404)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		http.ServeFile(w, r, filepath.Join(a.store.vdir(p, v), "model.stl"))
	})
	mux.HandleFunc("GET /api/project/{id}/{n}/thumb.png", a.thumb)
	mux.HandleFunc("GET /api/project/{id}/{n}/print.gcode", func(w http.ResponseWriter, r *http.Request) {
		p, v, err := a.read(r.PathValue("id"), num(r))
		if err != nil {
			http.Error(w, "not found", 404)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "text/plain")
		if r.URL.Query().Has("download") {
			w.Header().Set("Content-Disposition", `attachment; filename="`+printName(p, v)+`"`)
		}
		http.ServeFile(w, r, filepath.Join(a.store.vdir(p, v), "print.gcode"))
	})
	mux.HandleFunc("GET /api/project/{id}/{n}/photo/{f}", func(w http.ResponseWriter, r *http.Request) {
		p, v, err := a.read(r.PathValue("id"), num(r))
		if err == nil && v.Feedback != nil {
			for _, x := range v.Feedback.Photos {
				if x == r.PathValue("f") {
					http.ServeFile(w, r, filepath.Join(a.store.vdir(p, v), x))
					return
				}
			}
		}
		http.Error(w, "not found", 404)
	})
	mux.HandleFunc("POST /api/project/{id}/{n}/slice", a.api(func(r *http.Request) (any, error) {
		p, v, err := a.read(r.PathValue("id"), num(r))
		if err != nil {
			return nil, err
		}
		if v.Type == "gcode" {
			return nil, bad("this file is already sliced")
		}
		l, err := a.library()
		if err != nil {
			return nil, err
		}
		exe, _ := a.orca()
		dir := a.store.vdir(p, v)
		model := filepath.Join(dir, "original.3mf")
		project := v.Type == "3mf" && v.Transform.Copies < 2 // copies are made from its shape
		if !project {
			t, err := readSTL(filepath.Join(dir, "model.stl"))
			if err != nil {
				return nil, err
			}
			tmp, err := os.CreateTemp("", "printbench*.stl")
			if err != nil {
				return nil, err
			}
			tmp.Close()
			defer os.Remove(tmp.Name())
			model = tmp.Name()
			if err := layoutTo(model, l, v, t); err != nil {
				return nil, err
			}
		}
		part := filepath.Join(dir, "print-"+token(4)+".gcode")
		defer os.Remove(part)
		info, checks, err := sliceModel(exe, l, v.Combo, model, project, part)
		if err != nil {
			return nil, bad("%s", err.Error())
		}
		if t, err := readSTL(filepath.Join(dir, "model.stl")); err == nil {
			addThumb(part, v.Transform.apply(t))
		}
		key := v.key()
		return a.edit(p.ID, v.N, func(_ *Project, x *Version) error {
			if x.key() != key {
				return bad("the settings changed while it was slicing. Slice it again")
			}
			if err := os.Rename(part, filepath.Join(dir, "print.gcode")); err != nil {
				return err
			}
			x.Info, x.Checks, x.Sliced = info, checks, key
			return nil
		})
	}))
	mux.HandleFunc("POST /api/project/{id}/{n}/print", a.api(func(r *http.Request) (any, error) {
		var q struct{ Start, Level, BedClear, Filament, Warnings bool }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		if !a.sending.TryLock() {
			return nil, bad("a file is already being sent")
		}
		defer a.sending.Unlock()
		p, v, err := a.read(r.PathValue("id"), num(r))
		if err != nil {
			return nil, err
		}
		if v.Info == nil || (v.Type != "gcode" && v.Sliced != v.key()) {
			return nil, bad("slice it first. The settings have changed since the last time")
		}
		path := filepath.Join(a.store.vdir(p, v), "print.gcode")
		if v.Type != "gcode" {
			// A missing picture is never a reason to hold up a print.
			if t, err := readSTL(filepath.Join(a.store.vdir(p, v), "model.stl")); err == nil {
				addThumb(path, v.Transform.apply(t))
			}
		}
		// Look at the file again right before it goes, rather than trusting the saved result.
		g, err := ReadGcode(path)
		if err != nil {
			return nil, err
		}
		if blocked(g.Checks(nil)) || blocked(v.Checks) {
			return nil, bad("this file didn't pass its checks, so it wasn't sent")
		}
		if q.Start && (!q.BedClear || !q.Filament) {
			return nil, bad("confirm the plate and the filament first")
		}
		for _, c := range v.Checks {
			if c.Level == "warn" && !q.Warnings {
				return nil, bad("confirm you've read the warnings first")
			}
		}
		pr := a.printer()
		if q.Start {
			st := pr.Status()
			if !st.OK {
				return nil, bad("%s. Nothing was sent", st.Error)
			}
			if st.State != "ready" && st.State != "error" && idleState(st.State) {
				if err := pr.ClearPlatform(); err != nil {
					return nil, bad("the printer still shows the last job. Clear it on the touchscreen, then try again")
				}
				for k := 0; k < 5 && st.State != "ready"; k++ {
					time.Sleep(time.Second)
					st = pr.Status()
				}
			}
			if st.State != "ready" {
				return nil, bad("the printer is %s, so nothing was sent", orDefault(st.State, "not answering"))
			}
		}
		name := printName(p, v)
		if err := pr.Upload(path, name, q.Start, q.Level); err != nil {
			return nil, httpErr{502, err.Error()}
		}
		return a.edit(p.ID, v.N, func(_ *Project, x *Version) error {
			l := PrintLog{Time: now(), File: name, Started: q.Start, ID: token(6), At: time.Now().Unix()}
			if q.Start {
				l.Grams = grams(x)
				if k, ok := a.cfg.Prices[x.Info.Filament]; ok {
					l.Cost = math.Round(l.Grams*k*10) / 10000
				}
				a.began(p, x, &l)
			}
			x.Prints = append(x.Prints, l)
			return nil
		})
	}))
	mux.HandleFunc("POST /api/project/{id}/{n}/feedback", a.api(func(r *http.Request) (any, error) {
		var q Feedback
		if err := body(r, &q); err != nil {
			return nil, err
		}
		switch q.Rating {
		case "Good", "Needs work", "Failed":
		default:
			return nil, bad("pick how it turned out")
		}
		return a.edit(r.PathValue("id"), num(r), func(p *Project, v *Version) error {
			q.Photos = nil
			if v.Feedback != nil {
				q.Photos = v.Feedback.Photos
			}
			q.Time = now()
			v.Feedback = &q
			return nil
		})
	}))
	mux.HandleFunc("POST /api/project/{id}/{n}/photo", a.api(func(r *http.Request) (any, error) {
		b, err := io.ReadAll(io.LimitReader(r.Body, 30<<20))
		if err != nil {
			return nil, bad("the photo couldn't be read")
		}
		ext := map[string]string{"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}[http.DetectContentType(b)]
		if ext == "" {
			return nil, bad("use a JPG, PNG or WebP photo")
		}
		return a.edit(r.PathValue("id"), num(r), func(p *Project, v *Version) error {
			if v.Feedback == nil {
				return bad("save how it turned out first, then add photos")
			}
			if len(v.Feedback.Photos) >= 6 {
				return bad("a version can hold six photos")
			}
			f := "photo-" + token(4) + ext
			if err := os.WriteFile(filepath.Join(a.store.vdir(p, v), f), b, 0o644); err != nil {
				return err
			}
			v.Feedback.Photos = append(v.Feedback.Photos, f)
			return nil
		})
	}))
	mux.HandleFunc("GET /api/claude", a.api(func(r *http.Request) (any, error) { return Dict{"state": claudeState()}, nil }))
	mux.HandleFunc("POST /api/claude/signin", a.api(func(r *http.Request) (any, error) {
		exe := findClaude()
		if exe == "" {
			return nil, bad("install Claude Code first")
		}
		return Dict{"ok": true}, openSignIn(exe)
	}))
	mux.HandleFunc("POST /api/project/{id}/{n}/ask", a.api(func(r *http.Request) (any, error) {
		var q struct{ Question string }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		p, v, err := a.read(r.PathValue("id"), num(r))
		if err != nil {
			return nil, err
		}
		if v.Type == "gcode" {
			return nil, bad("settings can't be changed in a file that's already sliced. Add the model file as a new version")
		}
		l, err := a.library()
		if err != nil {
			return nil, err
		}
		q.Question = strings.TrimSpace(q.Question)
		prompt, material, err := advicePrompt(p, v, l, q.Question)
		if err != nil {
			return nil, bad("%s", err.Error())
		}
		photos := false
		for _, x := range p.Versions {
			photos = photos || (x.Feedback != nil && len(x.Feedback.Photos) > 0)
		}
		ad, err := askClaude(a.store.dir(p.ID), prompt, photos)
		if err != nil {
			return nil, httpErr{502, err.Error()}
		}
		_, proc, fil, _ := l.combo(v.Combo)
		keep := []Change{}
		for _, c := range ad.Changes {
			if err := checkChange(&c, material); err != nil {
				ad.Skipped = append(ad.Skipped, sentence(err.Error()))
				continue
			}
			c.From = str(proc[c.Key])
			if c.Kind == "filament" {
				c.From = str(fil[c.Key])
			}
			if c.From == c.Value {
				continue
			}
			keep = append(keep, c)
		}
		ad.Changes, ad.Asked, ad.Time = keep, orDefault(q.Question, "Suggest settings"), now()
		return a.edit(p.ID, v.N, func(_ *Project, x *Version) error { x.Advice = append(x.Advice, *ad); return nil })
	}))
	// Approved changes become new OrcaSlicer profiles and the next version.
	mux.HandleFunc("POST /api/project/{id}/{n}/apply", a.api(func(r *http.Request) (any, error) {
		var q struct {
			Changes []Change
			Tags    []string
			Note    string
		}
		if err := body(r, &q); err != nil {
			return nil, err
		}
		l, err := a.library()
		if err != nil {
			return nil, err
		}
		return a.edit(r.PathValue("id"), num(r), func(p *Project, v *Version) error {
			if v.Type == "gcode" {
				return bad("this file is already sliced")
			}
			_, proc, fil, err := l.combo(v.Combo)
			if err != nil {
				return bad("%s", err.Error())
			}
			has := map[string]bool{}
			for x := range q.Changes {
				c := &q.Changes[x]
				if err := checkChange(c, str(fil["filament_type"])); err != nil {
					return bad("%s", err.Error())
				}
				c.From = str(proc[c.Key])
				if c.Kind == "filament" {
					c.From = str(fil[c.Key])
				}
				has[c.Kind] = true
			}
			if len(has) == 0 {
				return bad("pick at least one change")
			}
			tags := []string{}
			for _, t := range q.Tags {
				t = strings.TrimSpace(badName.ReplaceAllString(t, ""))
				if t != "" && len(t) <= 30 && len(tags) < 6 {
					tags = append(tags, t)
				}
			}
			if len(tags) == 0 {
				tags = []string{suggestTag(q.Changes)}
			}
			names, err := a.names(l, p, v, q.Changes, tags[0])
			if err != nil {
				return err
			}
			nv, err := a.branch(p, v)
			if err != nil {
				return err
			}
			nv.Note, nv.Tags, nv.Changes = strings.TrimSpace(q.Note), tags, q.Changes
			for _, k := range []string{"process", "filament"} {
				if !has[k] {
					continue
				}
				base := v.Combo.Process
				if k == "filament" {
					base = v.Combo.Filament
				}
				if err := l.SaveDerived(l.Find(k, base), names[k], q.Changes); err != nil {
					return bad("%s", err.Error())
				}
				if k == "process" {
					nv.Combo.Process = names[k]
				} else {
					nv.Combo.Filament = names[k]
				}
			}
			for _, c := range q.Changes {
				if c.Key == "enable_support" {
					nv.Combo.Supports = "" // the new profile now decides
				}
			}
			p.Versions = append(p.Versions, nv)
			return nil
		})
	}))
	mux.HandleFunc("GET /api/project/{id}/{n}/brief", a.api(func(r *http.Request) (any, error) {
		p, v, err := a.read(r.PathValue("id"), num(r))
		if err != nil {
			return nil, err
		}
		s := "Please rework this 3D model for me. It prints on a Flashforge Adventurer 5M (0.4 mm nozzle, 220 mm cube). I'll attach the current file.\n\nProject: " + p.Name + "\n\n" + history(p, v.N)
		if k := len(v.Advice); k > 0 && v.Advice[k-1].ModelChanges != "" {
			s += "\nSuggested shape change: " + v.Advice[k-1].ModelChanges + "\n"
		}
		return Dict{"text": s + "\nGive me back a file I can print."}, nil
	}))
	mux.HandleFunc("POST /api/project/{id}/folder", a.api(func(r *http.Request) (any, error) {
		p, err := a.store.Load(r.PathValue("id"))
		if err != nil {
			return nil, err
		}
		return Dict{"ok": true}, openFolder(a.store.dir(p.ID))
	}))
	a.manageRoutes(mux, num)
	a.geometryRoutes(mux, num)
	a.workRoutes(mux, num)
	a.designRoutes(mux, num)
	mux.HandleFunc("POST /api/bye", a.api(func(r *http.Request) (any, error) { a.idle.Store(58); return Dict{}, nil }))
	mux.HandleFunc("POST /api/quit", a.api(func(r *http.Request) (any, error) {
		if a.busy.Load() > 1 {
			return nil, bad("the app is busy")
		}
		a.once.Do(func() { close(a.quit) })
		return Dict{}, nil
	}))
}

func layoutTo(path string, l *Library, v *Version, t []Tri) error {
	_, p, _, err := l.combo(v.Combo)
	if err != nil {
		return bad("%s", err.Error())
	}
	t, err = layout(v.Transform.apply(t), v.Transform.Copies, brimGap(p))
	if err != nil {
		return bad("%s", err.Error())
	}
	return writeSTL(path, t)
}

func (a *App) guard(tok, host string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; frame-ancestors 'none'")
		if r.Host != host {
			http.Error(w, "forbidden", 403)
			return
		}
		if r.URL.Path == "/open" && r.URL.Query().Get("t") == tok {
			http.SetCookie(w, &http.Cookie{Name: "pb", Value: tok, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
			h.Set("Content-Type", "text/html")
			io.WriteString(w, `<!doctype html><meta http-equiv="refresh" content="0;url=/"><title>workbench</title>`)
			return
		}
		c, err := r.Cookie("pb")
		if err != nil || c.Value != tok {
			http.Error(w, "Open workbench from its shortcut.", 403)
			return
		}
		if o := r.Header.Get("Origin"); r.Method != "GET" && o != "" && o != "http://"+host {
			http.Error(w, "forbidden", 403)
			return
		}
		if r.URL.Path != "/api/bye" {
			a.idle.Store(0)
		}
		next.ServeHTTP(w, r)
	})
}

type running struct {
	Addr, Token string
	Pid         int
}

func runFile() string { return filepath.Join(dataDir(), "running.json") }

func call(r running, method, path string) bool {
	req, _ := http.NewRequest(method, "http://"+r.Addr+path, nil)
	req.AddCookie(&http.Cookie{Name: "pb", Value: r.Token})
	res, err := (&http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{Proxy: nil}}).Do(req)
	if err != nil {
		return false
	}
	res.Body.Close()
	return res.StatusCode == 200
}

func other() (running, bool) {
	var r running
	b, err := os.ReadFile(runFile())
	if err != nil || json.Unmarshal(b, &r) != nil || !strings.HasPrefix(r.Addr, "127.0.0.1:") {
		return r, false
	}
	return r, call(r, "GET", "/app.css")
}

func quitRunning() {
	if r, ok := other(); ok {
		call(r, "POST", "/api/quit")
		time.Sleep(1500 * time.Millisecond)
	}
}

func main() {
	if setup(os.Args[1:]) {
		return
	}
	// Started by an update: take over the old copy's address once it has let go.
	upHost, upTok := os.Getenv("PB_HOST"), os.Getenv("PB_TOKEN")
	os.Unsetenv("PB_HOST")
	os.Unsetenv("PB_TOKEN")
	updated := strings.HasPrefix(upHost, "127.0.0.1:") && len(upTok) == 48
	if r, ok := other(); ok && !updated {
		openWindow("http://" + r.Addr + "/open?t=" + r.Token)
		return
	}
	a := &App{store: Store{filepath.Join(dataDir(), "projects")}, quit: make(chan struct{})}
	if err := os.MkdirAll(a.store.Dir, 0o755); err != nil {
		alert("workbench can't write to its folder: " + err.Error())
		return
	}
	if b, err := os.ReadFile(a.cfgPath()); err == nil {
		json.Unmarshal(b, &a.cfg)
	}
	a.loadDesk()
	go a.follow()
	time.AfterFunc(20*time.Second, a.backup)
	left, _ := filepath.Glob(filepath.Join(dataDir(), "import*"))
	for _, d := range left {
		os.RemoveAll(d)
	}
	var ln net.Listener
	var err error
	if updated {
		for k := 0; k < 60; k++ {
			if ln, err = net.Listen("tcp4", upHost); err == nil {
				break
			}
			time.Sleep(250 * time.Millisecond)
		}
		updated = err == nil
	}
	if !updated {
		ln, err = net.Listen("tcp4", "127.0.0.1:0")
	}
	if err != nil {
		alert("workbench couldn't start: " + err.Error())
		return
	}
	tok, host := token(24), ln.Addr().String()
	if updated {
		tok = upTok
		stampVersion()
	}
	mux := http.NewServeMux()
	a.routes(mux)
	a.updateRoutes(mux, tok, host)
	a.startLogRoute(mux)
	// Some PCs have the wrong type registered for these, which would leave the window blank.
	for e, t := range map[string]string{".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".json": "application/json", ".svg": "image/svg+xml", ".html": "text/html; charset=utf-8"} {
		mime.AddExtensionType(e, t)
	}
	sub, _ := fs.Sub(webFS, "web")
	mux.Handle("GET /", http.FileServerFS(sub))
	mux.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, r *http.Request) { http.ServeFileFS(w, r, sub, "icon32.png") }) // browsers sometimes ask for it by this name
	writeFile(runFile(), running{host, tok, os.Getpid()}, 0o600)
	defer func() { // a newer copy may own this file by now
		if b, err := os.ReadFile(runFile()); err == nil && strings.Contains(string(b), fmt.Sprintf(`"Pid": %d`, os.Getpid())) {
			os.Remove(runFile())
		}
	}()
	go http.Serve(ln, a.guard(tok, host, mux))
	go keepIcon()
	go a.resumeHeat(updated)
	if !updated {
		openWindow("http://" + host + "/open?t=" + tok)
	}
	time.AfterFunc(5*time.Second, cleanUpdate)
	for {
		select {
		case <-a.quit:
			ln.Close()
			time.Sleep(300 * time.Millisecond)
			return
		case <-time.After(5 * time.Second):
			// Closes about 10 seconds after the window does, or after 5 minutes without one.
			a.mu.Lock()
			on := a.desk.Active != nil // stay in the background until the print ends
			a.mu.Unlock()
			if on {
				a.idle.Store(0)
			} else if a.busy.Load() == 0 && a.idle.Add(1) > 60 {
				return
			}
		}
	}
}
