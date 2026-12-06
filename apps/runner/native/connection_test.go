package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

type wireMessage = map[string]any

type serverPeer struct {
	ws            *websocket.Conn
	authorization string
}

type testServer struct {
	url   string
	peers chan serverPeer
}

func newTestServer(t *testing.T, device http.HandlerFunc) *testServer {
	t.Helper()
	fake := &testServer{peers: make(chan serverPeer, 4)}
	mux := http.NewServeMux()
	if device != nil {
		mux.HandleFunc("/runner/device", device)
		mux.HandleFunc("/runner/device/token", device)
	}
	mux.HandleFunc("/runner/connect", func(w http.ResponseWriter, r *http.Request) {
		upgrader := websocket.Upgrader{}
		ws, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		fake.peers <- serverPeer{ws: ws, authorization: r.Header.Get("Authorization")}
	})
	server := httptest.NewServer(mux)
	fake.url = server.URL + "/"
	t.Cleanup(func() {
		server.Close()
		for {
			select {
			case peer := <-fake.peers:
				peer.ws.Close()
			default:
				return
			}
		}
	})
	return fake
}

func (s *testServer) next(t *testing.T) serverPeer {
	t.Helper()
	select {
	case peer := <-s.peers:
		t.Cleanup(func() { peer.ws.Close() })
		return peer
	case <-time.After(5 * time.Second):
		t.Fatal("Runner did not connect")
		return serverPeer{}
	}
}

func (p serverPeer) receive(t *testing.T, typ, id string) wireMessage {
	t.Helper()
	got := p.receiveFrame(t)
	if got["type"] != typ || id != "" && got["id"] != id {
		t.Fatalf("received %v, want %s %s", got, typ, id)
	}
	return got
}

func (p serverPeer) receiveFrame(t *testing.T) wireMessage {
	t.Helper()
	p.ws.SetReadDeadline(time.Now().Add(5 * time.Second))
	var got wireMessage
	if err := p.ws.ReadJSON(&got); err != nil {
		t.Fatal(err)
	}
	return got
}

func (p serverPeer) receiveReports(t *testing.T) {
	t.Helper()
	reports := map[string]bool{"mcp_servers": true, "cli_anything": true}
	for range 2 {
		frame := p.receiveFrame(t)
		kind, ok := frame["type"].(string)
		if !ok || !reports[kind] {
			t.Fatalf("unexpected report: %v", frame)
		}
		delete(reports, kind)
	}
}

func (p serverPeer) send(t *testing.T, data wireMessage) {
	t.Helper()
	p.ws.SetWriteDeadline(time.Now().Add(5 * time.Second))
	if err := p.ws.WriteJSON(data); err != nil {
		t.Fatal(err)
	}
}

func (p serverPeer) closeWith(t *testing.T, code int) {
	t.Helper()
	if err := p.ws.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(code, ""), time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
}

func callMessage(id, tool string, args wireMessage) wireMessage {
	return wireMessage{"type": "call", "id": id, "call": wireMessage{"tool": tool, "args": args}}
}

func commandMessage(id, command string) wireMessage {
	return callMessage(id, "run_command", wireMessage{"command": command})
}

func commandResult(t *testing.T, p serverPeer, id, outcome string) wireMessage {
	t.Helper()
	data := p.receive(t, "result", id)["result"].(map[string]any)
	if data["outcome"] != outcome {
		t.Fatalf("%s: got %v, want %s", id, data, outcome)
	}
	return data
}

func serveTestRunner(t *testing.T, server *testServer, cfg config, heartbeat time.Duration) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	cfg.Server, cfg.Token = server.url, "runner-token"
	go func() {
		defer close(done)
		serve(ctx, cfg, heartbeat)
	}()
	t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Error("Runner did not stop")
		}
	})
}

