package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

func runOrca(exe, dir string, args ...string) error {
	if exe == "" {
		return errors.New("OrcaSlicer wasn't found. Set its location in Setup")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	dd := filepath.Join(dir, "orca-data") // its own data folder, so your open OrcaSlicer is never touched
	os.MkdirAll(dd, 0o755)
	res := filepath.Join(dir, "result.json")
	os.Remove(res)
	cmd := exec.CommandContext(ctx, exe, append([]string{"--datadir", dd, "--outputdir", dir}, args...)...)
	cmd.Dir = dir
	hide(cmd)
	out, err := cmd.CombinedOutput()
	if ctx.Err() != nil {
		return errors.New("OrcaSlicer took more than 10 minutes, so it was stopped")
	}
	var r struct {
		Code   *int   `json:"return_code"`
		Error  string `json:"error_string"`
		Plates []struct {
			Warning string `json:"warning_message"`
		} `json:"sliced_plates"`
	}
	if b, e := os.ReadFile(res); e == nil {
		json.Unmarshal(b, &r)
	}
	if r.Code != nil && *r.Code != 0 {
		return fmt.Errorf("OrcaSlicer couldn't do it: %s", r.Error)
	}
	// OrcaSlicer only writes result.json on some systems. Without it, the exit code decides,
	// and every caller checks that the output file really exists.
	if err != nil {
		s := strings.TrimSpace(string(out))
		if len(s) > 300 {
			s = s[len(s)-300:]
		}
		return fmt.Errorf("OrcaSlicer stopped early. %v %s", err, s)
	}
	return nil
}

// toSTL has OrcaSlicer turn OBJ, STEP or 3MF files into one mesh.
func toSTL(exe, src string) ([]Tri, error) {
	tmp, err := os.MkdirTemp("", "printbench")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmp)
	if err := runOrca(exe, tmp, "--allow-newer-file=1", "--export-stl", src); err != nil {
		return nil, err
	}
	fs, _ := filepath.Glob(filepath.Join(tmp, "stl", "*.stl"))
	more, _ := filepath.Glob(filepath.Join(tmp, "*.stl"))
	var all []Tri
	for _, f := range append(fs, more...) {
		t, err := readSTL(f)
		if err != nil {
			return nil, err
		}
		all = append(all, t...)
	}
	if len(all) == 0 {
		return nil, errors.New("no shape was found in this file")
	}
	return all, nil
}

type Combo struct {
	Machine  string `json:"machine"`
	Process  string `json:"process"`
	Filament string `json:"filament"`
	Plate    string `json:"plate"`              // smooth or textured
	Supports string `json:"supports,omitempty"` // on, off, or empty to follow the profile
}

func (c Combo) plateNames() (string, string) {
	if c.Plate == "textured" {
		return "Textured PEI Plate", "textured_plate_temp"
	}
	return "High Temp Plate", "hot_plate_temp"
}

func (l *Library) combo(c Combo) (m, p, f Dict, err error) {
	get := func(kind, name, label string) (Dict, error) {
		x := l.Find(kind, name)
		if x == nil {
			return nil, fmt.Errorf("the %s profile %q isn't in OrcaSlicer any more. Pick another", label, name)
		}
		return l.Flatten(x)
	}
	if m, err = get("machine", c.Machine, "printer"); err != nil {
		return
	}
	if p, err = get("process", c.Process, "print"); err != nil {
		return
	}
	switch c.Supports {
	case "on":
		p["enable_support"] = "1"
	case "off":
		p["enable_support"] = "0"
	}
	f, err = get("filament", c.Filament, "filament")
	return
}

func sliceModel(exe string, l *Library, c Combo, model string, is3mf bool, dest string) (*GcodeInfo, []Check, error) {
	m, p, f, err := l.combo(c)
	if err != nil {
		return nil, nil, err
	}
	tmp, err := os.MkdirTemp("", "printbench")
	if err != nil {
		return nil, nil, err
	}
	defer os.RemoveAll(tmp)
	paths := map[string]string{}
	for k, d := range map[string]Dict{"machine": m, "process": p, "filament": f} {
		for _, s := range []string{"print_host", "printhost_apikey", "printhost_user", "printhost_password"} {
			delete(d, s)
		}
		b, _ := json.Marshal(d)
		paths[k] = filepath.Join(tmp, k+".json")
		if err := os.WriteFile(paths[k], b, 0o600); err != nil {
			return nil, nil, err
		}
	}
	plate, key := c.plateNames()
	run := func(arrange string) ([]string, error) {
		old, _ := filepath.Glob(filepath.Join(tmp, "*.gcode"))
		for _, o := range old {
			os.Remove(o)
		}
		err := runOrca(exe, tmp, "--load-settings", paths["machine"]+";"+paths["process"], "--load-filaments", paths["filament"],
			"--curr-bed-type", plate, "--allow-newer-file=1", "--arrange", arrange, "--orient", "0", "--slice", "0", model)
		g, _ := filepath.Glob(filepath.Join(tmp, "*.gcode"))
		sort.Strings(g)
		if err == nil && len(g) == 0 {
			err = errors.New("OrcaSlicer finished but didn't make a print file")
		}
		return g, err
	}
	first := "1"
	if is3mf {
		first = "0" // keep the layout saved in the project
	}
	g, err := run(first)
	if err != nil && is3mf {
		g, err = run("1")
	}
	if err != nil {
		return nil, nil, err
	}
	b, err := os.ReadFile(g[0])
	if err != nil {
		return nil, nil, err
	}
	info, err := ReadGcode(g[0])
	if err != nil {
		return nil, nil, err
	}
	bed, _ := strconv.ParseFloat(str(f[key+"_initial_layer"]), 64)
	noz, _ := strconv.ParseFloat(str(f["nozzle_temperature_initial_layer"]), 64)
	checks := info.Checks(&Expect{Bed: bed, Nozzle: noz, Material: str(f["filament_type"]), Profile: c.Filament})
	if len(g) > 1 {
		checks = append(checks, Check{"warn", "Only the first plate", fmt.Sprintf("This project has %d plates. The app prints plate 1.", len(g))})
	}
	if err := os.WriteFile(dest, b, 0o644); err != nil {
		return nil, nil, err
	}
	return info, checks, nil
}
