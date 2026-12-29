package main

import (
	"fmt"
	"math"
	"net/http"
	"path/filepath"
	"sort"
	"strconv"
)

// ---- Copies ----

const plateHalf = 106.0 // leaves a small edge, and the front strip where the printer primes

// brimGap is the space one copy's brim needs around it.
func brimGap(proc Dict) float64 {
	w, _ := strconv.ParseFloat(str(proc["brim_width"]), 64)
	switch str(proc["brim_type"]) {
	case "no_brim", "inner_only":
		return 0
	case "auto_brim", "":
		return math.Max(w, 4)
	}
	return w
}

// grid finds the best simple layout: how many fit across and back, turned or not.
func grid(sz [3]float64, brim float64) (nx, ny int, turn bool) {
	gap := 2*brim + 3
	room := 2 * (plateHalf - brim)
	fit := func(a float64) int {
		if a > room {
			return 0
		}
		return int((room-a)/(a+gap)) + 1
	}
	nx, ny = fit(sz[0]), fit(sz[1])
	return nx, ny, false
}

// layout repeats a centered mesh across the plate.
func layout(ts []Tri, n int, brim float64) ([]Tri, error) {
	if n <= 1 {
		return ts, nil
	}
	sz := size(ts)
	nx, ny, _ := grid(sz, brim)
	if n > nx*ny {
		return nil, fmt.Errorf("only %d of these fit on the plate at once", max(nx*ny, 1))
	}
	// Keep the block of copies as square as possible, so the nozzle travels less.
	best, cost := 0, math.Inf(1)
	px, py := sz[0]+2*brim+3, sz[1]+2*brim+3
	for c := 1; c <= nx; c++ {
		r := (n + c - 1) / c
		if r > ny {
			continue
		}
		if k := math.Max(float64(c)*px, float64(r)*py); k < cost {
			best, cost = c, k
		}
	}
	rows := (n + best - 1) / best
	out := make([]Tri, 0, len(ts)*n)
	for i := 0; i < n; i++ {
		dx := float32((float64(i%best) - float64(best-1)/2) * px)
		dy := float32((float64(i/best) - float64(rows-1)/2) * py)
		for _, t := range ts {
			for v := 0; v < 9; v += 3 {
				t[v] += dx
				t[v+1] += dy
			}
			out = append(out, t)
		}
	}
	return out, nil
}

// ---- Which way up ----

type facet struct {
	n    [3]float64
	area float64
}

func normal(t Tri) facet {
	ux, uy, uz := float64(t[3]-t[0]), float64(t[4]-t[1]), float64(t[5]-t[2])
	vx, vy, vz := float64(t[6]-t[0]), float64(t[7]-t[1]), float64(t[8]-t[2])
	x, y, z := uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx
	l := math.Sqrt(x*x + y*y + z*z)
	if l == 0 {
		return facet{}
	}
	return facet{[3]float64{x / l, y / l, z / l}, l / 2}
}

// faces measures what touches the plate and what hangs over nothing, for a given "down".
func faces(ts []Tri, fs []facet, d [3]float64) (contact, over, height float64) {
	low, high := math.Inf(1), math.Inf(-1)
	dot := func(t Tri, v int) float64 {
		return -(float64(t[v])*d[0] + float64(t[v+1])*d[1] + float64(t[v+2])*d[2])
	}
	for _, t := range ts {
		for v := 0; v < 9; v += 3 {
			h := dot(t, v)
			low, high = math.Min(low, h), math.Max(high, h)
		}
	}
	for i, t := range ts {
		down := fs[i].n[0]*d[0] + fs[i].n[1]*d[1] + fs[i].n[2]*d[2]
		if down < .74 { // steeper than about 48 degrees prints without help
			continue
		}
		if h := math.Max(dot(t, 0), math.Max(dot(t, 3), dot(t, 6))) - low; h < .25 {
			contact += fs[i].area
		} else {
			over += fs[i].area
		}
	}
	return contact, over, high - low
}

