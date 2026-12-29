package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

type Dict = map[string]any

type Preset struct {
	Kind, Name, Vendor, Path string
	User                     bool
	Data                     Dict
	Mod                      int64
}

type Library struct {
	Root string
	all  []*Preset
}

func str(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case []any:
		if len(t) > 0 {
			return str(t[0])
		}
	case float64:
		return strconv.FormatFloat(t, 'f', -1, 64)
	}
	return ""
}

// LoadLibrary reads OrcaSlicer's own preset folders. It never writes.
func LoadLibrary(root string) (*Library, error) {
	l := &Library{Root: root}
	if st, err := os.Stat(root); err != nil || !st.IsDir() {
		return nil, errors.New("OrcaSlicer's profile folder wasn't found. Open OrcaSlicer once, or set the folder in Setup")
	}
	add := func(base, vendor string, user bool) {
		for _, k := range []string{"machine", "process", "filament"} {
			filepath.WalkDir(filepath.Join(base, k), func(p string, d os.DirEntry, err error) error {
				if err != nil || d.IsDir() || !strings.EqualFold(filepath.Ext(p), ".json") {
					return nil
				}
				b, err := os.ReadFile(p)
				if err != nil {
					return nil
				}
				var data Dict
				if json.Unmarshal([]byte(strings.TrimPrefix(string(b), "\ufeff")), &data) != nil {
					return nil
				}
				n := str(data["name"])
				if n == "" {
					n = strings.TrimSuffix(filepath.Base(p), filepath.Ext(p))
				}
				pr := &Preset{Kind: k, Name: n, Vendor: vendor, Path: p, User: user, Data: data}
				if i, e := d.Info(); e == nil {
					pr.Mod = i.ModTime().Unix()
				}
				l.all = append(l.all, pr)
				return nil
			})
		}
	}
	for _, sub := range []struct {
		dir  string
		user bool
	}{{"user", true}, {"system", false}} {
		es, _ := os.ReadDir(filepath.Join(root, sub.dir))
		for _, e := range es {
			if e.IsDir() {
				add(filepath.Join(root, sub.dir, e.Name()), e.Name(), sub.user)
			}
		}
	}
	return l, nil
}

func (l *Library) Get(kind, name string) *Preset {
	var hit *Preset
	for _, p := range l.all {
		if p.Kind == kind && p.Name == name {
			if p.User {
				return p
			}
			if hit == nil || p.Vendor == "Flashforge" {
				hit = p
			}
		}
	}
	return hit
}

// parent looks in the preset's own vendor first: several vendors reuse names like fdm_filament_abs.
func (l *Library) parent(p *Preset) *Preset {
	n := str(p.Data["inherits"])
	if n == "" {
		return nil
	}
	var hit *Preset
	for _, q := range l.all {
		if q.Kind != p.Kind || q.Name != n || q == p {
			continue
		}
		if q.Vendor == p.Vendor {
			return q
		}
		if hit == nil || q.Vendor == "Flashforge" {
			hit = q
		}
	}
	return hit
}

// SystemName is the built-in preset a user preset descends from (or itself).
func (l *Library) System(p *Preset) *Preset {
	for i := 0; p != nil && p.User && i < 10; i++ {
		p = l.parent(p)
	}
	return p
}

func (l *Library) Flatten(p *Preset) (Dict, error) {
	chain := []*Preset{p}
	for q := p; str(q.Data["inherits"]) != ""; {
		n := l.parent(q)
		if n == nil {
			return nil, fmt.Errorf("profile %q builds on %q, which isn't installed in OrcaSlicer", p.Name, str(q.Data["inherits"]))
		}
		if len(chain) > 20 {
			return nil, fmt.Errorf("profile %q has a circular base", p.Name)
		}
		chain = append(chain, n)
		q = n
	}
	out := Dict{}
	for i := len(chain) - 1; i >= 0; i-- {
		for k, v := range chain[i].Data {
			out[k] = v
		}
	}
	delete(out, "inherits")
	if p.User {
		if s := l.System(p); s != nil {
			out["inherits"] = s.Name
		}
	} else {
		out["from"] = "system"
	}
	return out, nil
}

type PresetInfo struct {
	Name string `json:"name"`
	User bool   `json:"user"`
	Type string `json:"type,omitempty"`
	Host string `json:"-"`
	Mod  int64  `json:"mod"`
}