func TestRunnerConnection(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses bash command fixtures")
	}
	root := testRoot(t)
	server := newTestServer(t, nil)
	serveTestRunner(t, server, config{scope: scope{Root: root, Level: "root-write"}, description: description{Shell: "bash"}}, runnerHeartbeat)
	peer := server.next(t)
	hello := peer.receive(t, "hello", "")
	peer.receiveReports(t)
	s := hello["scope"].(map[string]any)
	if peer.authorization != "Bearer runner-token" || hello["version"] != version || s["root"] != root || s["level"] != "root-write" {
		t.Fatalf("unexpected Runner hello: %v", hello)
	}
	peer.send(t, commandMessage("approved", "echo hi"))
	if frame := peer.receive(t, "approval_required", "approved"); frame["reason"] == "" {
		t.Fatalf("missing approval reason: %v", frame)
	}
	peer.send(t, wireMessage{"type": "approval", "id": "approved", "granted": true})
	output := peer.receive(t, "output", "approved")
	if output["stream"] != "stdout" || output["chunk"] != "hi\n" {
		t.Fatalf("unexpected command output: %v", output)
	}
	if res := commandResult(t, peer, "approved", "ok"); res["text"] != "hi\n" || res["exitCode"] != float64(0) {
		t.Fatalf("unexpected command result: %v", res)
	}

	peer.send(t, commandMessage("refused", "touch ran"))
	peer.receive(t, "approval_required", "refused")
	peer.send(t, wireMessage{"type": "approval", "id": "refused", "granted": false})
	commandResult(t, peer, "refused", "refused")
	assertMissing(t, filepath.Join(root, "ran"))

	peer.send(t, commandMessage("pending", "touch ran"))
	peer.receive(t, "approval_required", "pending")
	peer.send(t, wireMessage{"type": "cancel", "id": "pending"})
	if res := commandResult(t, peer, "pending", "cancelled"); res["text"] != "" {
		t.Fatalf("cancelled approval returned %v", res)
	}
	assertMissing(t, filepath.Join(root, "ran"))

	peer.send(t, callMessage("write", "write_file", wireMessage{"path": "notes/a.txt", "content": "hello\n"}))
	commandResult(t, peer, "write", "ok")
	peer.send(t, callMessage("read", "read_file", wireMessage{"path": "notes/a.txt"}))
	if res := commandResult(t, peer, "read", "ok"); res["text"] != "hello" {
		t.Fatalf("unexpected file content: %v", res)
	}
	peer.send(t, callMessage("missing", "read_file", wireMessage{"path": "missing.txt"}))
	commandResult(t, peer, "missing", "error")

	peer.send(t, wireMessage{"type": "set_approval_mode", "mode": "auto"})
	peer.send(t, commandMessage("running", "echo started; sleep 30"))
	if output := peer.receive(t, "output", "running"); output["chunk"] != "started\n" {
		t.Fatalf("unexpected command output: %v", output)
	}
	peer.send(t, wireMessage{"type": "cancel", "id": "running"})
	if res := commandResult(t, peer, "running", "cancelled"); res["text"] != "started\n" {
		t.Fatalf("unexpected cancelled output: %v", res)
	}
	peer.send(t, callMessage("timeout", "run_command", wireMessage{"command": "sleep 30", "timeoutMs": 200}))
	if res := commandResult(t, peer, "timeout", "timeout"); res["text"] != "" {
		t.Fatalf("unexpected timeout output: %v", res)
	}
}

