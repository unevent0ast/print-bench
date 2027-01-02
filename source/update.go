package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// Where new versions are published. Fixed when the app is built.
var updateURL = "https://raw.githubusercontent.com/unevent0ast/print-bench/main/"

type Release struct {
	Version string   `json:"version"`
	File    string   `json:"file"`
	SHA256  string   `json:"sha256"`
	Size    int64    `json:"size"`
	Notes   []string `json:"notes"`
}

var verRe = regexp.MustCompile(`^\d{1,4}\.\d{1,4}\.\d{1,4}$`)

func newer(a, b string) bool {
	x, y := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < 3; i++ {
		p, _ := strconv.Atoi(x[i])
		q, _ := strconv.Atoi(y[i])
		if p != q {
			return p > q
		}
	}
	return false
}

func fetch(ctx context.Context, name string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", updateURL+url.PathEscape(name), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Cache-Control", "no-cache")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, errors.New("couldn't reach the update page. Check your internet connection")
	}
	if res.StatusCode != 200 {
		res.Body.Close()
		if res.StatusCode == 404 {
			return nil, errors.New("no updates have been published yet")
		}
		return nil, fmt.Errorf("the update page answered with an error (HTTP %d)", res.StatusCode)
	}
	return res, nil
}

func latest() (*Release, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	res, err := fetch(ctx, "latest.json")
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	r := &Release{}
	if json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(r) != nil || !verRe.MatchString(r.Version) || len(r.SHA256) != 64 ||
		r.File == "" || strings.ContainsAny(r.File, `/\`) || r.Size < 1<<20 || r.Size > 200<<20 {
		return nil, errors.New("the update page couldn't be read")
	}
	return r, nil
}

// install downloads a release, checks it, and puts it where this program is. The running
// copy is moved aside first and comes back if anything goes wrong.
func install(r *Release) (string, error) {
	self, err := os.Executable()
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	res, err := fetch(ctx, r.File)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	b, err := io.ReadAll(io.LimitReader(res.Body, r.Size+1))
	if err != nil {
		return "", errors.New("the download was cut off. Nothing was changed")
	}
	sum := sha256.Sum256(b)
	if int64(len(b)) != r.Size || !strings.EqualFold(hex.EncodeToString(sum[:]), r.SHA256) || (runtime.GOOS == "windows" && string(b[:2]) != "MZ") {
		return "", errors.New("the download didn't match what was published, so it wasn't installed")
	}
	next, old := self+".new", self+".old"
	os.Remove(old)
	if err := os.WriteFile(next, b, 0o755); err != nil {
		return "", errors.New("the app can't write to its own folder. Nothing was changed")
	}
	if err := os.Rename(self, old); err != nil {
		os.Remove(next)
		return "", fmt.Errorf("couldn't replace the app: %w", err)
	}
	if err := os.Rename(next, self); err != nil {
		os.Rename(old, self)
		return "", fmt.Errorf("couldn't replace the app: %w", err)
	}
	return self, nil
}

func (a *App) updateRoutes(mux *http.ServeMux, tok, host string) {
	var last *Release
	var when time.Time
	mux.HandleFunc("GET /api/update", a.api(func(r *http.Request) (any, error) {
		force := r.URL.Query().Has("force")
		a.updMu.Lock()
		defer a.updMu.Unlock()
		// Opening the window always looks again. In between, every few hours is enough.
		age := 6 * time.Hour
		if r.URL.Query().Has("open") {
			age = time.Minute
		}
		if force || time.Since(when) > age {
			when = time.Now()
			rel, err := latest()
			if err != nil {
				last, when = nil, time.Time{} // offline, so try again next time
				if force {
					return nil, httpErr{502, err.Error()}
				}
				return Dict{"available": false}, nil // stay quiet when it checks by itself
			}
			last = rel
		}
		if last == nil || !newer(last.Version, version) {
			return Dict{"available": false, "version": version}, nil
		}
		return Dict{"available": true, "version": last.Version, "notes": last.Notes, "fresh": a.firstOffer(last.Version)}, nil
	}))
	mux.HandleFunc("POST /api/update/seen", a.api(func(r *http.Request) (any, error) {
		var q struct{ Version string }
		if err := body(r, &q); err != nil {
			return nil, err
		}
		if !verRe.MatchString(q.Version) {
			return nil, bad("that isn't a version")
		}
		a.mu.Lock()
		defer a.mu.Unlock()
		a.cfg.Offered = q.Version
		return Dict{}, writeFile(a.cfgPath(), a.cfg, 0o600)
	}))
	mux.HandleFunc("POST /api/update", a.api(func(r *http.Request) (any, error) {
		a.updMu.Lock()
		defer a.updMu.Unlock()
		if !a.sending.TryLock() {
			return nil, bad("a file is being sent to the printer. Update when it's done")
		}
		defer a.sending.Unlock()
		rel, err := latest() // look again, so the newest one is what gets installed
		if err != nil {
			return nil, httpErr{502, err.Error()}
		}
		if !newer(rel.Version, version) {
			return nil, bad("you already have the newest version")
		}
		self, err := install(rel)
		if err != nil {
			return nil, httpErr{502, err.Error()}
		}
		// The new copy takes over the same address, so the open window just reloads.
		if err := relaunch(self, "PB_HOST="+host, "PB_TOKEN="+tok); err != nil {
			os.Rename(self, self+".new")
			os.Rename(self+".old", self)
			os.Remove(self + ".new")
			return nil, fmt.Errorf("the new version didn't start, so the old one was put back: %w", err)
		}
		time.AfterFunc(700*time.Millisecond, func() { a.once.Do(func() { close(a.quit) }) })
		return Dict{"version": rel.Version}, nil
	}))
}

// firstOffer says whether the person hasn't been shown this version yet.
func (a *App) firstOffer(v string) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.cfg.Offered != v
}

func cleanUpdate() {
	if self, err := os.Executable(); err == nil && filepath.Base(self) != "" {
		os.Remove(self + ".old")
		os.Remove(self + ".new")
	}
}
