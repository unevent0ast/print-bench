package main

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

// ---- Names and tags ----

var materialWord = regexp.MustCompile(`(?i)^(pla|pla\+|petg|pet|abs|asa|tpu|v\d+(\.\d+)*|3mf|stl)$`)
var wordSplit = regexp.MustCompile(`[^A-Za-z0-9+.]+`)

// shortName turns "arch-light-clip-v4-pull-tab-ABS" into "Arch Light Clip Pull Tab".
func shortName(s string) string {
	out := ""
	for _, w := range wordSplit.Split(s, -1) {
		w = strings.Trim(w, ".")
		if w == "" || materialWord.MatchString(w) {
			continue
		}
		w = strings.ToUpper(w[:1]) + w[1:]
		if len(out)+len(w)+1 > 32 {
			break
		}
		out = strings.TrimSpace(out + " " + w)
	}
	return orDefault(out, "Project")
}

var tagFor = map[string]string{
	"Strength": "Strength", "Bed grip": "Bed grip", "Supports": "Supports", "Speed": "Surface", "Fit and finish": "Fit",
	"Temperature": "Strength", "Cooling": "Surface", "Flow": "Surface",
}

func suggestTag(cs []Change) string {
	for _, c := range cs {
		switch {
		case c.Key == "layer_height" || c.Key == "seam_position":
			return "Surface"
		case strings.Contains(c.Key, "plate_temp"):
			return "Bed grip"
		}
		if s := settingFor(c.Kind, c.Key); s != nil {
			return tagFor[s.Group]
		}
	}
	return "Custom"
}

// stdName is the one naming rule: PB, what it is, the project and version, the main reason.
func stdName(kind, project string, v int, tag string, proc, fil Dict, cs []Change) string {
	get := func(d Dict, k string) string {
		for _, c := range cs {
			if c.Kind == kind && c.Key == k {
				return c.Value
			}
		}
		return str(d[k])
	}
	mat := orDefault(str(fil["filament_type"]), "Filament")
	what := ""
	if kind == "process" {
		h := get(proc, "layer_height")
		if len(h) == 3 {
			h += "0"
		}
		what = h + "mm " + mat
	} else {
		what = mat + " " + get(fil, "nozzle_temperature") + "C"
	}
	tag = strings.TrimSpace(badName.ReplaceAllString(tag, ""))
	return fmt.Sprintf("PB %s - %s v%d - %s", what, shortName(project), v, orDefault(tag, "Custom"))
}

func (l *Library) free(kind, name string) string {
	taken := func(n string) bool {
		for _, p := range l.all {
			if p.Kind == kind && strings.EqualFold(p.Name, n) {
				return true
			}
		}
		_, err := os.Stat(archived(kind, n))
		return err == nil
	}
	n := name
	for k := 2; taken(n); k++ {
		n = fmt.Sprintf("%s (%d)", name, k)
	}
	return n
}

// ---- Removing and restoring profiles ----

func archived(kind, name string) string {
	return filepath.Join(dataDir(), "removed", "profiles", kind, name+".json")
}

func readPreset(kind, path string) *Preset {
	b, err := os.ReadFile(path)
	var d Dict
	if err != nil || json.Unmarshal(b, &d) != nil {
		return nil
	}
	return &Preset{Kind: kind, Name: str(d["name"]), Path: path, User: true, Data: d}
}

// Find also looks among removed profiles, so an old version can still be sliced.
func (l *Library) Find(kind, name string) *Preset {
	if p := l.Get(kind, name); p != nil {
		return p
	}
	if name == "" || badName.MatchString(name) {
		return nil
	}
	return readPreset(kind, archived(kind, name))
}

func move(from, to string) error {
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return err
	}
	if os.Rename(from, to) == nil {
		return nil
	}
	b, err := os.ReadFile(from) // another drive
	if err != nil {
		return err
	}
	if err := os.WriteFile(to, b, 0o644); err != nil {
		return err
	}
	return os.Remove(from)
}

func infoOf(p string) string { return strings.TrimSuffix(p, filepath.Ext(p)) + ".info" }

func (l *Library) Remove(kind, name string) error {
	p := l.Get(kind, name)
	if p == nil {
		return nil
	}
	if !p.User || kind == "machine" {
		return fmt.Errorf("%q is built into OrcaSlicer, so it can't be deleted", name)
	}
	to := archived(kind, badName.ReplaceAllString(name, "_"))
	if err := move(p.Path, to); err != nil {
		return fmt.Errorf("couldn't delete %q: %w", name, err)
	}
	if _, err := os.Stat(infoOf(p.Path)); err == nil {
		move(infoOf(p.Path), infoOf(to))
	}
	return nil
}

func (l *Library) userDir(kind string) string {
	for _, p := range l.all {
		if p.User {
			return filepath.Join(l.Root, "user", p.Vendor, kind)
		}
	}
	return filepath.Join(l.Root, "user", "default", kind)
}

func (l *Library) Restore(kind, name string) error {
	if badName.MatchString(name) {
		return errors.New("that name isn't valid")
	}
	if l.Get(kind, name) != nil {
		return fmt.Errorf("a profile named %q already exists", name)
	}
	src := archived(kind, name)
	to := filepath.Join(l.userDir(kind), name+".json")
	if err := move(src, to); err != nil {
		return fmt.Errorf("couldn't restore %q", name)
	}
	if _, err := os.Stat(infoOf(src)); err == nil {
		move(infoOf(src), infoOf(to))
	}
	return nil
}