func (l *Library) List(kind, machine string) []PresetInfo {
	out := []PresetInfo{}
	sys := ""
	if m := l.Get("machine", machine); m != nil {
		if s := l.System(m); s != nil {
			sys = s.Name
		}
	}
	seen := map[string]bool{}
	for _, p := range l.all {
		if p.Kind != kind || seen[p.Name] || (!p.User && str(p.Data["instantiation"]) != "true") {
			continue
		}
		f, err := l.Flatten(p)
		if err != nil {
			continue
		}
		info := PresetInfo{Name: p.Name, User: p.User, Mod: p.Mod}
		if kind == "machine" {
			if !strings.HasPrefix(str(f["printer_model"]), "Flashforge Adventurer 5M") {
				continue
			}
			info.Host = str(f["print_host"])
		} else {
			ok := false
			if a, _ := f["compatible_printers"].([]any); a != nil {
				for _, v := range a {
					ok = ok || str(v) == sys || str(v) == machine
				}
			}
			if !ok {
				continue
			}
			info.Type = str(f["filament_type"])
		}
		seen[p.Name] = true
		out = append(out, info)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].User != out[j].User {
			return out[i].User
		}
		if out[i].User && out[i].Mod != out[j].Mod {
			return out[i].Mod > out[j].Mod
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// ---- Settings that can be changed from the app or suggested by Claude ----

type Setting struct {
	Key   string   `json:"key"`
	Kind  string   `json:"kind"`
	Label string   `json:"label"`
	Group string   `json:"group"`
	Unit  string   `json:"unit,omitempty"`
	Min   float64  `json:"min"`
	Max   float64  `json:"max"`
	Int   bool     `json:"int,omitempty"`
	Pct   bool     `json:"pct,omitempty"`
	Bool  bool     `json:"bool,omitempty"`
	Opts  []string `json:"opts,omitempty"`
}

func n(kind, group, key, label, unit string, min, max float64) Setting {
	return Setting{Key: key, Kind: kind, Label: label, Group: group, Unit: unit, Min: min, Max: max}
}
func i(s Setting) Setting { s.Int = true; return s }

var settings = []Setting{
	n("process", "Strength", "layer_height", "Layer height", "mm", .08, .28),
	i(n("process", "Strength", "wall_loops", "Walls", "", 1, 12)),
	i(n("process", "Strength", "top_shell_layers", "Top layers", "", 0, 12)),
	i(n("process", "Strength", "bottom_shell_layers", "Bottom layers", "", 0, 12)),
	{Key: "sparse_infill_density", Kind: "process", Label: "Infill", Group: "Strength", Unit: "%", Min: 0, Max: 100, Pct: true, Int: true},
	{Key: "sparse_infill_pattern", Kind: "process", Label: "Infill pattern", Group: "Strength", Opts: []string{"gyroid", "grid", "cubic", "adaptivecubic", "triangles", "tri-hexagon", "honeycomb", "zig-zag", "crosshatch", "lightning", "concentric"}},
	n("process", "Bed grip", "initial_layer_print_height", "First layer height", "mm", .1, .3),
	n("process", "Bed grip", "initial_layer_speed", "First layer speed", "mm/s", 10, 100),
	{Key: "brim_type", Kind: "process", Label: "Brim", Group: "Bed grip", Opts: []string{"auto_brim", "outer_only", "inner_only", "outer_and_inner", "no_brim"}},
	n("process", "Bed grip", "brim_width", "Brim width", "mm", 0, 20),
	i(n("process", "Bed grip", "raft_layers", "Raft layers", "", 0, 6)),
	{Key: "enable_support", Kind: "process", Label: "Supports", Group: "Supports", Bool: true},
	{Key: "support_type", Kind: "process", Label: "Support type", Group: "Supports", Opts: []string{"tree(auto)", "normal(auto)"}},
	{Key: "support_on_build_plate_only", Kind: "process", Label: "Supports from plate only", Group: "Supports", Bool: true},
	i(n("process", "Supports", "support_threshold_angle", "Support angle", "°", 0, 90)),
	n("process", "Speed", "outer_wall_speed", "Outer wall speed", "mm/s", 10, 300),
	n("process", "Speed", "inner_wall_speed", "Inner wall speed", "mm/s", 10, 400),
	n("process", "Speed", "sparse_infill_speed", "Infill speed", "mm/s", 10, 400),
	n("process", "Speed", "internal_solid_infill_speed", "Solid infill speed", "mm/s", 10, 400),
	n("process", "Speed", "top_surface_speed", "Top surface speed", "mm/s", 10, 300),
	n("process", "Speed", "travel_speed", "Travel speed", "mm/s", 50, 600),
	n("process", "Speed", "outer_wall_acceleration", "Outer wall acceleration", "mm/s²", 500, 10000),
	n("process", "Fit and finish", "xy_hole_compensation", "Hole size adjustment", "mm", -.5, .5),
	n("process", "Fit and finish", "xy_contour_compensation", "Outer size adjustment", "mm", -.5, .5),
	n("process", "Fit and finish", "elefant_foot_compensation", "First layer inset", "mm", 0, .5),
	{Key: "seam_position", Kind: "process", Label: "Seam", Group: "Fit and finish", Opts: []string{"aligned", "nearest", "back", "random"}},
	{Key: "reduce_crossing_wall", Kind: "process", Label: "Avoid crossing walls", Group: "Fit and finish", Bool: true},
	i(n("filament", "Temperature", "nozzle_temperature_initial_layer", "Nozzle, first layer", "°C", 170, 280)),
	i(n("filament", "Temperature", "nozzle_temperature", "Nozzle", "°C", 170, 280)),
	i(n("filament", "Temperature", "hot_plate_temp_initial_layer", "Smooth plate, first layer", "°C", 0, 110)),
	i(n("filament", "Temperature", "hot_plate_temp", "Smooth plate", "°C", 0, 110)),
	i(n("filament", "Temperature", "textured_plate_temp_initial_layer", "Textured plate, first layer", "°C", 0, 110)),
	i(n("filament", "Temperature", "textured_plate_temp", "Textured plate", "°C", 0, 110)),
	i(n("filament", "Cooling", "fan_min_speed", "Fan, lowest", "%", 0, 100)),
	i(n("filament", "Cooling", "fan_max_speed", "Fan, highest", "%", 0, 100)),
	i(n("filament", "Cooling", "overhang_fan_speed", "Fan on overhangs", "%", 0, 100)),
	i(n("filament", "Cooling", "close_fan_the_first_x_layers", "Layers before fan starts", "", 0, 20)),
	i(n("filament", "Cooling", "slow_down_layer_time", "Slow down under", "s", 0, 60)),
	n("filament", "Flow", "filament_flow_ratio", "Flow", "", .8, 1.2),
	n("filament", "Flow", "pressure_advance", "Pressure advance", "", 0, .2),
	n("filament", "Flow", "filament_max_volumetric_speed", "Top flow rate", "mm³/s", 1, 32),
	n("filament", "Flow", "filament_retraction_length", "Retraction", "mm", 0, 3),
}

func settingFor(kind, key string) *Setting {
	for x := range settings {
		if settings[x].Kind == kind && settings[x].Key == key {
			return &settings[x]
		}
	}
	return nil
}

type Change struct {
	Kind   string `json:"kind"`
	Key    string `json:"key"`
	Label  string `json:"label,omitempty"`
	From   string `json:"from,omitempty"`
	Value  string `json:"value"`
	Reason string `json:"reason,omitempty"`
}

// tempLimits: highest nozzle and plate temperatures the app will save for a material.
func tempLimits(material string) (float64, float64) {
	m := strings.ToUpper(material)
	switch {
	case strings.HasPrefix(m, "PLA"):
		return 240, 70
	case strings.HasPrefix(m, "PETG"), strings.HasPrefix(m, "PET"):
		return 270, 90
	case strings.HasPrefix(m, "TPU"):
		return 250, 70
	}
	return 280, 110
}

func checkChange(c *Change, material string) error {
	s := settingFor(c.Kind, c.Key)
	if s == nil {
		return fmt.Errorf("%s isn't a setting this app changes", c.Key)
	}
	c.Label = s.Label
	v := strings.TrimSpace(c.Value)
	if s.Bool {
		switch strings.ToLower(v) {
		case "1", "true", "on", "yes":
			c.Value = "1"
		case "0", "false", "off", "no":
			c.Value = "0"
		default:
			return fmt.Errorf("%s must be on or off", s.Label)
		}
		return nil
	}
	if s.Opts != nil {
		for _, o := range s.Opts {
			if o == v {
				c.Value = v
				return nil
			}
		}
		return fmt.Errorf("%s can't be %q", s.Label, v)
	}
	f, err := strconv.ParseFloat(strings.TrimSpace(strings.TrimSuffix(v, "%")), 64)
	if err != nil || f != f {
		return fmt.Errorf("%s needs a number", s.Label)
	}
	max := s.Max
	if c.Kind == "filament" {
		nz, bed := tempLimits(material)
		if strings.HasPrefix(c.Key, "nozzle_temp") && nz < max {
			max = nz
		}
		if strings.Contains(c.Key, "plate_temp") && bed < max {
			max = bed
		}
	}
	if f < s.Min || f > max {
		return fmt.Errorf("%s must be between %v and %v%s", s.Label, s.Min, max, s.Unit)
	}
	if s.Int && f != float64(int(f)) {
		return fmt.Errorf("%s must be a whole number", s.Label)
	}
	c.Value = strconv.FormatFloat(f, 'f', -1, 64)
	if s.Pct {
		c.Value += "%"
	}
	return nil
}

var badName = regexp.MustCompile(`[<>\[\]:/\\|?*"\x00-\x1f]`)

// SaveDerived writes a NEW user preset next to the user's own. It refuses to replace an existing one.
func (l *Library) SaveDerived(base *Preset, name string, changes []Change) error {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 120 || badName.MatchString(name) || strings.HasSuffix(name, ".") {
		return errors.New(`profile names can't be empty or use < > [ ] : / \ | ? * "`)
	}
	for _, p := range l.all {
		if p.Kind == base.Kind && strings.EqualFold(p.Name, name) {
			return fmt.Errorf("a profile named %q already exists. Pick another name", name)
		}
	}
	sys := l.System(base)
	if sys == nil {
		return fmt.Errorf("couldn't find the built-in profile behind %q", base.Name)
	}
	d := Dict{}
	if base.User {
		// Carry over everything between this preset and the built-in one.
		for q := base; q != nil && q.User; q = l.parent(q) {
			for k, v := range q.Data {
				if _, ok := d[k]; !ok {
					d[k] = v
				}
			}
		}
	} else if v, ok := base.Data["version"]; ok {
		d["version"] = v
	}
	if str(d["version"]) == "" || !base.User {
		d["version"] = l.vendorVersion(sys.Vendor)
	}
	d["from"], d["inherits"], d["name"], d["is_custom_defined"] = "User", sys.Name, name, "0"
	delete(d, "setting_id")
	if base.Kind == "filament" {
		d["filament_settings_id"] = []any{name}
	} else {
		d["print_settings_id"] = name
	}
	flat, err := l.Flatten(base)
	if err != nil {
		return err
	}
	for _, c := range changes {
		if c.Kind != base.Kind {
			continue
		}
		if c.Kind == "filament" {
			k := 1
			if a, ok := flat[c.Key].([]any); ok && len(a) > 0 {
				k = len(a)
			}
			a := make([]any, k)
			for x := range a {
				a[x] = c.Value
			}
			d[c.Key] = a
		} else {
			d[c.Key] = c.Value
		}
	}
	dir := filepath.Join(l.Root, "user", "default", base.Kind)
	if base.User {
		dir = l.userDir(base.Kind)
	} else {
		for _, p := range l.all {
			if p.User {
				dir = filepath.Join(l.Root, "user", p.Vendor, base.Kind)
				break
			}
		}
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(d, "", "    ")
	path := filepath.Join(dir, name+".json")
	f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return fmt.Errorf("couldn't save the profile: %w", err)
	}
	_, err = f.Write(append(b, '\n'))
	if e := f.Close(); err == nil {
		err = e
	}
	if err != nil {
		os.Remove(path)
		return err
	}
	info := fmt.Sprintf("sync_info = \nuser_id = \nsetting_id = \nbase_id = %s\nupdated_time = %d\n", str(sys.Data["setting_id"]), time.Now().Unix())
	return os.WriteFile(filepath.Join(dir, name+".info"), []byte(info), 0o644)
}

func (l *Library) vendorVersion(vendor string) string {
	b, err := os.ReadFile(filepath.Join(l.Root, "system", vendor+".json"))
	var d Dict
	if err == nil && json.Unmarshal(b, &d) == nil && str(d["version"]) != "" {
		// 02.03.00.03 -> 2.3.0.3, the form OrcaSlicer writes in user presets
		ps := strings.Split(str(d["version"]), ".")
		for x, p := range ps {
			if v, e := strconv.Atoi(p); e == nil {
				ps[x] = strconv.Itoa(v)
			}
		}
		return strings.Join(ps, ".")
	}
	return "2.3.0.3"
}
