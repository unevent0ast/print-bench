package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
)

const thumbW, thumbH = 140, 110 // the size the Adventurer 5M profile asks for

// renderThumb draws the model from the front right, on a clear background.
func renderThumb(ts []Tri) *image.NRGBA { return renderView(ts, -35, 32, thumbW, thumbH, 4) }

func renderView(ts []Tri, az, el float64, thumbW, thumbH, ss int) *image.NRGBA {
	w, h := thumbW*ss, thumbH*ss
	az, el = az*math.Pi/180, el*math.Pi/180
	ca, sa, ce, se := math.Cos(az), math.Sin(az), math.Cos(el), math.Sin(el)
	proj := func(x, y, z float64) [3]float64 {
		x, y = x*ca-y*sa, x*sa+y*ca
		return [3]float64{x, z*ce + y*se, y*ce - z*se} // right, up, away
	}
	lo, hi := [2]float64{1e9, 1e9}, [2]float64{-1e9, -1e9}
	ps := make([][3][3]float64, len(ts))
	for i, t := range ts {
		for v := 0; v < 3; v++ {
			p := proj(float64(t[v*3]), float64(t[v*3+1]), float64(t[v*3+2]))
			ps[i][v] = p
			for a := 0; a < 2; a++ {
				lo[a], hi[a] = math.Min(lo[a], p[a]), math.Max(hi[a], p[a])
			}
		}
	}
	s := math.Min(float64(w)*.88/math.Max(hi[0]-lo[0], .01), float64(h)*.88/math.Max(hi[1]-lo[1], .01))
	cx, cy := (lo[0]+hi[0])/2, (lo[1]+hi[1])/2
	depth := make([]float64, w*h)
	shade := make([]float64, w*h)
	for i := range depth {
		depth[i] = math.Inf(1)
	}
	for _, t := range ps {
		var p [3][3]float64
		for v := range p {
			p[v] = [3]float64{(t[v][0]-cx)*s + float64(w)/2, float64(h)/2 - (t[v][1]-cy)*s, t[v][2] * s}
		}
		ux, uy, uz := t[1][0]-t[0][0], t[1][1]-t[0][1], t[1][2]-t[0][2]
		vx, vy, vz := t[2][0]-t[0][0], t[2][1]-t[0][1], t[2][2]-t[0][2]
		nx, ny, nz := uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx
		l := math.Sqrt(nx*nx + ny*ny + nz*nz)
		area := (p[1][0]-p[0][0])*(p[2][1]-p[0][1]) - (p[2][0]-p[0][0])*(p[1][1]-p[0][1])
		if l == 0 || math.Abs(area) < 1e-9 {
			continue
		}
		if nz > 0 { // face the viewer, whichever way the file winds its triangles
			nx, ny, nz = -nx, -ny, -nz
		}
		lit := .34 + .66*math.Max(0, (-.35*nx+.75*ny-.56*nz)/l)
		x0 := int(math.Max(0, math.Floor(math.Min(p[0][0], math.Min(p[1][0], p[2][0])))))
		x1 := int(math.Min(float64(w-1), math.Ceil(math.Max(p[0][0], math.Max(p[1][0], p[2][0])))))
		y0 := int(math.Max(0, math.Floor(math.Min(p[0][1], math.Min(p[1][1], p[2][1])))))
		y1 := int(math.Min(float64(h-1), math.Ceil(math.Max(p[0][1], math.Max(p[1][1], p[2][1])))))
		for y := y0; y <= y1; y++ {
			for x := x0; x <= x1; x++ {
				fx, fy := float64(x)+.5, float64(y)+.5
				a := ((p[1][0]-fx)*(p[2][1]-fy) - (p[2][0]-fx)*(p[1][1]-fy)) / area
				b := ((p[2][0]-fx)*(p[0][1]-fy) - (p[0][0]-fx)*(p[2][1]-fy)) / area
				c := 1 - a - b
				if a < 0 || b < 0 || c < 0 {
					continue
				}
				if z := a*p[0][2] + b*p[1][2] + c*p[2][2]; z < depth[y*w+x] {
					depth[y*w+x], shade[y*w+x] = z, lit
				}
			}
		}
	}
	img := image.NewNRGBA(image.Rect(0, 0, thumbW, thumbH))
	for y := 0; y < thumbH; y++ {
		for x := 0; x < thumbW; x++ {
			n, l := 0.0, 0.0
			for j := 0; j < ss; j++ {
				for i := 0; i < ss; i++ {
					if k := (y*ss+j)*w + x*ss + i; !math.IsInf(depth[k], 1) {
						n++
						l += shade[k]
					}
				}
			}
			if n > 0 {
				l /= n
				img.SetNRGBA(x, y, color.NRGBA{uint8(250 * l), uint8(200 * l), uint8(52 * l), uint8(255 * n / float64(ss*ss))})
			}
		}
	}
	return img
}