type Item struct {
	Kind    string `json:"kind"`
	Name    string `json:"name"`
	Project string `json:"project,omitempty"`
	V       int    `json:"v,omitempty"`
	Latest  bool   `json:"latest,omitempty"` // a project's newest version uses it
	Pick    bool   `json:"pick,omitempty"`
	Mod     int64  `json:"mod,omitempty"`
}

// made maps every profile this app created for a project to where it came from.
func made(ps []*Project) map[string]Item {
	m := map[string]Item{}
	for _, p := range ps {
		for _, v := range p.Versions {
			for _, c := range v.Changes {
				n := v.Combo.Process
				if c.Kind == "filament" {
					n = v.Combo.Filament
				}
				if _, ok := m[c.Kind+"|"+n]; !ok {
					m[c.Kind+"|"+n] = Item{Kind: c.Kind, Name: n, Project: p.Name, V: v.N}
				}
			}
		}
	}
	return m
}

func (a *App) inventory(l *Library) Dict {
	ps := a.store.All()
	mk, latest := made(ps), map[string]bool{}
	for _, p := range ps {
		if len(p.Versions) > 0 {
			c := p.Versions[len(p.Versions)-1].Combo
			latest["process|"+c.Process], latest["filament|"+c.Filament] = true, true
		}
	}
	a.mu.Lock()
	for _, x := range a.cfg.Picks {
		latest["process|"+x.Combo.Process], latest["filament|"+x.Combo.Filament] = true, true
	}
	a.mu.Unlock()
	ours, own, removed := []Item{}, []Item{}, []Item{}
	old := 0
	for _, p := range l.all {
		if !p.User || p.Kind == "machine" {
			continue
		}
		k := p.Kind + "|" + p.Name
		it, ok := mk[k]
		it.Kind, it.Name, it.Latest, it.Mod = p.Kind, p.Name, latest[k], p.Mod
		if ok || strings.HasPrefix(p.Name, "PB ") {
			it.Pick = !ok
			ours = append(ours, it)
			if ok && !strings.HasPrefix(p.Name, "PB ") {
				old++
			}
		} else {
			own = append(own, it)
		}
	}
	for _, k := range []string{"process", "filament"} {
		fs, _ := filepath.Glob(filepath.Join(dataDir(), "removed", "profiles", k, "*.json"))
		for _, f := range fs {
			removed = append(removed, Item{Kind: k, Name: strings.TrimSuffix(filepath.Base(f), ".json")})
		}
	}
	for _, s := range [][]Item{ours, own} {
		sort.Slice(s, func(i, j int) bool {
			if s[i].Project != s[j].Project {
				return s[i].Project < s[j].Project
			}
			return s[i].V > s[j].V || s[i].V == s[j].V && s[i].Name < s[j].Name
		})
	}
	return Dict{"ours": ours, "own": own, "removed": removed, "oldNames": old}
}

// renameOld gives profiles made by earlier versions of the app their standard names.
func (a *App) renameOld(l *Library) (int, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	ps, n := a.store.All(), 0
	for _, it := range made(ps) {
		p := l.Get(it.Kind, it.Name)
		if p == nil || !p.User || strings.HasPrefix(it.Name, "PB ") {
			continue
		}
		var v *Version
		for _, q := range ps {
			if q.Name == it.Project && q.V(it.V) != nil {
				v = q.V(it.V)
			}
		}
		if v == nil {
			continue
		}
		_, proc, fil, err := l.combo(v.Combo)
		if err != nil {
			continue
		}
		tag := suggestTag(v.Changes)
		if len(v.Tags) > 0 {
			tag = v.Tags[0]
		}
		name := l.free(it.Kind, stdName(it.Kind, it.Project, it.V, tag, proc, fil, nil))
		d := Dict{}
		for k, x := range p.Data {
			d[k] = x
		}
		d["name"] = name
		if it.Kind == "filament" {
			d["filament_settings_id"] = []any{name}
		} else {
			d["print_settings_id"] = name
		}
		b, _ := json.MarshalIndent(d, "", "    ")
		to := filepath.Join(filepath.Dir(p.Path), name+".json")
		if err := os.WriteFile(to, append(b, '\n'), 0o644); err != nil {
			return n, err
		}
		if x, err := os.ReadFile(infoOf(p.Path)); err == nil {
			os.WriteFile(infoOf(to), x, 0o644)
		}
		swap := func(c *Combo) {
			if it.Kind == "process" && c.Process == it.Name {
				c.Process = name
			}
			if it.Kind == "filament" && c.Filament == it.Name {
				c.Filament = name
			}
		}
		for _, q := range ps {
			hit := false
			for _, w := range q.Versions {
				ok, was := w.Sliced == w.key(), w.Combo
				swap(&w.Combo)
				if ok {
					w.Sliced = w.key()
				}
				hit = hit || was != w.Combo
			}
			if hit {
				if err := writeFile(filepath.Join(a.store.dir(q.ID), "project.json"), q, 0o644); err != nil {
					return n, err
				}
			}
		}
		swap(&a.cfg.Last)
		for x := range a.cfg.Picks {
			swap(&a.cfg.Picks[x].Combo)
		}
		os.Remove(p.Path)
		os.Remove(infoOf(p.Path))
		p.Name, p.Path, p.Data = name, to, d
		n++
	}
	return n, writeFile(a.cfgPath(), a.cfg, 0o600)
}

// ---- Quick picks ----

