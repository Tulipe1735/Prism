package main

import (
	"os"
	"strconv"
	"strings"
	"syscall"
	"testing"
)

func TestWindowsCommandProcessTree(t *testing.T) {
	server := newTestServer(t, nil)
	serveTestRunner(t, server, config{
		scope:       scope{Root: testRoot(t), Level: "root-write"},
		description: description{Shell: "powershell"},
	}, runnerHeartbeat)
	peer := server.next(t)
	peer.receive(t, "hello", "")
	peer.receive(t, "mcp_servers", "")
	peer.send(t, wireMessage{"type": "set_approval_mode", "mode": "auto"})
	peer.send(t, commandMessage("tree", `
$shell = (Get-Process -Id $PID).Path
$child = Start-Process -FilePath $shell -ArgumentList '-NoProfile -NonInteractive -Command "Start-Sleep -Seconds 30"' -PassThru
Write-Output $child.Id
Start-Sleep -Seconds 30
`))
	chunk := peer.receive(t, "output", "tree")["chunk"].(string)
	pid, err := strconv.ParseUint(strings.TrimSpace(chunk), 10, 32)
	if err != nil || pid == 0 {
		t.Fatalf("invalid child PID in %q", chunk)
	}
	child, err := os.FindProcess(int(pid))
	if err != nil {
		t.Fatal(err)
	}
	defer child.Release()
	defer child.Kill()
	handle, err := syscall.OpenProcess(syscall.SYNCHRONIZE, false, uint32(pid))
	if err != nil {
		t.Fatal(err)
	}
	defer syscall.CloseHandle(handle)
	peer.send(t, wireMessage{"type": "cancel", "id": "tree"})
	if got := commandResult(t, peer, "tree", "cancelled"); got["text"] != chunk {
		t.Errorf("partial command output lost: %v", got)
	}
	if event, err := syscall.WaitForSingleObject(handle, 2000); err != nil || event != syscall.WAIT_OBJECT_0 {
		t.Errorf("child process %d survived cancellation: event=%d, %v", pid, event, err)
	}
}

func TestWindowsRootComparison(t *testing.T) {
	for _, tc := range []struct {
		target string
		inside bool
	}{
		{`c:\users\me\WORK\a.txt`, true},
		{`D:\Work\a.txt`, false},
		{`C:\Users\Me\Workshop`, false},
		{`C:\Users\Me`, false},
	} {
		if got := within(`C:\Users\Me\Work`, tc.target); got != tc.inside {
			t.Errorf("target %s: inside = %t", tc.target, got)
		}
	}
}
