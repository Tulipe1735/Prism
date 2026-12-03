package main

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestFrameValidation(t *testing.T) {
	for _, wire := range []string{
		`{"type":"call","id":"x","call":{"tool":"run_command","args":{"command":"ls","timeoutMs":1.5}}}`,
		`{"type":"call","id":"x","call":{"tool":"write_file","args":{"path":"note.txt"}}}`,
		`{"type":"approval","id":"x","granted":null}`,
		`{"type":"set_approval_mode","mode":"invalid"}`,
		`{"type":"cache_skill","id":"x","skill":{"name":"../escape","revision":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","files":{}}}`,
	} {
		if _, err := parseFrame([]byte(wire)); err == nil {
			t.Errorf("accepted %s", wire)
		}
	}
	if _, err := parseFrame([]byte(`{"type":"call","id":"x","call":{"tool":"write_file","args":{"path":"note.txt","content":""}}}`)); err != nil {
		t.Fatal(err)
	}
}

func TestRootConfinement(t *testing.T) {
	root, err := directory(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	outside := t.TempDir()
	to := filepath.Join(outside, "new.txt")
	if err := os.Symlink(to, filepath.Join(root, "alias")); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
	target, err := resolveTarget(root, "alias")
	if err != nil {
		t.Fatal(err)
	}
	if within(root, target) {
		t.Fatal("dangling symlink escaped the root")
	}
}

func TestCommandRisk(t *testing.T) {
	root := t.TempDir()
	for _, tc := range []struct {
		shell, command string
		risky          bool
	}{
		{"bash", "ls", false},
		{"bash", "git status /tmp", false},
		{"bash", "echo 'rm -rf x'", false},
		{"bash", "echo $(rm --recursive tmp)", true},
		{"bash", "xargs -0 rm -r", true},
		{"bash", "printf test > ../outside", true},
		{"bash", "npm -g install package", true},
		{"powershell", "Get-ChildItem", false},
		{"powershell", "Remove-Item -Rec dir", true},
		{"powershell", "Start-Process calc -Verb RunAs", true},
	} {
		if got := commandRisk(tc.command, tc.shell, root, root) != ""; got != tc.risky {
			t.Errorf("%s: risky=%v", tc.command, got)
		}
	}
}

func TestCommandTimeout(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("requires bash")
	}
	timeout := 150
	args := toolArgs{Command: "printf before; sleep 10 & wait", TimeoutMS: &timeout}
	start := time.Now()
	got := runCommand(context.Background(), "bash", t.TempDir(), &args, func(string, string) {})
	if got["outcome"] != "timeout" || got["text"] != "before" || time.Since(start) > 2*time.Second {
		t.Fatal(got)
	}
}

func TestReadLinesBounds(t *testing.T) {
	text, err := readLines(strings.NewReader("start\nvisible\nafter\n"), "sample", 2, 1)
	if err != nil || !strings.HasPrefix(text, "visible\n") || !strings.Contains(text, "offset 3") {
		t.Fatalf("%q, %v", text, err)
	}
}

func TestSkillPathEscape(t *testing.T) {
	request := cacheRequest{Name: "test-skill", Revision: strings.Repeat("a", 64), Files: map[string]string{"../outside": "YQ=="}}
	if _, err := cacheSkill(context.Background(), request); err == nil {
		t.Fatal("accepted parent traversal")
	}
}