type Pick struct {
	Name  string `json:"name"`
	Combo Combo  `json:"combo"`
}

var quickMaterials = []string{"PLA", "PETG", "ABS", "ASA"}

type goal struct {
	name, base string
	set        map[string]string
}

var goals = []goal{
	{"Everyday", "0.20mm Standard @Flashforge AD5M 0.4 Nozzle", map[string]string{"wall_loops": "3", "sparse_infill_density": "15%"}},
	{"Strong", "0.20mm Standard @Flashforge AD5M 0.4 Nozzle", map[string]string{"wall_loops": "5", "top_shell_layers": "5", "bottom_shell_layers": "5", "sparse_infill_density": "40%"}},
	{"Fine", "0.12mm Fine @Flashforge AD5M 0.4 Nozzle", map[string]string{"wall_loops": "3", "top_shell_layers": "8", "bottom_shell_layers": "7", "outer_wall_speed": "60", "top_surface_speed": "60"}},
	{"Fast", "0.24mm Draft @Flashforge AD5M 0.4 Nozzle", map[string]string{"wall_loops": "2", "sparse_infill_density": "10%"}},
}

var materialSet = map[string]map[string]string{
	"PETG": {"outer_wall_speed": "100", "inner_wall_speed": "150", "sparse_infill_speed": "180", "top_surface_speed": "80"},
	"ABS":  {"outer_wall_speed": "120", "inner_wall_speed": "180", "sparse_infill_speed": "200", "top_surface_speed": "120", "brim_type": "outer_only", "brim_width": "6"},
	"ASA":  {"outer_wall_speed": "120", "inner_wall_speed": "180", "sparse_infill_speed": "200", "top_surface_speed": "120", "brim_type": "outer_only", "brim_width": "6"},
}

// quickCombo finds or makes the standard profile for a material and goal.
// The filament is the person's own newest profile for that material, or the built-in one.
func (a *App) quickCombo(l *Library, cur Combo, material, goalName string) (Combo, error) {
	var g *goal
	for x := range goals {
		if goals[x].name == goalName {
			g = &goals[x]
		}
	}
	if g == nil {
		return cur, bad("unknown quick pick")
	}
	m := l.Get("machine", cur.Machine)
	if m == nil || l.System(m) == nil || l.System(m).Name != "Flashforge Adventurer 5M 0.4 Nozzle" {
		return cur, bad("quick picks are for the Adventurer 5M with a 0.4 mm nozzle. Pick that printer first")
	}
	mk := made(a.store.All())
	fil := ""
	for _, f := range l.List("filament", cur.Machine) {
		if f.Type != material {
			continue
		}
		if _, ours := mk["filament|"+f.Name]; f.User && !ours && !strings.HasPrefix(f.Name, "PB ") {
			fil = f.Name
			break
		}
		if f.Name == "Flashforge Generic "+material {
			fil = f.Name
		}
	}
	if fil == "" {
		return cur, bad("OrcaSlicer has no %s filament profile for this printer", material)
	}
	base := l.Get("process", g.base)
	if base == nil {
		return cur, bad("OrcaSlicer is missing its built-in profile %q", g.base)
	}
	name := fmt.Sprintf("PB %smm %s - %s", g.base[:4], material, g.name)
	if l.Get("process", name) == nil {
		set := map[string]string{"enable_support": "0", "support_type": "tree(auto)", "support_on_build_plate_only": "1", "sparse_infill_pattern": "gyroid"}
		for k, v := range materialSet[material] {
			set[k] = v
		}
		for k, v := range g.set {
			set[k] = v
		}
		var cs []Change
		for k, v := range set {
			c := Change{Kind: "process", Key: k, Value: v}
			if err := checkChange(&c, material); err != nil {
				return cur, err
			}
			cs = append(cs, c)
		}
		if err := l.SaveDerived(base, name, cs); err != nil {
			return cur, bad("%s", err.Error())
		}
	}
	cur.Process, cur.Filament = name, fil
	return cur, nil
}

// ---- Versions ----

// branch copies a version's files into a new, not yet printed one.
func (a *App) branch(p *Project, v *Version) (*Version, error) {
	nv := *v
	nv.N, nv.UID, nv.Created, nv.Note, nv.Tags, nv.Changes = p.next(), token(8), now(), "", nil, nil
	nv.Info, nv.Checks, nv.Sliced, nv.Prints, nv.Feedback, nv.Advice = nil, meshChecks(v.Size), "", nil, nil, nil
	src, dst := a.store.vdir(p, v), a.store.vdir(p, &nv)
	if err := os.MkdirAll(dst, 0o755); err != nil {
		return nil, err
	}
	for _, f := range []string{"original." + v.Type, "model.stl", "base.stl"} {
		b, err := os.ReadFile(filepath.Join(src, f))
		if f == "base.stl" && err != nil {
			continue
		}
		if err != nil {
			return nil, err
		}
		if err := os.WriteFile(filepath.Join(dst, f), b, 0o644); err != nil {
			return nil, err
		}
	}
	return &nv, nil
}

func uidOf(id string, v *Version) string {
	h := sha256.Sum256([]byte(fmt.Sprint(id, "|", v.N, "|", v.Created, "|", v.Source)))
	return hex.EncodeToString(h[:8])
}

// ---- Projects: folders that hold files ----

func cleanGroup(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if len(s) > 60 {
		s = strings.TrimSpace(s[:60])
	}
	return strings.ToValidUTF8(s, "")
}

