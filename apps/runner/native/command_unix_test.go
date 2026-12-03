//go:build linux || darwin

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestBashCommandResults(t *testing.T) {
	cwd := testRoot(t)
	run := func(command, dir string, send func(string, string)) result {
		t.Helper()
		return runCommand(context.Background(), "bash", dir, &toolArgs{Command: command, TimeoutMS: ptr(5000)}, send, commandSandbox{})
	}
	discard := func(string, string) {}
	if got := run("pwd", cwd, discard); got["text"] != cwd+"\n" || got["outcome"] != "ok" {
		t.Errorf("pwd: %v", got)
	}
	missing := filepath.Join(cwd, "missing")
	if got := run("ls", missing, discard); got["outcome"] != "error" || !strings.Contains(fmt.Sprint(got["message"]), missing) {
		t.Errorf("missing cwd: %v", got)
	}
	if got := run("echo partial; exit 3", cwd, discard); !reflect.DeepEqual(got, result{"outcome": "ok", "text": "partial\n", "exitCode": 3}) {
		t.Errorf("nonzero exit: %v", got)
	}

	streams := make(map[string]string)
	got := run("echo out; echo err >&2", cwd, func(stream, chunk string) { streams[stream] += chunk })
	text := got["text"]
	if got["outcome"] != "ok" || got["exitCode"] != 0 || text != "out\nerr\n" && text != "err\nout\n" ||
		!reflect.DeepEqual(streams, map[string]string{"stdout": "out\n", "stderr": "err\n"}) {
		t.Errorf("labelled output: %v, %v", got, streams)
	}

	var expected, streamed strings.Builder
	for line := 1; line <= 30000; line++ {
		fmt.Fprintln(&expected, line)
	}
	got = run("seq 1 30000", cwd, func(_ string, chunk string) { streamed.WriteString(chunk) })
	full := expected.String()
	tail := fmt.Sprintf("[output truncated: showing the last %d of %d characters]\n%s", outputLimit, len(full), full[len(full)-outputLimit:])
	if got["outcome"] != "ok" || got["exitCode"] != 0 || got["text"] != tail || streamed.String() != full {
		t.Errorf("large output: outcome=%v, streamed %d of %d bytes or tail mismatch", got["outcome"], streamed.Len(), len(full))
	}
}

func pidFromChunk(t *testing.T, chunk string) int {
	t.Helper()
	pid, err := strconv.Atoi(strings.TrimSpace(chunk))
	if err != nil || pid <= 0 {
		t.Fatalf("invalid child PID in %q", chunk)
	}
	t.Cleanup(func() { _ = syscall.Kill(pid, syscall.SIGKILL) })
	return pid
}

func processAlive(pid int) bool {
	if errors.Is(syscall.Kill(pid, 0), syscall.ESRCH) {
		return false
	}
	// A killed child may remain in the process table until its adopter reaps it.
	if data, err := os.ReadFile(fmt.Sprintf("/proc/%d/stat", pid)); err == nil {
		stat := string(data)
		return !strings.HasPrefix(stat[strings.LastIndex(stat, ")")+1:], " Z ")
	}
	return true
}

func assertProcessStopped(t *testing.T, pid int) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if !processAlive(pid) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Errorf("child process %d survived", pid)
}

func TestBashCommandProcessTree(t *testing.T) {
	testBashCommandProcessTree(t, testRoot(t), commandSandbox{})
}

func testBashCommandProcessTree(t *testing.T, cwd string, sandbox commandSandbox) {
	t.Helper()
	for _, outcome := range []string{"cancelled", "timeout", "ok"} {
		t.Run(outcome, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			command := "sleep 30 & echo $!; wait"
			timeout := 5000
			if outcome == "timeout" {
				timeout = 300
			} else if outcome == "ok" {
				command = "sleep 30 & echo $!"
			}
			output := make(chan string, 1)
			done := make(chan result, 1)
			go func() {
				done <- runCommand(ctx, "bash", cwd, &toolArgs{Command: command, TimeoutMS: &timeout}, func(_, chunk string) {
					output <- chunk
				}, sandbox)
			}()
			var chunk string
			select {
			case chunk = <-output:
			case <-time.After(3 * time.Second):
				t.Fatal("child PID was not streamed")
			}
			pid := pidFromChunk(t, chunk)
			if outcome == "cancelled" {
				select {
				case got := <-done:
					t.Fatalf("command settled before cancellation: %v", got)
				default:
				}
				if !processAlive(pid) {
					t.Fatal("child had already exited before cancellation")
				}
				cancel()
			}
			select {
			case got := <-done:
				want := result{"outcome": outcome, "text": chunk}
				if outcome == "ok" {
					want["exitCode"] = 0
				}
				if !reflect.DeepEqual(got, want) {
					t.Fatalf("got %v, want %v", got, want)
				}
			case <-time.After(3 * time.Second):
				t.Fatal("command did not finish")
			}
			if outcome != "ok" {
				assertProcessStopped(t, pid)
			}
		})
	}
}

func TestDisconnectStopsCommandProcessTree(t *testing.T) {
	server := newTestServer(t, nil)
	serveTestRunner(t, server, config{scope: scope{Root: testRoot(t), Level: "root-write"}, description: description{Shell: "bash"}}, runnerHeartbeat)
	peer := server.next(t)
	peer.receive(t, "hello", "")
	peer.receive(t, "mcp_servers", "")
	peer.send(t, wireMessage{"type": "set_approval_mode", "mode": "auto"})
	peer.send(t, commandMessage("tree", "sleep 30 & echo $!; wait"))
	pid := pidFromChunk(t, peer.receive(t, "output", "tree")["chunk"].(string))
	if err := peer.ws.Close(); err != nil {
		t.Fatal(err)
	}
	server.next(t).receive(t, "hello", "")
	assertProcessStopped(t, pid)
}

func TestPowerShellInvocation(t *testing.T) {
	root := testRoot(t)
	t.Setenv("PATH", root)
	for _, executable := range []string{"powershell.exe", "pwsh"} {
		name := filepath.Join(root, executable)
		// The fake shell reports its executable and arguments to the Runner.
		script := `#!/bin/sh
printf '%s\n' "$0" "$@"
`
		if err := os.WriteFile(name, []byte(script), 0700); err != nil {
			t.Fatal(err)
		}
		got := runCommand(context.Background(), "powershell", root, &toolArgs{Command: "Get-ChildItem"}, func(string, string) {}, commandSandbox{})
		flags := name + "\n-NoLogo\n-NoProfile\n-NonInteractive\n-Command\n"
		text := fmt.Sprint(got["text"])
		if got["outcome"] != "ok" || !strings.HasPrefix(text, flags) ||
			!strings.Contains(text, "[Console]::OutputEncoding = [System.Text.UTF8Encoding]") ||
			!strings.HasSuffix(text, "\nGet-ChildItem\n") {
			t.Errorf("invocation using %s: %v", executable, got)
		}
	}
}
