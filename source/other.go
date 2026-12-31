//go:build !windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

// Only used to test the app away from Windows.
func protect(s string) (string, error) { return s, nil }
func unprotect(s string) string        { return s }
func hide(*exec.Cmd)                   {}
func alert(t string)                   { fmt.Fprintln(os.Stderr, t) }
func dataDir() string                  { return os.Getenv("PB_DATA") }
func orcaRoot() string                 { return filepath.Join(os.Getenv("PB_ORCA"), "OrcaSlicer") }
func findOrca() string                 { return os.Getenv("PB_ORCA_EXE") }
func openWindow(u string)              { fmt.Println(u) }
func openSignIn(string) error          { return nil }
func openFolder(string) error          { return nil }
func notify(t, x string)               { fmt.Println("NOTIFY", x) }
func stampVersion()                    {}
func relaunch(exe string, env ...string) error {
	c := exec.Command(exe)
	c.Env = append(os.Environ(), env...)
	return c.Start()
}
func setup([]string) bool { return false }

func keepIcon() {}