func allGroups(saved []string, ps []*Project) []string {
	out := []string{}
	add := func(g string) {
		if g = cleanGroup(g); g == "" {
			return
		}
		for _, x := range out {
			if x == g {
				return
			}
		}
		out = append(out, g)
	}
	for _, g := range saved {
		add(g)
	}
	for _, p := range ps {
		add(p.Group)
	}
	sort.Slice(out, func(i, j int) bool { return strings.ToLower(out[i]) < strings.ToLower(out[j]) })
	return out
}

func (a *App) groupRoutes(mux *http.ServeMux) {
	state := func() Dict {
		ps := a.store.All()
		return Dict{"groups": allGroups(a.cfg.Groups, ps), "projects": ps}
	}
	mux.HandleFunc("POST /api/groups", a.api(func(r *http.Request) (any, error) {
		var q struct{ Action, Name, To string }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		name, to := cleanGroup(q.Name), cleanGroup(q.To)
		have := allGroups(a.cfg.Groups, a.store.All())
		exists := func(n string) bool {
			for _, g := range have {
				if strings.EqualFold(g, n) {
					return true
				}
			}
			return false
		}
		if name == "" || (q.Action == "rename" && to == "") {
			return nil, bad("give the project a name")
		}
		switch q.Action {
		case "create":
			if exists(name) {
				return nil, bad("there's already a project called %q", name)
			}
			have = append(have, name)
		case "rename", "ungroup": // ungroup keeps every file, just outside a project
			if q.Action == "ungroup" {
				to = ""
			} else if !strings.EqualFold(name, to) && exists(to) {
				return nil, bad("there's already a project called %q", to)
			}
			for _, p := range a.store.All() {
				if p.Group == name {
					p.Group = to
					if err := a.store.Save(p); err != nil {
						return nil, err
					}
				}
			}
			for i, g := range have {
				if g == name {
					have[i] = to
				}
			}
		default:
			return nil, bad("unknown action")
		}
		a.cfg.Groups = allGroups(have, nil)
		if err := writeFile(a.cfgPath(), a.cfg, 0o600); err != nil {
			return nil, err
		}
		return state(), nil
	}))
	mux.HandleFunc("POST /api/project/{id}/group", a.api(func(r *http.Request) (any, error) {
		var q struct{ Group string }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		if _, err := a.edit(r.PathValue("id"), 0, func(p *Project, _ *Version) error { p.Group = cleanGroup(q.Group); return nil }); err != nil {
			return nil, err
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		// Remember the folder even when its last file leaves.
		a.cfg.Groups = allGroups(append(a.cfg.Groups, q.Group), a.store.All())
		return state(), writeFile(a.cfgPath(), a.cfg, 0o600)
	}))
}

// ---- Filament prices ----

func goodPrice(m string, v float64) bool { return m != "" && len(m) <= 20 && v >= 0 && v <= 2000 }

// setPrice replaces the map instead of changing it, because a reply may still be reading the old one.
func (a *App) setPrice(m string, v float64) {
	n := map[string]float64{m: v}
	for k, x := range a.cfg.Prices {
		if k != m {
			n[k] = x
		}
	}
	a.cfg.Prices = n
}

// ---- Moving between computers ----

type bundleInfo struct {
	Format  int    `json:"format"`
	App     string `json:"app"`
	Made    string `json:"made"`
	Printer struct {
		IP     string `json:"ip"`
		Serial string `json:"serial"`
	} `json:"printer"`
	Picks  []Pick             `json:"picks"`
	Groups []string           `json:"groups"`
	Prices map[string]float64 `json:"prices"`
	Spools []Spool            `json:"spools"`
	Last   Combo              `json:"last"`
}

const bundleExt = ".printbench"

// export writes projects, the person's OrcaSlicer profiles and their setups. The check code is never included.
func (a *App) export(w http.ResponseWriter, r *http.Request) {
	a.busy.Add(1)
	defer a.busy.Add(-1)
	fail := func(m string) { http.Error(w, m, 400) }
	l, err := a.library()
	if err != nil {
		fail(sentence(err.Error()))
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	ps, name := a.store.All(), "workbench "+time.Now().Format("2006-01-02")
	need := map[string]bool{}
	one := r.URL.Query().Get("project")
	if one != "" {
		p, err := a.store.Load(one)
		if err != nil {
			fail("Project not found.")
			return
		}
		ps, name = []*Project{p}, shortName(p.Name)
		for _, v := range p.Versions {
			need["process|"+v.Combo.Process], need["filament|"+v.Combo.Filament] = true, true
		}
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+bundleExt+`"`)
	a.bundle(w, l, ps, need, one, false)
}

// bundle writes everything a file for another computer holds. Callers hold a.mu.
func (a *App) bundle(w io.Writer, l *Library, ps []*Project, need map[string]bool, one string, light bool) error {
	z := zip.NewWriter(w)
	put := func(n string, b []byte) {
		if f, err := z.Create(n); err == nil {
			f.Write(b)
		}
	}
	var bi bundleInfo
	bi.Format, bi.App, bi.Made = 1, version, now()
	if one == "" {
		bi.Printer.IP, bi.Printer.Serial, bi.Picks, bi.Last, bi.Groups, bi.Prices = a.cfg.IP, a.cfg.Serial, a.cfg.Picks, a.cfg.Last, a.cfg.Groups, a.cfg.Prices
		bi.Spools = a.desk.Spools
	}
	b, _ := json.MarshalIndent(bi, "", " ")
	put("bundle.json", b)
	seen := map[string]bool{}
	addPreset := func(kind, name string, d Dict) {
		k := kind + "|" + name
		if seen[k] || (one != "" && !need[k]) {
			return
		}
		seen[k] = true
		c := Dict{}
		for k, v := range d {
			if !strings.HasPrefix(k, "printhost_") {
				c[k] = v
			}
		}
		b, _ := json.MarshalIndent(c, "", "    ")
		put("profiles/"+kind+"/"+hex.EncodeToString([]byte(name))+".json", b)
	}
	for _, p := range l.all {
		if p.User {
			addPreset(p.Kind, p.Name, p.Data)
		}
	}
	for _, p := range ps { // removed profiles that a version still points to
		for _, v := range p.Versions {
			for _, k := range [][2]string{{"process", v.Combo.Process}, {"filament", v.Combo.Filament}} {
				if q := l.Find(k[0], k[1]); q != nil && q.User {
					addPreset(k[0], k[1], q.Data)
				}
			}
		}
		b, _ := json.Marshal(p)
		put("projects/"+p.ID+"/project.json", b)
		for _, v := range p.Versions {
			es, _ := os.ReadDir(a.store.vdir(p, v))
			for _, e := range es {
				if b, err := os.ReadFile(filepath.Join(a.store.vdir(p, v), e.Name())); err == nil && bundleFile.MatchString(e.Name()) && !(light && e.Name() == "print.gcode") {
					put(fmt.Sprintf("projects/%s/v%d/%s", p.ID, v.N, e.Name()), b)
				}
			}
		}
	}
	return z.Close()
}

// backup keeps a weekly copy of everything but the sliced files, which can be made again.
func (a *App) backup() {
	dir := filepath.Join(dataDir(), "backups")
	old, _ := filepath.Glob(filepath.Join(dir, "*"+bundleExt))
	sort.Strings(old)
	if len(old) > 0 {
		if st, err := os.Stat(old[len(old)-1]); err == nil && time.Since(st.ModTime()) < 7*24*time.Hour {
			return
		}
	}
	l, err := a.library()
	if err != nil {
		return
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	ps := a.store.All()
	if len(ps) == 0 || os.MkdirAll(dir, 0o755) != nil {
		return
	}
	path := filepath.Join(dir, "Backup "+time.Now().Format("2006-01-02")+bundleExt)
	f, err := os.Create(path + ".tmp")
	if err != nil {
		return
	}
	err = a.bundle(f, l, ps, nil, "", true)
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		os.Remove(path + ".tmp")
		return
	}
	os.Rename(path+".tmp", path)
	for len(old) > 3 {
		os.Remove(old[0])
		old = old[1:]
	}
}

var hexColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

var bundleFile = regexp.MustCompile(`^(original\.(stl|obj|step|3mf)|model\.stl|base\.stl|print\.gcode|photo-[0-9a-f]{8}\.(jpg|png|webp))$`)

type merged struct {
	Projects int      `json:"projects"`
	Versions int      `json:"versions"`
	Profiles int      `json:"profiles"`
	Setups   int      `json:"setups"`
	Notes    []string `json:"notes"`
	Printer  bool     `json:"printer"`
}

func samePreset(a, b Dict) bool {
	f := func(d Dict) string {
		c := Dict{}
		for k, v := range d {
			if k != "version" && k != "post_process" && !strings.HasPrefix(k, "printhost_") {
				c[k] = v
			}
		}
		x, _ := json.Marshal(c)
		return string(x)
	}
	return f(a) == f(b)
}

// merge brings a bundle in without overwriting anything that's already here.
func (a *App) merge(path string) (*merged, error) {
	z, err := zip.OpenReader(path)
	if err != nil {
		return nil, bad("this isn't a workbench file, or it's damaged")
	}
	defer z.Close()
	files := map[string]*zip.File{}
	total := uint64(0)
	for _, f := range z.File {
		files[f.Name] = f
		total += f.UncompressedSize64
	}
	if total > 8<<30 || len(files) > 50000 {
		return nil, bad("this file is too large")
	}
	read := func(n string, max int64) ([]byte, error) {
		f := files[n]
		if f == nil {
			return nil, os.ErrNotExist
		}
		r, err := f.Open()
		if err != nil {
			return nil, err
		}
		defer r.Close()
		b, err := io.ReadAll(io.LimitReader(r, max+1))
		if int64(len(b)) > max {
			return nil, errors.New("too large")
		}
		return b, err
	}
	var bi bundleInfo
	b, err := read("bundle.json", 4<<20)
	if err != nil || json.Unmarshal(b, &bi) != nil || bi.Format == 0 {
		return nil, bad("this isn't a workbench file, or it's damaged")
	}
	if bi.Format > 1 {
		return nil, bad("this file came from a newer workbench. Update the app on this computer first")
	}
	l, err := a.library()
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	res := &merged{Notes: []string{}}

	// Profiles first, so projects can point at the right names.
	ren := map[string]string{}
	names := []string{}
	for n := range files {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		ps := strings.Split(n, "/")
		if len(ps) != 3 || ps[0] != "profiles" || (ps[1] != "machine" && ps[1] != "process" && ps[1] != "filament") {
			continue
		}
		b, err := read(n, 4<<20)
		var d Dict
		if err != nil || json.Unmarshal(b, &d) != nil {
			return nil, bad("a profile in this file is damaged, so nothing was brought in")
		}
		kind, name := ps[1], str(d["name"])
		if name == "" || len(name) > 160 || badName.MatchString(name) {
			continue
		}
		delete(d, "post_process") // a script that would run while slicing: never taken from a file
		if q := l.Get(kind, name); q != nil {
			if samePreset(q.Data, d) || !q.User {
				continue
			}
			if kind == "machine" {
				continue // printer addresses can differ between computers
			}
			nn := l.free(kind, name)
			ren[kind+"|"+name] = nn
			res.Notes = append(res.Notes, fmt.Sprintf("%q was different here, so the other computer's copy is saved as %q.", name, nn))
			name = nn
			d["name"] = nn
			if kind == "filament" {
				d["filament_settings_id"] = []any{nn}
			} else {
				d["print_settings_id"] = nn
			}
		}
		base := ""
		pr := &Preset{Kind: kind, Name: name, User: true, Data: d}
		if s := l.System(pr); s != nil {
			base = str(s.Data["setting_id"])
		} else {
			res.Notes = append(res.Notes, fmt.Sprintf("%q builds on a profile OrcaSlicer doesn't have here, so it was left out.", name))
			continue
		}
		dir := l.userDir(kind)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, err
		}
		out, _ := json.MarshalIndent(d, "", "    ")
		to := filepath.Join(dir, name+".json")
		if err := os.WriteFile(to, append(out, '\n'), 0o644); err != nil {
			return nil, err
		}
		os.WriteFile(infoOf(to), []byte(fmt.Sprintf("sync_info = \nuser_id = \nsetting_id = \nbase_id = %s\nupdated_time = %d\n", base, time.Now().Unix())), 0o644)
		pr.Path, pr.Vendor = to, filepath.Base(filepath.Dir(dir))
		l.all = append(l.all, pr)
		res.Profiles++
	}
	fix := func(c *Combo) {
		if n, ok := ren["process|"+c.Process]; ok {
			c.Process = n
		}
		if n, ok := ren["filament|"+c.Filament]; ok {
			c.Filament = n
		}
	}
	for _, n := range names {
		ps := strings.Split(n, "/")
		if len(ps) != 3 || ps[0] != "projects" || ps[2] != "project.json" || !idRe.MatchString(ps[1]) {
			continue
		}
		b, err := read(n, 64<<20)
		in := &Project{}
		if err != nil || json.Unmarshal(b, in) != nil {
			res.Notes = append(res.Notes, "One project was damaged and was left out.")
			continue
		}
		in.ID = ps[1]
		have, err := a.store.Load(in.ID)
		if err != nil {
			have = &Project{ID: in.ID, Name: in.Name, Group: cleanGroup(in.Group)}
			res.Projects++
		}
		changed := false
		for _, v := range in.Versions {
			if v == nil {
				continue
			}
			if v.UID == "" {
				v.UID = uidOf(in.ID, v)
			}
			ok, from := v.Sliced == v.key(), v.N
			fix(&v.Combo)
			if ok {
				v.Sliced = v.key()
			}
			var same *Version
			for _, h := range have.Versions {
				if h.UID == v.UID {
					same = h
				}
			}
			if same != nil && in.Updated <= have.Updated {
				continue // this computer's copy is the newer one
			}
			if same != nil {
				v.N = same.N
			} else if have.V(v.N) != nil {
				v.N = have.next()
			}
			dir := a.store.vdir(have, v)
			if err := os.MkdirAll(dir, 0o755); err != nil {
				return nil, err
			}
			pre := fmt.Sprintf("projects/%s/v%d/", in.ID, from)
			for _, m := range names {
				f := strings.TrimPrefix(m, pre)
				if f == m || !bundleFile.MatchString(f) {
					continue
				}
				b, err := read(m, 1<<30)
				if err != nil {
					return nil, bad("this file is damaged")
				}
				if err := os.WriteFile(filepath.Join(dir, f), b, 0o644); err != nil {
					return nil, err
				}
			}
			if same != nil {
				*same = *v
			} else {
				have.Versions = append(have.Versions, v)
				res.Versions++
			}
			changed = true
		}
		if in.Updated > have.Updated {
			have.Name, have.Group, have.Updated = orDefault(in.Name, have.Name), cleanGroup(in.Group), in.Updated
			changed = true
		}
		if changed {
			sort.SliceStable(have.Versions, func(i, j int) bool { return have.Versions[i].N < have.Versions[j].N })
			if err := writeFile(filepath.Join(a.store.dir(have.ID), "project.json"), have, 0o644); err != nil {
				return nil, err
			}
		}
	}
	for _, p := range bi.Picks {
		fix(&p.Combo)
		dup := false
		for _, q := range a.cfg.Picks {
			dup = dup || q.Name == p.Name
		}
		if !dup {
			a.cfg.Picks = append(a.cfg.Picks, p)
			res.Setups++
		}
	}
	a.cfg.Groups = allGroups(append(a.cfg.Groups, bi.Groups...), nil)
	a.editDeskLocked(func(d *Desk) error {
		for _, s := range bi.Spools {
			at := -1
			for i := range d.Spools {
				if d.Spools[i].ID == s.ID {
					at = i
				}
			}
			if at < 0 && s.ID != "" && s.Full > 0 {
				s.Loaded = s.Loaded && d.loaded("") == nil
				d.Spools = append(d.Spools, s)
			} else if at >= 0 && s.Left < d.Spools[at].Left {
				d.Spools[at].Left = s.Left // the lower figure has seen more prints
			}
		}
		return nil
	})
	for m, v := range bi.Prices {
		if _, ok := a.cfg.Prices[m]; !ok && goodPrice(m, v) {
			a.setPrice(m, v)
		}
	}
	if a.cfg.IP == "" && bi.Printer.IP != "" {
		a.cfg.IP, a.cfg.Serial = bi.Printer.IP, bi.Printer.Serial
	}
	if a.cfg.Last.Process == "" {
		fix(&bi.Last)
		a.cfg.Last = bi.Last
	}
	res.Printer = a.cfg.Code == ""
	return res, writeFile(a.cfgPath(), a.cfg, 0o600)
}

// ---- Routes ----

func (a *App) manageRoutes(mux *http.ServeMux, num func(*http.Request) int) {
	lib := func(f func(*http.Request, *Library) (any, error)) http.HandlerFunc {
		return a.api(func(r *http.Request) (any, error) {
			l, err := a.library()
			if err != nil {
				return nil, err
			}
			return f(r, l)
		})
	}
	mux.HandleFunc("GET /api/library", lib(func(r *http.Request, l *Library) (any, error) { return a.inventory(l), nil }))
	batch := func(do func(*Library, string, string) error) http.HandlerFunc {
		return lib(func(r *http.Request, l *Library) (any, error) {
			var q struct{ Items []Item }
			if err := body(r, &q); err != nil {
				return nil, err
			}
			for _, i := range q.Items {
				if i.Kind != "process" && i.Kind != "filament" {
					return nil, bad("only print and filament profiles can be changed here")
				}
				if err := do(l, i.Kind, i.Name); err != nil {
					return nil, bad("%s", err.Error())
				}
			}
			l, err := a.library()
			if err != nil {
				return nil, err
			}
			return a.inventory(l), nil
		})
	}
	mux.HandleFunc("POST /api/library/remove", batch((*Library).Remove))
	mux.HandleFunc("POST /api/library/restore", batch((*Library).Restore))
	mux.HandleFunc("POST /api/library/rename", lib(func(r *http.Request, l *Library) (any, error) {
		if _, err := a.renameOld(l); err != nil {
			return nil, err
		}
		l, err := a.library()
		if err != nil {
			return nil, err
		}
		return a.inventory(l), nil
	}))
	mux.HandleFunc("POST /api/project/{id}/{n}/names", lib(func(r *http.Request, l *Library) (any, error) {
		var q struct {
			Changes []Change
			Tag     string
		}
		if err := body(r, &q); err != nil {
			return nil, err
		}
		p, v, err := a.read(r.PathValue("id"), num(r))
		if err != nil {
			return nil, err
		}
		tag := orDefault(strings.TrimSpace(q.Tag), suggestTag(q.Changes))
		names, err := a.names(l, p, v, q.Changes, tag)
		return Dict{"names": names, "tag": tag}, err
	}))
	mux.HandleFunc("POST /api/project/{id}/{n}/quick", lib(func(r *http.Request, l *Library) (any, error) {
		var q struct{ Material, Goal, Setup string }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		_, v, err := a.read(r.PathValue("id"), num(r))
		if err != nil {
			return nil, err
		}
		c := v.Combo
		if q.Setup != "" {
			a.mu.Lock()
			ok := false
			for _, x := range a.cfg.Picks {
				if x.Name == q.Setup {
					c, ok = x.Combo, true
				}
			}
			a.mu.Unlock()
			if !ok {
				return nil, bad("that setup was removed")
			}
			if _, _, _, err := l.combo(c); err != nil {
				return nil, bad("%s", err.Error())
			}
		} else {
			if c.Machine == "" {
				c = a.defaults(l)
			}
			if c, err = a.quickCombo(l, c, q.Material, q.Goal); err != nil {
				return nil, err
			}
			c.Supports = ""
		}
		return a.setCombo(r.PathValue("id"), num(r), c, v.Transform)
	}))
	mux.HandleFunc("POST /api/setups", a.api(func(r *http.Request) (any, error) {
		var q struct {
			Name   string
			Combo  Combo
			Delete bool
		}
		if err := body(r, &q); err != nil {
			return nil, err
		}
		q.Name = strings.TrimSpace(q.Name)
		if q.Name == "" || len(q.Name) > 40 {
			return nil, bad("give the setup a name under 40 characters")
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		out := []Pick{}
		for _, p := range a.cfg.Picks {
			if p.Name != q.Name {
				out = append(out, p)
			}
		}
		if !q.Delete {
			out = append(out, Pick{q.Name, q.Combo})
		}
		a.cfg.Picks = out
		return out, writeFile(a.cfgPath(), a.cfg, 0o600)
	}))
	// Deleted versions and projects wait in the app's "removed" folder, so Undo works.
	mux.HandleFunc("POST /api/project/{id}/{n}/delete", a.api(func(r *http.Request) (any, error) {
		tok := token(8)
		dst := filepath.Join(dataDir(), "removed", "versions", tok)
		out, err := a.edit(r.PathValue("id"), num(r), func(p *Project, v *Version) error {
			if len(p.Versions) < 2 {
				return bad("this is the only version. Delete the file instead")
			}
			if err := writeFile(filepath.Join(dst, "undo.json"), Dict{"project": p.ID, "version": v}, 0o644); err != nil {
				return err
			}
			if err := os.Rename(a.store.vdir(p, v), filepath.Join(dst, "files")); err != nil {
				return fmt.Errorf("couldn't delete it: %w", err)
			}
			for i, x := range p.Versions {
				if x == v {
					p.Versions = append(p.Versions[:i:i], p.Versions[i+1:]...)
					break
				}
			}
			return nil
		})
		return Dict{"project": out, "undo": tok}, err
	}))
	mux.HandleFunc("POST /api/project/{id}/delete", a.api(func(r *http.Request) (any, error) {
		a.mu.Lock()
		defer a.mu.Unlock()
		p, err := a.store.Load(r.PathValue("id"))
		if err != nil {
			return nil, httpErr{404, err.Error()}
		}
		tok := token(8)
		dst := filepath.Join(dataDir(), "removed", "versions", tok)
		if err := writeFile(filepath.Join(dst, "undo.json"), Dict{"project": p.ID}, 0o644); err != nil {
			return nil, err
		}
		if err := os.Rename(a.store.dir(p.ID), filepath.Join(dst, "files")); err != nil {
			return nil, fmt.Errorf("couldn't delete it: %w", err)
		}
		return Dict{"undo": tok}, nil
	}))
	mux.HandleFunc("POST /api/undo", a.api(func(r *http.Request) (any, error) {
		var q struct{ Undo string }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		if !idRe.MatchString(q.Undo) {
			return nil, bad("nothing to undo")
		}
		dir := filepath.Join(dataDir(), "removed", "versions", q.Undo)
		b, err := os.ReadFile(filepath.Join(dir, "undo.json"))
		var u struct {
			Project string
			Version *Version
		}
		if err != nil || json.Unmarshal(b, &u) != nil || !idRe.MatchString(u.Project) {
			return nil, bad("nothing to undo")
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		if u.Version == nil {
			if err := os.Rename(filepath.Join(dir, "files"), a.store.dir(u.Project)); err != nil {
				return nil, err
			}
			os.RemoveAll(dir)
			return a.store.Load(u.Project)
		}
		p, err := a.store.Load(u.Project)
		if err != nil {
			return nil, err
		}
		if p.V(u.Version.N) != nil {
			u.Version.N = p.next()
		}
		if err := os.Rename(filepath.Join(dir, "files"), a.store.vdir(p, u.Version)); err != nil {
			return nil, err
		}
		os.RemoveAll(dir)
		p.Versions = append(p.Versions, u.Version)
		sort.SliceStable(p.Versions, func(i, j int) bool { return p.Versions[i].N < p.Versions[j].N })
		return p, a.store.Save(p)
	}))
	a.groupRoutes(mux)
	mux.HandleFunc("POST /api/price", a.api(func(r *http.Request) (any, error) {
		var q struct {
			Material string
			PerKg    float64
		}
		if err := body(r, &q); err != nil {
			return nil, err
		}
		if !goodPrice(q.Material, q.PerKg) {
			return nil, bad("the price should be between $0 and $2,000 per kg")
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		a.setPrice(q.Material, q.PerKg)
		return a.cfg.Prices, writeFile(a.cfgPath(), a.cfg, 0o600)
	}))
	mux.HandleFunc("POST /api/backups", a.api(func(r *http.Request) (any, error) {
		d := filepath.Join(dataDir(), "backups")
		os.MkdirAll(d, 0o755)
		return Dict{"ok": true}, openFolder(d)
	}))
	mux.HandleFunc("GET /api/export", a.export)
	mux.HandleFunc("GET /api/installer", func(w http.ResponseWriter, r *http.Request) {
		self, err := os.Executable()
		if err != nil {
			http.Error(w, "not found", 404)
			return
		}
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", `attachment; filename="Print Bench.exe"`)
		http.ServeFile(w, r, self)
	})
	mux.HandleFunc("POST /api/bring", a.api(func(r *http.Request) (any, error) {
		f, err := os.CreateTemp(dataDir(), "import*.zip")
		if err != nil {
			return nil, err
		}
		defer os.Remove(f.Name())
		_, err = io.Copy(f, r.Body)
		f.Close()
		if err != nil {
			return nil, bad("the file couldn't be read")
		}
		return a.merge(f.Name())
	}))
}

func (a *App) names(l *Library, p *Project, v *Version, cs []Change, tag string) (map[string]string, error) {
	_, proc, fil, err := l.combo(v.Combo)
	if err != nil {
		return nil, bad("%s", err.Error())
	}
	out := map[string]string{}
	for _, c := range cs {
		if c.Kind == "process" || c.Kind == "filament" {
			out[c.Kind] = ""
		}
	}
	for k := range out {
		out[k] = l.free(k, stdName(k, p.Name, p.next(), tag, proc, fil, cs))
	}
	return out, nil
}

// setCombo changes a version's profiles or position. A version that was already printed is
// left as the record of that print, and the change goes into a new one.
func (a *App) setCombo(id string, n int, c Combo, t Transform) (any, error) {
	out, err := a.edit(id, n, func(p *Project, v *Version) error {
		if v.Type == "3mf" {
			t = Transform{Scale: 100, Copies: t.Copies} // it keeps the position saved in it
		}
		if c == v.Combo && t == v.Transform {
			return nil
		}
		if len(v.Prints) > 0 || v.Feedback != nil {
			nv, err := a.branch(p, v)
			if err != nil {
				return err
			}
			p.Versions = append(p.Versions, nv)
			v = nv
		}
		v.Combo, v.Transform = c, t
		return nil
	})
	if err == nil {
		a.mu.Lock()
		a.cfg.Last = c
		a.cfg.Last.Supports = ""
		writeFile(a.cfgPath(), a.cfg, 0o600)
		a.mu.Unlock()
	}
	return out, err
}
