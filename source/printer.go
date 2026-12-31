package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/textproto"
	"os"
	"strconv"
	"strings"
	"time"
)

const printerPort = "8898"

type Printer struct{ IP, Serial, Code string }

type PrinterStatus struct {
	OK       bool     `json:"ok"`
	Error    string   `json:"error,omitempty"`
	Name     string   `json:"name,omitempty"`
	State    string   `json:"state,omitempty"`
	Firmware string   `json:"firmware,omitempty"`
	Nozzle   float64  `json:"nozzle"`
	NozzleT  float64  `json:"nozzleTarget"`
	Bed      float64  `json:"bed"`
	BedT     float64  `json:"bedTarget"`
	File     string   `json:"file,omitempty"`
	Progress float64  `json:"progress"`
	Left     float64  `json:"left"`
	Layer    float64  `json:"layer"`
	Layers   float64  `json:"layers"`
	Elapsed  float64  `json:"elapsed"`
	Speed    float64  `json:"speed"`
	Light    bool     `json:"light"`
	Warming  *Warming `json:"warming,omitempty"`
	Frozen   bool     `json:"frozen,omitempty"`
}

var noProxy = &http.Transport{Proxy: nil, DialContext: (&net.Dialer{Timeout: 5 * time.Second}).DialContext, ExpectContinueTimeout: 2 * time.Second, DisableKeepAlives: true}

func (p Printer) ready() error {
	if p.IP == "" || p.Serial == "" || p.Code == "" {
		return errors.New("add your printer in Setup first")
	}
	return nil
}

func (p Printer) url(path string) string {
	return "http://" + net.JoinHostPort(p.IP, printerPort) + path
}

func decodeReply(r io.Reader, out any) error {
	b, err := io.ReadAll(io.LimitReader(r, 4<<20))
	if err != nil {
		return err
	}
	var head struct {
		Code    *int   `json:"code"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(b, &head); err != nil || head.Code == nil {
		return errors.New("the printer sent a reply this app doesn't understand")
	}
	switch {
	case *head.Code == 0 || *head.Code == 200:
	case *head.Code == -2:
		return errors.New("the printer refused direct connections. LAN mode may need to be on")
	default:
		return fmt.Errorf("the printer refused: %s (code %d)", head.Message, *head.Code)
	}
	if out != nil {
		return json.Unmarshal(b, out)
	}
	return nil
}

func (p Printer) post(path string, extra Dict, out any) error {
	if err := p.ready(); err != nil {
		return err
	}
	body := Dict{"serialNumber": p.Serial, "checkCode": p.Code}
	for k, v := range extra {
		body[k] = v
	}
	b, _ := json.Marshal(body)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", p.url(path), bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := (&http.Client{Transport: noProxy}).Do(req)
	if err != nil {
		return errors.New("the printer isn't answering. Check that it's on and on the same Wi-Fi")
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("the printer answered with an error (HTTP %d)", res.StatusCode)
	}
	return decodeReply(res.Body, out)
}

func (p Printer) Status() PrinterStatus {
	var r struct {
		Detail struct {
			Name     string  `json:"name"`
			Status   string  `json:"status"`
			Firmware string  `json:"firmwareVersion"`
			RT       float64 `json:"rightTemp"`
			RTT      float64 `json:"rightTargetTemp"`
			PT       float64 `json:"platTemp"`
			PTT      float64 `json:"platTargetTemp"`
			File     string  `json:"printFileName"`
			Progress float64 `json:"printProgress"`
			Left     float64 `json:"estimatedTime"`
		} `json:"detail"`
	}
	var raw json.RawMessage
	if err := p.post("/detail", nil, &raw); err != nil {
		return PrinterStatus{Error: err.Error()}
	}
	if json.Unmarshal(raw, &r) != nil {
		return PrinterStatus{Error: "the printer sent a status this app doesn't understand"}
	}
	// The rest is nice to have. Read it loosely, so a field of an unexpected type can't hide the basics.
	var more struct {
		Detail map[string]any `json:"detail"`
	}
	json.Unmarshal(raw, &more)
	num := func(k string) float64 {
		v, _ := strconv.ParseFloat(str(more.Detail[k]), 64)
		return v
	}
	d := r.Detail
	if d.Status == "" {
		return PrinterStatus{Error: "the printer didn't report its state"}
	}
	return PrinterStatus{OK: true, Name: d.Name, State: strings.ToLower(d.Status), Firmware: d.Firmware, Nozzle: d.RT, NozzleT: d.RTT, Bed: d.PT, BedT: d.PTT, File: d.File, Progress: d.Progress, Left: d.Left,
		Layer: num("printLayer"), Layers: num("targetPrintLayer"), Elapsed: num("printDuration"), Speed: num("printSpeedAdjust"), Light: str(more.Detail["lightStatus"]) == "open"}
}

func (p Printer) Job(action string) error {
	return p.post("/control", Dict{"payload": Dict{"cmd": "jobCtl_cmd", "args": Dict{"jobID": "", "action": action}}}, nil)
}

func (p Printer) ClearPlatform() error {
	return p.post("/control", Dict{"payload": Dict{"cmd": "stateCtrl_cmd", "args": Dict{"action": "setClearPlatform"}}}, nil)
}

var errUnknownResult = errors.New("the connection dropped before the printer confirmed. Look at the printer's screen before you send it again")

// Upload sends a G-code file. It is never retried: a lost reply may still have started the print.
func (p Printer) Upload(path, name string, start, level bool) error {
	if err := p.ready(); err != nil {
		return err
	}
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return err
	}
	var head bytes.Buffer
	mw := multipart.NewWriter(&head)
	h := textproto.MIMEHeader{}
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="gcodeFile"; filename="%s"`, name))
	h.Set("Content-Type", "application/octet-stream")
	if _, err := mw.CreatePart(h); err != nil {
		return err
	}
	tail := "\r\n--" + mw.Boundary() + "--\r\n"
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", p.url("/uploadGcode"), io.MultiReader(bytes.NewReader(head.Bytes()), f, strings.NewReader(tail)))
	if err != nil {
		return err
	}
	req.ContentLength = int64(head.Len()) + st.Size() + int64(len(tail))
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Expect", "100-continue")
	// Set directly so the names keep the exact spelling the printer uses.
	for k, v := range map[string]string{
		"serialNumber": p.Serial, "checkCode": p.Code, "fileSize": strconv.FormatInt(st.Size(), 10),
		"printNow": strconv.FormatBool(start), "levelingBeforePrint": strconv.FormatBool(level),
		"flowCalibration": "false", "useMatlStation": "false", "gcodeToolCnt": "0", "materialMappings": "W10=",
	} {
		req.Header[k] = []string{v}
	}
	res, err := (&http.Client{Transport: noProxy}).Do(req)
	if err != nil {
		var op *net.OpError
		if errors.As(err, &op) && op.Op == "dial" {
			return errors.New("the printer isn't answering, so nothing was sent")
		}
		return errUnknownResult
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("the printer refused the file (HTTP %d)", res.StatusCode)
	}
	return decodeReply(res.Body, nil)
}
