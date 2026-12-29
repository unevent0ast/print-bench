package main

import (
	"bufio"
	"fmt"
	"math"
	"os"
	"regexp"
	"strconv"
	"strings"
)

type Check struct {
	Level  string `json:"level"` // ok, info, warn, stop
	Title  string `json:"title"`
	Detail string `json:"detail,omitempty"`
}

type GcodeInfo struct {
	Model    string     `json:"model"`
	NozzleD  string     `json:"nozzleDia"`
	Filament string     `json:"filament"`
	Bed      float64    `json:"bed"`
	Nozzle   float64    `json:"nozzle"`
	MaxNoz   float64    `json:"maxNozzle"`
	MaxBed   float64    `json:"maxBed"`
	Min      [3]float64 `json:"min"`
	Max      [3]float64 `json:"max"`
	Time     string     `json:"time"`
	Grams    string     `json:"grams"`
	Layers   string     `json:"layers"`
	Supports bool       `json:"supports"`
	Moves    int        `json:"moves"`
	Tools    int        `json:"tools"`
}

func words(l string) map[byte]float64 {
	if x := strings.IndexByte(l, ';'); x >= 0 {
		l = l[:x]
	}
	m := map[byte]float64{}
	for _, w := range strings.Fields(l)[1:] {
		if v, err := strconv.ParseFloat(w[1:], 64); err == nil {
			m[w[0]&^32] = v
		}
	}
	return m
}

var toolRe = regexp.MustCompile(`^T([1-9]\d*)\b`)

func ReadGcode(path string) (*GcodeInfo, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	g := &GcodeInfo{Min: [3]float64{1e9, 1e9, 1e9}, Max: [3]float64{-1e9, -1e9, -1e9}}
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 32<<20)
	rel := false
	pos := [3]float64{}
	for sc.Scan() {
		l := strings.TrimSpace(sc.Text())
		if l == "" {
			continue
		}
		if l[0] == ';' {
			c := strings.TrimSpace(l[1:])
			if strings.HasPrefix(c, "TYPE:Support") {
				g.Supports = true
			}
			k, v, ok := strings.Cut(c, " = ")
			if !ok {
				if a, b, ok := strings.Cut(c, ": "); ok && a == "total layer number" {
					g.Layers = b
				}
				continue
			}
			v = strings.TrimSpace(v)
			switch k {
			case "printer_model":
				g.Model = v
			case "nozzle_diameter":
				g.NozzleD = v
			case "filament_type":
				g.Filament = v
			case "estimated printing time (normal mode)":
				g.Time = v
			case "total filament used [g]", "filament used [g]":
				if g.Grams == "" {
					g.Grams = v
				}
			}
			continue
		}
		fs := strings.Fields(l)
		if len(fs) == 0 {
			continue
		}
		switch strings.ToUpper(fs[0]) {
		case "G91":
			rel = true
		case "G90":
			rel = false
		case "G0", "G1", "G2", "G3":
			w := words(l)
			_, e := w['E']
			moved := false
			for x, a := range []byte("XYZ") {
				if v, ok := w[a]; ok {
					if rel {
						v += pos[x]
					}
					pos[x] = v
					moved = moved || x < 2
				}
			}
			for x := range pos {
				g.Min[x], g.Max[x] = math.Min(g.Min[x], pos[x]), math.Max(g.Max[x], pos[x])
			}
			if moved && e && w['E'] > 0 {
				g.Moves++
			}
		case "M104", "M109":
			s := words(l)['S']
			if s > 0 && g.Nozzle == 0 {
				g.Nozzle = s
			}
			g.MaxNoz = math.Max(g.MaxNoz, s)
		case "M140", "M190":
			s := words(l)['S']
			if s > 0 && g.Bed == 0 {
				g.Bed = s
			}
			g.MaxBed = math.Max(g.MaxBed, s)
		default:
			if m := toolRe.FindStringSubmatch(l); m != nil {
				g.Tools++
			}
		}
	}
	return g, sc.Err()
}

type Expect struct {
	Bed, Nozzle float64
	Material    string
	Profile     string
}

func (g *GcodeInfo) Checks(e *Expect) []Check {
	var c []Check
	add := func(l, t, d string, a ...any) { c = append(c, Check{l, t, fmt.Sprintf(d, a...)}) }
	switch {
	case g.Moves == 0:
		add("stop", "Nothing to print", "This file has no printing moves.")
	case g.Model == "":
		add("stop", "Printer unknown", "The file doesn't say which printer it's for. Slice the model here instead.")
	case g.Model == "Flashforge Adventurer 5M":
		add("ok", "Made for the Adventurer 5M", "")
	case g.Model == "Flashforge Adventurer 5M Pro":
		add("warn", "Made for the 5M Pro", "It has the same plate size, but slicing it for your 5M is safer.")
	default:
		add("stop", "Made for another printer", "This file is for %s. Slice the model here instead.", g.Model)
	}
	if g.NozzleD != "" && !strings.HasPrefix(g.NozzleD, "0.4") {
		add("warn", "Nozzle size "+g.NozzleD+" mm", "Print it only if that nozzle is fitted.")
	}
	if g.Tools > 0 {
		add("stop", "More than one filament", "The 5M prints one filament at a time.")
	}
	if g.Min[0] < -110.5 || g.Max[0] > 110.5 || g.Min[1] < -110.5 || g.Max[1] > 110.5 {
		add("stop", "Goes past the plate", "X %.0f to %.0f, Y %.0f to %.0f. The plate runs from -110 to 110.", g.Min[0], g.Max[0], g.Min[1], g.Max[1])
	} else if g.Max[2] > 221 {
		add("stop", "Too tall", "It reaches %.0f mm. The printer stops at 220 mm.", g.Max[2])
	} else if g.Min[2] < -0.01 {
		add("stop", "Moves below the plate", "The lowest move is %.2f mm.", g.Min[2])
	} else {
		add("ok", "Fits the printer", "")
	}
	if g.MaxNoz > 280 || g.MaxBed > 110 {
		add("stop", "Too hot", "It asks for %.0f°C at the nozzle and %.0f°C at the plate. The limits are 280 and 110.", g.MaxNoz, g.MaxBed)
	} else if e != nil {
		if g.Bed != e.Bed {
			add("stop", "Plate temperature doesn't match", "The file says %.0f°C, but %s says %.0f°C.", g.Bed, e.Profile, e.Bed)
		} else if g.Nozzle != e.Nozzle {
			add("stop", "Nozzle temperature doesn't match", "The file says %.0f°C, but %s says %.0f°C.", g.Nozzle, e.Profile, e.Nozzle)
		} else {
			add("ok", "Temperatures match your profile", "Plate %.0f°C, nozzle %.0f°C on the first layer.", g.Bed, g.Nozzle)
		}
	} else if g.Bed == 0 || g.Nozzle == 0 {
		add("warn", "Temperature missing", "The file doesn't set both the plate and the nozzle.")
	} else {
		add("info", "Temperatures set by the file", "Plate %.0f°C, nozzle %.0f°C. Check that suits %s.", g.Bed, g.Nozzle, orDefault(g.Filament, "your filament"))
	}
	if g.Supports {
		add("info", "Supports are included", "Turn them off in Settings if the part doesn't need them.")
	}
	return c
}

func orDefault(a, b string) string {
	if a == "" {
		return b
	}
	return a
}

func blocked(c []Check) bool {
	for _, x := range c {
		if x.Level == "stop" {
			return true
		}
	}
	return false
}