// addThumb puts the preview picture in a print file, in the form OrcaSlicer uses.
// Only comment lines are added, so what the printer does stays the same.
func addThumb(path string, ts []Tri) error {
	b, err := os.ReadFile(path)
	if err != nil || bytes.Contains(b, []byte("; thumbnail begin ")) || len(ts) == 0 {
		return err
	}
	var pic, o bytes.Buffer
	if err := png.Encode(&pic, renderThumb(ts)); err != nil {
		return err
	}
	e := base64.StdEncoding.EncodeToString(pic.Bytes())
	fmt.Fprintf(&o, "; THUMBNAIL_BLOCK_START\n\n;\n; thumbnail begin %dx%d %d\n", thumbW, thumbH, len(e))
	for len(e) > 78 {
		fmt.Fprintf(&o, "; %s\n", e[:78])
		e = e[78:]
	}
	fmt.Fprintf(&o, "; %s\n; thumbnail end\n; THUMBNAIL_BLOCK_END\n\n", e)
	at := 0
	if k := bytes.Index(b, []byte("; HEADER_BLOCK_END")); k >= 0 {
		if n := bytes.IndexByte(b[k:], '\n'); n >= 0 {
			at = k + n + 1
			o = *bytes.NewBuffer(append([]byte("\n"), o.Bytes()...))
		}
	}
	out := append(append(append(make([]byte, 0, len(b)+o.Len()), b[:at]...), o.Bytes()...), b[at:]...)
	if err := os.WriteFile(path+".tmp", out, 0o644); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

// thumb is the small picture beside a file's name. It's drawn once, then kept until the model is turned or replaced.
func (a *App) thumb(w http.ResponseWriter, r *http.Request) {
	n, _ := strconv.Atoi(r.PathValue("n"))
	p, v, err := a.read(r.PathValue("id"), n)
	if err != nil {
		http.Error(w, "not found", 404)
		return
	}
	src := filepath.Join(a.store.vdir(p, v), "model.stl")
	st, err := os.Stat(src)
	if err != nil {
		http.Error(w, "no model", 404)
		return
	}
	t := v.Transform
	t.Copies = 0
	k := sha256.Sum256([]byte(fmt.Sprint(p.ID, v.N, t, st.Size(), st.ModTime().UnixNano())))
	dst := filepath.Join(dataDir(), "thumbs", fmt.Sprintf("%x.png", k[:12]))
	if _, err := os.Stat(dst); err != nil {
		a.drawing.Lock()
		defer a.drawing.Unlock()
		if _, err := os.Stat(dst); err != nil {
			ts, err := readSTL(src)
			if err != nil || len(ts) == 0 {
				http.Error(w, "no model", 404)
				return
			}
			var pic bytes.Buffer
			png.Encode(&pic, renderView(t.apply(ts), -35, 32, 112, 88, 3))
			os.MkdirAll(filepath.Dir(dst), 0o755)
			if err := os.WriteFile(dst, pic.Bytes(), 0o644); err != nil {
				w.Header().Set("Content-Type", "image/png")
				w.Write(pic.Bytes())
				return
			}
		}
	}
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFile(w, r, dst)
}