func bestDown(ts []Tri, fs []facet) (rx, ry float64) {
	type cand struct {
		d [3]float64
		a float64
	}
	bins := map[[3]int]*cand{}
	for _, f := range fs {
		if f.area == 0 {
			continue
		}
		k := [3]int{int(math.Round(f.n[0] * 12)), int(math.Round(f.n[1] * 12)), int(math.Round(f.n[2] * 12))}
		c := bins[k]
		if c == nil {
			c = &cand{}
			bins[k] = c
		}
		for i := range c.d {
			c.d[i] += f.n[i] * f.area
		}
		c.a += f.area
	}
	cs := []*cand{{d: [3]float64{0, 0, -1}, a: math.Inf(1)}}
	for _, c := range bins {
		cs = append(cs, c)
	}
	sort.Slice(cs, func(i, j int) bool { return cs[i].a > cs[j].a })
	if len(cs) > 24 {
		cs = cs[:24]
	}
	best, pick := math.Inf(1), [3]float64{0, 0, -1}
	for i, c := range cs {
		l := math.Sqrt(c.d[0]*c.d[0] + c.d[1]*c.d[1] + c.d[2]*c.d[2])
		if l == 0 {
			continue
		}
		d := [3]float64{c.d[0] / l, c.d[1] / l, c.d[2] / l}
		contact, over, h := faces(ts, fs, d)
		score := 1.5*over - contact + 2*h
		if contact < 10 {
			score += 5000 // nothing much to stand on
		}
		if i == 0 {
			score -= 1 // leave it alone on a tie
		}
		if score < best {
			best, pick = score, d
		}
	}
	a := math.Atan2(pick[1], pick[2])
	z := math.Hypot(pick[1], pick[2])
	b := math.Atan2(-pick[0], z) + math.Pi
	deg := func(r float64) float64 {
		v := math.Mod(math.Round(r*180/math.Pi*100)/100+720, 360)
		return v
	}
	return deg(a), deg(b)
}

func (a *App) geometryRoutes(mux *http.ServeMux, num func(*http.Request) int) {
	load := func(r *http.Request) (*Project, *Version, []Tri, error) {
		p, v, err := a.read(r.PathValue("id"), num(r))
		if err != nil {
			return nil, nil, nil, err
		}
		if v.Type == "gcode" {
			return nil, nil, nil, bad("this file is already sliced")
		}
		t, err := readSTL(filepath.Join(a.store.vdir(p, v), "model.stl"))
		return p, v, t, err
	}
	mux.HandleFunc("GET /api/project/{id}/{n}/shape", a.api(func(r *http.Request) (any, error) {
		_, v, t, err := load(r)
		if err != nil {
			return nil, err
		}
		t = v.Transform.apply(t)
		fs := make([]facet, len(t))
		for i := range t {
			fs[i] = normal(t[i])
		}
		contact, over, _ := faces(t, fs, [3]float64{0, 0, -1})
		brim := 4.0
		if l, err := a.library(); err == nil {
			if _, p, _, err := l.combo(v.Combo); err == nil {
				brim = brimGap(p)
			}
		}
		nx, ny, _ := grid(size(t), brim)
		return Dict{"contact": contact, "overhang": over, "max": nx * ny, "needsSupport": over > 60 && over > contact*.04}, nil
	}))
	mux.HandleFunc("POST /api/project/{id}/{n}/orient", a.api(func(r *http.Request) (any, error) {
		p, v, t, err := load(r)
		if err != nil {
			return nil, err
		}
		if v.Type == "3mf" {
			return nil, bad("3MF files keep the position saved in them")
		}
		fs := make([]facet, len(t))
		for i := range t {
			fs[i] = normal(t[i])
		}
		tr := v.Transform
		tr.RX, tr.RY = bestDown(t, fs)
		tr.RZ = 0
		return a.setCombo(p.ID, v.N, v.Combo, tr)
	}))
}
