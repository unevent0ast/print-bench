package main

import (
	"encoding/base64"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var (
	crypt32    = syscall.NewLazyDLL("crypt32.dll")
	kernel32   = syscall.NewLazyDLL("kernel32.dll")
	user32     = syscall.NewLazyDLL("user32.dll")
	pProtect   = crypt32.NewProc("CryptProtectData")
	pUnprotect = crypt32.NewProc("CryptUnprotectData")
	pLocalFree = kernel32.NewProc("LocalFree")
	pMessage   = user32.NewProc("MessageBoxW")
	pFindWin   = user32.NewProc("FindWindowExW")
	pSendWait  = user32.NewProc("SendMessageTimeoutW")
	pLoadImage = user32.NewProc("LoadImageW")
	pWinText   = user32.NewProc("GetWindowTextW")
	pWinDPI    = user32.NewProc("GetDpiForWindow")
	pModule    = kernel32.NewProc("GetModuleHandleW")
)

type blob struct {
	n uint32
	p *byte
}

func crypt(proc *syscall.LazyProc, in []byte) ([]byte, error) {
	if len(in) == 0 {
		return nil, errors.New("empty")
	}
	i, o := blob{uint32(len(in)), &in[0]}, blob{}
	r, _, err := proc.Call(uintptr(unsafe.Pointer(&i)), 0, 0, 0, 0, 1, uintptr(unsafe.Pointer(&o)))
	if r == 0 {
		return nil, err
	}
	defer pLocalFree.Call(uintptr(unsafe.Pointer(o.p)))
	return append([]byte{}, unsafe.Slice(o.p, o.n)...), nil
}

// protect ties the check code to this Windows account.
func protect(s string) (string, error) {
	b, err := crypt(pProtect, []byte(s))
	return base64.StdEncoding.EncodeToString(b), err
}

func unprotect(s string) string {
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return ""
	}
	b, err = crypt(pUnprotect, b)
	if err != nil {
		return ""
	}
	return string(b)
}

func hide(c *exec.Cmd) {
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
}

func ask(title, text string, flags uintptr) int {
	t, _ := syscall.UTF16PtrFromString(title)
	b, _ := syscall.UTF16PtrFromString(text)
	r, _, _ := pMessage.Call(0, uintptr(unsafe.Pointer(b)), uintptr(unsafe.Pointer(t)), flags)
	return int(r)
}

func alert(text string) { ask("workbench", text, 0x30) }

func dataDir() string  { return filepath.Join(os.Getenv("LOCALAPPDATA"), "PrintBench") }
func orcaRoot() string { return filepath.Join(os.Getenv("APPDATA"), "OrcaSlicer") }

func findOrca() string {
	for _, d := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)"), filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs")} {
		for _, n := range []string{"orca-slicer.exe", "OrcaSlicer.exe"} {
			p := filepath.Join(d, "OrcaSlicer", n)
			if _, err := os.Stat(p); err == nil {
				return p
			}
		}
	}
	return ""
}

func openWindow(url string) {
	prof := filepath.Join(dataDir(), "window")
	for _, d := range []string{os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")} {
		for _, n := range []string{`Microsoft\Edge\Application\msedge.exe`, `Google\Chrome\Application\chrome.exe`} {
			p := filepath.Join(d, n)
			if _, err := os.Stat(p); err == nil {
				if exec.Command(p, "--app="+url, "--user-data-dir="+prof, "--no-first-run", "--no-default-browser-check", "--window-size=1360,860").Start() == nil {
					return
				}
			}
		}
	}
	exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}

func openSignIn(exe string) error {
	c := exec.Command("cmd", "/k", exe, "auth", "login")
	c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: 0x00000010}
	c.Env = claudeEnv()
	return c.Start()
}

func openFolder(p string) error { return exec.Command("explorer", p).Start() }

const uninstallKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\PrintBench`

func installDir() string { return filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "Print Bench") }

func ps(script string, env ...string) error {
	c := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-Command", script)
	c.Env = append(os.Environ(), env...)
	hide(c)
	return c.Run()
}

// setup handles install and uninstall. It returns true when the app should not carry on running.
func setup(args []string) bool {
	self, _ := os.Executable()
	dst := filepath.Join(installDir(), "Print Bench.exe")
	if len(args) > 0 && args[0] == "--uninstall" {
		if ask("workbench", "Remove workbench from this computer?\n\nYour projects and OrcaSlicer profiles will be kept.", 0x24) != 6 {
			return true
		}
		quitRunning()
		ps(`foreach($d in 'Desktop','Programs'){ foreach($n in 'workbench.lnk','Print Bench.lnk'){ $f=Join-Path ([Environment]::GetFolderPath($d)) $n; if(Test-Path -LiteralPath $f){Remove-Item -LiteralPath $f} } }`)
		r := exec.Command("reg", "delete", uninstallKey, "/f")
		hide(r)
		r.Run()
		c := exec.Command("powershell", "-NoProfile", "-NonInteractive", "-Command", `Start-Sleep 3; Remove-Item -LiteralPath $env:PB_EXE; Remove-Item -LiteralPath (Split-Path $env:PB_EXE)`)
		c.Env = append(os.Environ(), "PB_EXE="+dst)
		c.Dir = os.TempDir()
		hide(c)
		c.Start()
		return true
	}
	if len(args) > 0 && args[0] == "--portable" || samePath(self, dst) {
		return false
	}
	text := "Install workbench for your Windows account?\n\nYes: install it and add it to the desktop and Start menu.\nNo: just run it this time."
	if _, err := os.Stat(dst); err == nil {
		text = "Update the workbench that's already installed?\n\nYes: replace it with this version. Your projects are kept.\nNo: just run this version this time."
	}
	switch ask("workbench", text, 0x23) {
	case 7:
		return false
	case 6:
	default:
		return true
	}
	quitRunning()
	b, err := os.ReadFile(self)
	if err == nil {
		err = os.MkdirAll(installDir(), 0o755)
	}
	if err == nil {
		err = os.WriteFile(dst, b, 0o755)
	}
	if err != nil {
		alert("It couldn't be installed: " + err.Error() + "\n\nClose workbench if it's open, then try again.")
		return true
	}
	if ps(`$s=New-Object -ComObject WScript.Shell; foreach($d in 'Desktop','Programs'){ $f=[Environment]::GetFolderPath($d); $o=Join-Path $f 'Print Bench.lnk'; if(Test-Path -LiteralPath $o){Remove-Item -LiteralPath $o}; $l=$s.CreateShortcut((Join-Path $f 'workbench.lnk')); $l.TargetPath=$env:PB_EXE; $l.WorkingDirectory=Split-Path $env:PB_EXE; $l.Save() }`, "PB_EXE="+dst) != nil {
		alert("Installed, but the shortcuts couldn't be made. The app is in:\n" + dst)
	}
	for _, kv := range [][2]string{{"DisplayName", "workbench"}, {"DisplayVersion", version}, {"DisplayIcon", dst}, {"UninstallString", `"` + dst + `" --uninstall`}, {"InstallLocation", installDir()}} {
		r := exec.Command("reg", "add", uninstallKey, "/v", kv[0], "/d", kv[1], "/f")
		hide(r)
		r.Run()
	}
	exec.Command(dst).Start()
	return true
}

func relaunch(exe string, env ...string) error {
	c := exec.Command(exe, "--portable")
	c.Env = append(os.Environ(), env...)
	return c.Start()
}

// stampVersion keeps the version shown in Windows' list of apps current.
func stampVersion() {
	self, _ := os.Executable()
	if !samePath(self, filepath.Join(installDir(), "Print Bench.exe")) {
		return
	}
	for _, kv := range [][2]string{{"DisplayName", "workbench"}, {"DisplayVersion", version}} {
		r := exec.Command("reg", "add", uninstallKey, "/v", kv[0], "/d", kv[1], "/f")
		hide(r)
		r.Run()
	}
	// The app was called Print Bench before 2.0. Its shortcuts take the new name; the program file keeps the old one.
	// Windows keeps its own copy of each program's icon. This asks it to look again.
	i := exec.Command("ie4uinit.exe", "-show")
	hide(i)
	i.Start()
	go ps(`foreach($d in 'Desktop','Programs'){ $f=[Environment]::GetFolderPath($d); $o=Join-Path $f 'Print Bench.lnk'; if((Test-Path -LiteralPath $o) -and -not (Test-Path -LiteralPath (Join-Path $f 'workbench.lnk'))){Rename-Item -LiteralPath $o 'workbench.lnk'} }`)
}

// notify shows a Windows notification. The text goes in through the environment, never as code.
func notify(title, text string) {
	ps(`[void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime];$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);$t=$x.GetElementsByTagName('text');[void]$t.Item(0).AppendChild($x.CreateTextNode($env:PB_TITLE));[void]$t.Item(1).AppendChild($x.CreateTextNode($env:PB_TEXT));$id='{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe';[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($x))`, "PB_TITLE="+title, "PB_TEXT="+text)
}

func samePath(a, b string) bool {
	x, e1 := os.Stat(a)
	y, e2 := os.Stat(b)
	return e1 == nil && e2 == nil && os.SameFile(x, y)
}

// ---- The window's icon ----

// keepIcon gives the app's window the program's own icon, drawn for the exact size the taskbar shows. The window
// belongs to the browser, which would otherwise stretch a tiny web page icon to fit.
func keepIcon() {
	const wmGetIcon, wmSetIcon = 0x7F, 0x80
	if pWinDPI.Find() != nil {
		return // Windows before 10
	}
	class, _ := syscall.UTF16PtrFromString("Chrome_WidgetWin_1")
	mod, _, _ := pModule.Call(0)
	icons := map[int]uintptr{}
	icon := func(px int) uintptr {
		if h, ok := icons[px]; ok {
			return h
		}
		h, _, _ := pLoadImage.Call(mod, 1, 1, uintptr(px), uintptr(px), 0)
		icons[px] = h
		return h
	}
	send := func(w, msg, which, icon uintptr) uintptr {
		var out uintptr
		pSendWait.Call(w, msg, which, icon, 2, 500, uintptr(unsafe.Pointer(&out))) // 2: give up if it's hung
		return out
	}
	for {
		for w, n := uintptr(0), 0; n < 60; n++ {
			w, _, _ = pFindWin.Call(0, w, uintptr(unsafe.Pointer(class)), 0)
			if w == 0 {
				break
			}
			var t [80]uint16
			pWinText.Call(w, uintptr(unsafe.Pointer(&t[0])), uintptr(len(t)))
			if !ourWindow(syscall.UTF16ToString(t[:])) {
				continue
			}
			dpi, _, _ := pWinDPI.Call(w)
			if dpi == 0 {
				dpi = 96
			}
			for which, at := range map[uintptr]int{0: 16, 1: 24} { // title bar, taskbar
				if h := icon(at * int(dpi) / 96); h != 0 && send(w, wmGetIcon, which, 0) != h {
					send(w, wmSetIcon, which, h)
				}
			}
		}
		time.Sleep(1500 * time.Millisecond)
	}
}

// ourWindow tells the app's window from an ordinary browser window with a page of the same name.
func ourWindow(title string) bool {
	return title == "workbench" || (strings.HasSuffix(title, " - workbench") || strings.HasPrefix(title, "workbench - ")) && !strings.Contains(title, "Edge") && !strings.Contains(title, "Chrome")
}
