package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"os"
	"strconv"
	"strings"
)

type Tri [9]float32

type Transform struct {
	RX     float64 `json:"rx"`
	RY     float64 `json:"ry"`
	RZ     float64 `json:"rz"`
	Scale  float64 `json:"scale"`            // percent
	Copies int     `json:"copies,omitempty"` // 0 or 1 means one
}

func readSTL(path string) ([]Tri, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if len(b) >= 84 {
		c := int(binary.LittleEndian.Uint32(b[80:]))
		if c > 0 && len(b) >= 84+c*50 && (len(b) == 84+c*50 || !bytes.HasPrefix(bytes.TrimSpace(b), []byte("solid"))) {
			t := make([]Tri, c)
			for i := range t {
				for j := 0; j < 9; j++ {
					t[i][j] = math.Float32frombits(binary.LittleEndian.Uint32(b[84+i*50+12+j*4:]))
				}
			}
			return checkMesh(t)
		}
	}
	var t []Tri
	var cur Tri
	k := 0
	sc := bufio.NewScanner(bytes.NewReader(b))
	sc.Buffer(make([]byte, 1<<16), 1<<20)
	for sc.Scan() {
		f := strings.Fields(sc.Text())
		if len(f) == 4 && strings.EqualFold(f[0], "vertex") {
			for j := 0; j < 3; j++ {
				v, err := strconv.ParseFloat(f[j+1], 32)
				if err != nil {
					return nil, errors.New("this STL file is damaged")
				}
				cur[k] = float32(v)
				k++
			}
			if k == 9 {
				t = append(t, cur)
				k = 0
			}
		}
	}
	if len(t) == 0 {
		return nil, errors.New("no shape was found in this file")
	}
	return checkMesh(t)
}

func checkMesh(t []Tri) ([]Tri, error) {
	for _, x := range t {
		for _, v := range x {
			if v != v || math.Abs(float64(v)) > 1e6 {
				return nil, errors.New("this model has impossible coordinates")
			}
		}
	}
	return t, nil
}

func (t Transform) apply(ts []Tri) []Tri {
	s := t.Scale / 100
	if s <= 0 {
		s = 1
	}
	r := math.Pi / 180
	cx, sx, cy, sy, cz, sz := math.Cos(t.RX*r), math.Sin(t.RX*r), math.Cos(t.RY*r), math.Sin(t.RY*r), math.Cos(t.RZ*r), math.Sin(t.RZ*r)
	out := make([]Tri, len(ts))
	lo, hi := [3]float64{1e9, 1e9, 1e9}, [3]float64{-1e9, -1e9, -1e9}
	for i, q := range ts {
		for v := 0; v < 9; v += 3 {
			x, y, z := float64(q[v])*s, float64(q[v+1])*s, float64(q[v+2])*s
			y, z = y*cx-z*sx, y*sx+z*cx
			x, z = x*cy+z*sy, -x*sy+z*cy
			x, y = x*cz-y*sz, x*sz+y*cz
			for a, w := range [3]float64{x, y, z} {
				out[i][v+a] = float32(w)
				lo[a], hi[a] = math.Min(lo[a], w), math.Max(hi[a], w)
			}
		}
	}
	d := [3]float32{float32((lo[0] + hi[0]) / 2), float32((lo[1] + hi[1]) / 2), float32(lo[2])}
	for i := range out {
		for v := 0; v < 9; v++ {
			out[i][v] -= d[v%3]
		}
	}
	return out
}

func size(ts []Tri) [3]float64 {
	lo, hi := [3]float64{1e9, 1e9, 1e9}, [3]float64{-1e9, -1e9, -1e9}
	for _, q := range ts {
		for v := 0; v < 9; v++ {
			lo[v%3], hi[v%3] = math.Min(lo[v%3], float64(q[v])), math.Max(hi[v%3], float64(q[v]))
		}
	}
	return [3]float64{hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]}
}

func writeSTL(path string, ts []Tri) error {
	b := make([]byte, 84+50*len(ts))
	copy(b, "Print Bench")
	binary.LittleEndian.PutUint32(b[80:], uint32(len(ts)))
	for i, q := range ts {
		for j, v := range q {
			binary.LittleEndian.PutUint32(b[84+i*50+12+j*4:], math.Float32bits(v))
		}
	}
	return os.WriteFile(path, b, 0o644)
}

func meshChecks(s [3]float64) []Check {
	var c []Check
	if s[0] > 220 || s[1] > 220 || s[2] > 220 {
		c = append(c, Check{"warn", "Bigger than the printer", fmt.Sprintf("%.0f x %.0f x %.0f mm. The limit is 220 mm each way.", s[0], s[1], s[2])})
	}
	if math.Max(s[0], math.Max(s[1], s[2])) < 2 {
		c = append(c, Check{"warn", "Very small", "It may have been drawn in inches. Try a scale of 2540%."})
	}
	return c
}