func TestPermissionDecisions(t *testing.T) {
	parent := testRoot(t)
	root := filepath.Join(parent, "root")
	outside := filepath.Join(parent, "outside")
	mkdir(t, root)
	mkdir(t, outside)

	environment, shell, err := detectPlatform()
	if err != nil {
		t.Fatal(err)
	}
	plain, risky := "exit 0", ": .."
	if shell == "powershell" {
		risky = "Test-Path .. | Out-Null"
	}
	const deny, allow, ask = "denied", "ok", "approval"
	type row [4]string // inside ask, inside auto, outside ask, outside auto
	for _, tc := range []struct {
		level                           string
		plain, risky, read, write, edit row
	}{
		{"read-only", row{deny, deny, deny, deny}, row{deny, deny, deny, deny}, row{allow, allow, deny, deny}, row{deny, deny, deny, deny}, row{deny, deny, deny, deny}},
		{"root-write", row{ask, allow, deny, deny}, row{ask, ask, deny, deny}, row{allow, allow, deny, deny}, row{allow, allow, deny, deny}, row{allow, allow, deny, deny}},
		{"full-access", row{allow, allow, allow, allow}, row{allow, allow, allow, allow}, row{allow, allow, allow, allow}, row{allow, allow, allow, allow}, row{allow, allow, allow, allow}},
	} {
		t.Run(tc.level, func(t *testing.T) {
			server := newTestServer(t, nil)
			cfg := config{scope: scope{Root: root, Level: tc.level}, description: description{Environment: environment, Shell: shell}}
			serveTestRunner(t, server, cfg, runnerHeartbeat)
			peer := server.next(t)
			peer.receive(t, "hello", "")
			peer.receiveReports(t)
			for m, mode := range []string{"ask", "auto"} {
				peer.send(t, wireMessage{"type": "set_approval_mode", "mode": mode})
				for d, dir := range []string{root, outside} {
					name := filepath.Join(dir, "note.txt")
					writeText(t, name, "original")
					index := 2*d + m
					for _, job := range []struct {
						id, tool string
						args     wireMessage
						expected string
					}{
						{"plain", "run_command", wireMessage{"cwd": dir, "command": plain}, tc.plain[index]},
						{"risky", "run_command", wireMessage{"cwd": dir, "command": risky}, tc.risky[index]},
						{"read", "read_file", wireMessage{"path": name}, tc.read[index]},
						{"edit", "edit_file", wireMessage{"path": name, "oldText": "original", "newText": "edited"}, tc.edit[index]},
						{"write", "write_file", wireMessage{"path": name, "content": "written"}, tc.write[index]},
					} {
						t.Run(mode+"/"+filepath.Base(dir)+"/"+job.id, func(t *testing.T) {
							peer.send(t, callMessage(job.id, job.tool, job.args))
							if job.expected == ask {
								peer.receive(t, "approval_required", job.id)
								peer.send(t, wireMessage{"type": "approval", "id": job.id, "granted": false})
								commandResult(t, peer, job.id, "refused")
								return
							}
							res := commandResult(t, peer, job.id, job.expected)
							if job.id == "write" && d == 1 && tc.level == "root-write" &&
								!strings.Contains(res["reason"].(string), name) {
								t.Errorf("denial should name the path: %v", res)
							}
						})
					}
				}
			}
			if tc.level == "root-write" {
				mkdir(t, filepath.Join(root, "nested"))
				peer.send(t, callMessage("relative", "run_command", wireMessage{"cwd": "nested", "command": "echo ../../outside"}))
				peer.receive(t, "approval_required", "relative")
				peer.send(t, wireMessage{"type": "approval", "id": "relative", "granted": false})
				commandResult(t, peer, "relative", "refused")
			}
		})
	}
}

func TestInvalidFramesReconnect(t *testing.T) {
	server := newTestServer(t, nil)
	root := testRoot(t)
	serveTestRunner(t, server, config{scope: scope{Root: root, Level: "root-write"}}, runnerHeartbeat)
	peer := server.next(t)
	peer.receive(t, "hello", "")
	peer.receiveReports(t)
	for _, bad := range []struct {
		kind    int
		payload string
	}{
		{websocket.TextMessage, `{"type":"call","id":"bad","call":{"tool":"format_disk"}}`},
		{websocket.TextMessage, `{"type":"call","id":"bad","call":{"tool":"write_file","args":{"path":"ran","content":null}}}`},
		{websocket.BinaryMessage, `{"type":"call","id":"bad","call":{"tool":"write_file","args":{"path":"ran","content":"bad"}}}`},
	} {
		if err := peer.ws.WriteMessage(bad.kind, []byte(bad.payload)); err != nil {
			t.Fatal(err)
		}
		peer.ws.SetReadDeadline(time.Now().Add(5 * time.Second))
		if _, _, err := peer.ws.ReadMessage(); !websocket.IsCloseError(err, 4400) {
			t.Fatalf("expected protocol error, got %v", err)
		}
		peer = server.next(t)
		peer.receive(t, "hello", "")
		peer.receiveReports(t)
		assertMissing(t, filepath.Join(root, "ran"))
	}
}

func TestSilentServerReconnect(t *testing.T) {
	server := newTestServer(t, nil)
	serveTestRunner(t, server, config{scope: scope{Root: testRoot(t), Level: "root-write"}}, 100*time.Millisecond)
	peer := server.next(t)
	peer.receive(t, "hello", "")
	peer.receiveReports(t)
	peer.ws.SetPingHandler(func(string) error { return nil })
	peer.ws.SetReadDeadline(time.Now().Add(3 * time.Second))
	if _, _, err := peer.ws.ReadMessage(); err == nil {
		t.Fatal("silent Server connection remained open")
	}
	server.next(t).receive(t, "hello", "")
}

func requestBody(r *http.Request) (wireMessage, error) {
	defer r.Body.Close()
	var value wireMessage
	err := json.NewDecoder(io.LimitReader(r.Body, 65536)).Decode(&value)
	return value, err
}
