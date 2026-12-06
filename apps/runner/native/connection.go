package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

type toolCall struct {
	Tool string
	Args *toolArgs
}

type toolArgs struct {
	Command   string
	Cwd       *string
	Path      string
	TimeoutMS *int
	Offset    *int64
	Limit     *int64
	Content   *string
	OldText   string
	NewText   *string
	Server    string
	Name      string
	Arguments json.RawMessage
}

type cacheRequest struct {
	Name     string            `json:"name"`
	Revision string            `json:"revision"`
	Files    map[string]string `json:"files"`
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

func parseFrame(data []byte) (serverFrame, error) {
	var frame serverFrame
	err := decodeServerMessage(data, "serverFrame", &frame)
	return frame, err
}

type result map[string]any

func failure(err error) result { return result{"outcome": "error", "message": err.Error()} }

type sendFrame func(map[string]any)
type liveCall struct {
	cancel   context.CancelFunc
	approval chan bool
	waiting  atomic.Bool
}

const runnerHeartbeat = 30 * time.Second

func serve(ctx context.Context, cfg config, heartbeat time.Duration) int {
	ctx, stop := context.WithCancel(ctx)
	local := &localMcp{servers: make(map[string]mcpServer), updates: make(chan struct{}, 1)}
	defer func() { stop(); local.workers.Wait() }()
	delay := time.Second
	for ctx.Err() == nil {
		code, connected, err := connect(ctx, cfg, heartbeat, local)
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

func connect(parent context.Context, cfg config, heartbeat time.Duration, local *localMcp) (int, bool, error) {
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
	send(map[string]any{
		"type": "hello", "version": version,
		"scope": reportedScope{scope: cfg.scope, Sandbox: cfg.sandbox.report, WritableDirs: cfg.sandbox.dirs},
	})
	local.start(parent, cfg)
	workers.Add(1)
	go func() {
		defer workers.Done()
		var revision uint64
		for ctx.Err() == nil {
			if report, next := local.report(revision); report != nil {
				send(report)
				revision = next
			}
			select {
			case <-ctx.Done():
				return
			case <-local.updates:
			}
		}
	}()
	workers.Add(1)
	go func() {
		defer workers.Done()
		ticker := time.NewTicker(cliScanInterval)
		defer ticker.Stop()
		watchCLIAnything(ctx, ticker.C, func() []discoveredCLI {
			return scanCLIAnything(os.Getenv("PATH"), cfg.Shell == "powershell")
		}, send)
	}()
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
					emit := func(message map[string]any) {
						if message["type"] == "approval_required" {
							job.waiting.Store(true)
						}
						send(message)
					}
					if f.Call.Tool == "mcp_call" {
						value = local.call(callCtx, cfg.Level, mode, f, job.approval, emit)
					} else {
						value = dispatch(callCtx, cfg, mode, f, job.approval, emit)
					}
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
