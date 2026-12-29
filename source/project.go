package main

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

type Feedback struct {
	Rating string   `json:"rating"`
	Tags   []string `json:"tags"`
	Notes  string   `json:"notes"`
	Photos []string `json:"photos"`
	Time   string   `json:"time"`
}

type PrintLog struct {
	Time    string  `json:"time"`
	File    string  `json:"file"`
	Started bool    `json:"started"`
	ID      string  `json:"id,omitempty"`
	At      int64   `json:"at,omitempty"`
	Outcome string  `json:"outcome,omitempty"` // done, stopped, never, unknown, or empty while it runs
	Secs    int64   `json:"secs,omitempty"`
	Grams   float64 `json:"grams,omitempty"`
	Cost    float64 `json:"cost,omitempty"`
	Spool   string  `json:"spool,omitempty"`
}

type Version struct {
	N         int        `json:"n"`
	Created   string     `json:"created"`
	Source    string     `json:"source"` // name the person knows it by
	Type      string     `json:"type"`   // stl, obj, step, 3mf, gcode
	Size      [3]float64 `json:"size"`
	Transform Transform  `json:"transform"`
	Combo     Combo      `json:"combo"`
	Note      string     `json:"note"`
	Tags      []string   `json:"tags"`
	UID       string     `json:"uid"` // the same version has the same one on every computer
	Changes   []Change   `json:"changes"`
	Info      *GcodeInfo `json:"info"`
	Checks    []Check    `json:"checks"`
	Sliced    string     `json:"sliced"` // the settings the print file was made with
	Prints    []PrintLog `json:"prints"`
	Feedback  *Feedback  `json:"feedback"`
	Advice    []Advice   `json:"advice"`
	Design    *Design    `json:"design,omitempty"` // set when the shape was made in the app
}

type Project struct {
	ID       string     `json:"id"`
	Name     string     `json:"name"`
	Group    string     `json:"group"` // the project folder this file sits in, if any
	Updated  int64      `json:"updated"`
	Versions []*Version `json:"versions"`
}

func now() string { return time.Now().Format("Jan 2, 3:04 PM") }

func token(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

type Store struct{ Dir string }

var idRe = regexp.MustCompile(`^[0-9a-f]{16}$`)

func (s Store) dir(id string) string { return filepath.Join(s.Dir, id) }
func (s Store) vdir(p *Project, v *Version) string {
	return filepath.Join(s.Dir, p.ID, fmt.Sprintf("v%d", v.N))
}

func (s Store) Load(id string) (*Project, error) {
	if !idRe.MatchString(id) {
		return nil, errors.New("project not found")
	}
	b, err := os.ReadFile(filepath.Join(s.dir(id), "project.json"))
	if err != nil {
		return nil, errors.New("project not found")
	}
	p := &Project{}
	if err := json.Unmarshal(b, p); err != nil {
		return nil, fmt.Errorf("this project's file is damaged: %w", err)
	}
	p.ID = id
	for _, v := range p.Versions {
		if v.UID == "" {
			v.UID = uidOf(id, v)
		}
	}
	return p, nil
}

func writeFile(path string, v any, mode os.FileMode) error {
	b, err := json.MarshalIndent(v, "", " ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(path+".tmp", b, mode); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}

func (s Store) Save(p *Project) error {
	p.Updated = time.Now().Unix()
	return writeFile(filepath.Join(s.dir(p.ID), "project.json"), p, 0o644)
}

func (s Store) All() []*Project {
	out := []*Project{}
	es, _ := os.ReadDir(s.Dir)
	for _, e := range es {
		if p, err := s.Load(e.Name()); err == nil {
			out = append(out, p)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Updated > out[j].Updated })
	return out
}

func (p *Project) V(n int) *Version {
	for _, v := range p.Versions {
		if v.N == n {
			return v
		}
	}
	return nil
}

func (p *Project) next() int {
	n := 0
	for _, v := range p.Versions {
		if v.N > n {
			n = v.N
		}
	}
	return n + 1
}

func (v *Version) key() string {
	// The page compares this with JSON.stringify, so it must not escape characters like &.
	var b bytes.Buffer
	e := json.NewEncoder(&b)
	e.SetEscapeHTML(false)
	e.Encode([]any{v.Combo, v.Transform})
	return strings.TrimSpace(b.String())
}

var unsafeName = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

func printName(p *Project, v *Version) string {
	n := strings.Trim(unsafeName.ReplaceAllString(p.Name, "_"), "_")
	if len(n) > 40 {
		n = n[:40]
	}
	return fmt.Sprintf("%s_v%d.gcode", orDefault(n, "print"), v.N)
}
