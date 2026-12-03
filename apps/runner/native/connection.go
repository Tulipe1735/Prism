package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

type toolCall struct {
	Tool string    `json:"tool"`
	Args *toolArgs `json:"args"`
}
type toolArgs struct {
	Command   string
	Cwd       *string
	Path      string
	TimeoutMS *int
	Offset    *int
	Limit     *int
	Content   *string
	OldText   string
	NewText   *string
}
type cacheRequest struct {
	Name     string
	Revision string
	Files    map[string]string
}
type serverFrame struct {
	Type              string
	ID                string
	Call              *toolCall
	KnownInstructions map[string]string
	Granted           *bool
	Mode              string
	Skill             *cacheRequest
}

var skillName = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)
var skillRevision = regexp.MustCompile(`^([a-f0-9]{40}|[a-f0-9]{64})$`)

func parseFrame(data []byte) (serverFrame, error) {
	var f serverFrame
	if err := json.Unmarshal(data, &f); err != nil {
		return f, err
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(data, &raw); err != nil {
		return f, err
	}
	valid := false
	switch f.Type {
	case "set_approval_mode":
		valid = f.Mode == "ask" || f.Mode == "auto"
	case "cache_skill":
		if s := f.Skill; f.ID != "" && s != nil && len(s.Name) <= 64 && skillName.MatchString(s.Name) && skillRevision.MatchString(s.Revision) && s.Files != nil && len(s.Files) <= 10000 {
			size := 0
			valid = true
			for name, data := range s.Files {
				if len(name) == 0 || len(name) > 1024 {
					valid = false
					break
				}
				size += len(data)
			}
			valid = valid && size <= 6710000
		}
	case "approval":
		valid = f.ID != "" && f.Granted != nil
	case "cancel":
		valid = f.ID != ""
	case "call":
		if f.ID == "" || f.Call == nil || f.Call.Args == nil {
			break
		}
		if value := raw["knownInstructions"]; value != nil {
			if f.KnownInstructions == nil {
				break
			}
			var digests map[string]*string
			if json.Unmarshal(value, &digests) != nil {
				break
			}
			for _, digest := range digests {
				if digest == nil {
					return f, errors.New("invalid instruction digest")
				}
			}
		}
		var body struct{ Args map[string]json.RawMessage }
		if json.Unmarshal(raw["call"], &body) != nil {
			break
		}
		for _, key := range []string{"cwd", "timeoutMs", "offset", "limit"} {
			if string(body.Args[key]) == "null" {
				return f, errors.New("invalid null argument")
			}
		}
		a := f.Call.Args
		switch f.Call.Tool {
		case "run_command":
			valid = a.Command != "" && (a.Cwd == nil || *a.Cwd != "") && (a.TimeoutMS == nil || *a.TimeoutMS > 0 && *a.TimeoutMS <= 3600000)
		case "read_file":
			valid = a.Path != "" && (a.Offset == nil || *a.Offset > 0) && (a.Limit == nil || *a.Limit > 0)
		case "write_file":
			valid = a.Path != "" && a.Content != nil
		case "edit_file":
			valid = a.Path != "" && a.OldText != "" && a.NewText != nil
		}
	}
	if !valid {
		return f, errors.New("invalid Server frame")
	}
	return f, nil
}

type result map[string]any

func failure(err error) result { return result{"outcome": "error", "message": err.Error()} }

type sendFrame func(map[string]any)
type liveCall struct {
	cancel   context.CancelFunc
	approval chan bool
	waiting  atomic.Bool
}

func serve(ctx context.Context, cfg config) int {
	delay := time.Second
	for ctx.Err() == nil {
		code, connected, err := connect(ctx, cfg)
		if code == 4401 || code == 4409 {
			return code
		}
		if ctx.Err() != nil {
			break
		}
		if connected {
			delay = time.Second
		}
		fmt.Fprintf(os.Stderr, "Disconnected (%v); reconnecting in %s.\n", err, delay)
		select {
		case <-time.After(delay):
		case <-ctx.Done():
			return 0
		}
		delay = min(2*delay, 30*time.Second)
	}
	return 0
}

func connect(parent context.Context, cfg config) (int, bool, error) {
	endpoint, err := url.Parse(cfg.Server + "runner/connect")
	if err != nil {
		return 0, false, err
	}
	if endpoint.Scheme == "https" {
		endpoint.Scheme = "wss"
	} else {
		endpoint.Scheme = "ws"
	}
	headers := http.Header{"Authorization": {"Bearer " + cfg.Token}}
	dialer := websocket.Dialer{HandshakeTimeout: 15 * time.Second}
	ws, response, err := dialer.DialContext(parent, endpoint.String(), headers)
	if err != nil {
		if response != nil {
			defer response.Body.Close()
			if response.StatusCode == 401 {
				return 4401, false, err
			}
		}
		return 0, false, err
	}
	ctx, cancel := context.WithCancel(parent)
	var workers sync.WaitGroup
	defer func() { cancel(); ws.Close(); workers.Wait() }()
	stop := context.AfterFunc(ctx, func() { ws.Close() })
	defer stop()
	ws.SetReadLimit(16 * 1024 * 1024)
	const heartbeat = 30 * time.Second
	_ = ws.SetReadDeadline(time.Now().Add(2 * heartbeat))
	ws.SetPongHandler(func(string) error { return ws.SetReadDeadline(time.Now().Add(2 * heartbeat)) })
	go func() {
		ticker := time.NewTicker(heartbeat)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				if err := ws.WriteControl(websocket.PingMessage, nil, time.Now().Add(5*time.Second)); err != nil {
					cancel()
					return
				}
			}
		}
	}()
	var writeMutex sync.Mutex
	send := func(frame map[string]any) {
		writeMutex.Lock()
		defer writeMutex.Unlock()
		if ctx.Err() != nil {
			return
		}
		_ = ws.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if err := ws.WriteJSON(frame); err != nil {
			cancel()
		}
	}
	send(map[string]any{"type": "hello", "version": version, "scope": cfg.scope})
	fmt.Printf("Connected to %s.\n", endpoint.Host)
	mode := "ask"
	active := make(map[string]*liveCall)
	var activeMutex sync.Mutex
	for {
		typ, data, err := ws.ReadMessage()
		if err != nil {
			var closed *websocket.CloseError
			if errors.As(err, &closed) {
				return closed.Code, true, err
			}
			return 0, true, err
		}
		f, err := parseFrame(data)
		if err != nil || typ != websocket.TextMessage {
			_ = ws.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(4400, "Invalid frame"), time.Now().Add(time.Second))
			return 4400, true, errors.New("invalid Server frame")
		}
		switch f.Type {
		case "set_approval_mode":
			mode = f.Mode
		case "call", "cache_skill":
			activeMutex.Lock()
			if _, exists := active[f.ID]; exists {
				activeMutex.Unlock()
				continue
			}
			callCtx, stopCall := context.WithCancel(ctx)
			job := &liveCall{cancel: stopCall, approval: make(chan bool, 1)}
			active[f.ID] = job
			activeMutex.Unlock()
			workers.Add(1)
			go func(f serverFrame, mode string) {
				defer workers.Done()
				defer stopCall()
				var value result
				if f.Type == "cache_skill" {
					directory, err := cacheSkill(callCtx, *f.Skill)
					if err != nil {
						value = failure(err)
					} else {
						value = result{"outcome": "ok", "text": directory}
					}
				} else {
					value = dispatch(callCtx, cfg, mode, f, job.approval, func(message map[string]any) {
						if message["type"] == "approval_required" {
							job.waiting.Store(true)
						}
						send(message)
					})
				}
				activeMutex.Lock()
				delete(active, f.ID)
				activeMutex.Unlock()
				send(map[string]any{"type": "result", "id": f.ID, "result": value})
			}(f, mode)
		case "approval", "cancel":
			activeMutex.Lock()
			job, found := active[f.ID]
			activeMutex.Unlock()
			if !found {
				continue
			}
			if f.Type == "cancel" {
				job.cancel()
			} else if job.waiting.CompareAndSwap(true, false) {
				select {
				case job.approval <- *f.Granted:
				default:
				}
			}
		}
	}
}
