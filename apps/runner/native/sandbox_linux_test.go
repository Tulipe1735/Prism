package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"golang.org/x/sys/unix"
)

func sandboxFixture(t *testing.T) (config, string) {
	t.Helper()
	if err := requireLandlock(landlockABI); err != nil {
		t.Skip(err)
	}
	// Use a writable filesystem outside the default /tmp exception.
	base, err := os.MkdirTemp("/dev/shm", "prism-landlock-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(base) })
	t.Setenv("TMPDIR", filepath.Join(base, "temp"))
	for _, name := range []string{"root", "home", "temp", "extra", "outside"} {
		mkdir(t, filepath.Join(base, name))
	}
	cfg := config{
		scope:        scope{Root: filepath.Join(base, "root"), Level: "root-write"},
		WritableDirs: []string{filepath.Join(base, "extra")},
	}
	return cfg, base
}

func activeLandlock(t *testing.T, cfg config, base string) commandSandbox {
	t.Helper()
	sandbox := prepareSandbox(context.Background(), cfg, filepath.Join(base, "home"), probeSandbox)
	if !sandbox.active() || sandbox.report.Kind != "landlock" {
		t.Fatalf("expected active Landlock, got %+v", sandbox.report)
	}
	return sandbox
}

func TestLandlockWriteConfinement(t *testing.T) {
	cfg, base := sandboxFixture(t)
	outside := filepath.Join(base, "outside", "original")
	writeText(t, outside, "readable")
	if err := os.Symlink(outside, filepath.Join(cfg.Root, "link")); err != nil {
		t.Fatal(err)
	}
	file, err := os.CreateTemp("/tmp", "prism-landlock-test-")
	if err != nil {
		t.Fatal(err)
	}
	file.Close()
	t.Cleanup(func() { _ = os.Remove(file.Name()) })
	cache := filepath.Join(base, "home", ".cache")
	sandbox := activeLandlock(t, cfg, base)
	for _, path := range []string{cfg.Root, "/tmp", cache, os.Getenv("TMPDIR"), cfg.WritableDirs[0]} {
		if !slices.Contains(sandbox.dirs, path) {
			t.Errorf("writable directory %q missing from %v", path, sandbox.dirs)
		}
	}
	run := func(command string, sandbox commandSandbox) result {
		return runCommand(context.Background(), "bash", cfg.Root, &toolArgs{Command: command}, func(string, string) {}, sandbox)
	}
	for _, command := range []string{
		"echo ok > newfile",
		"mkdir nested && mv newfile nested/renamed",
		fmt.Sprintf("echo ok > %q", file.Name()),
		"echo ok > \"$TMPDIR/probe\"",
		fmt.Sprintf("echo ok > %q", filepath.Join(cache, "probe")),
		fmt.Sprintf("echo ok > %q", filepath.Join(cfg.WritableDirs[0], "probe")),
		"echo ok > /dev/null",
	} {
		if got := run(command, sandbox); got["exitCode"] != 0 {
			t.Errorf("%s: %v", command, got)
		}
	}
	if got := run(fmt.Sprintf("cat %q", outside), sandbox); got["exitCode"] != 0 || got["text"] != "readable" {
		t.Errorf("read outside: %v", got)
	}
	newOutside := filepath.Join(base, "outside", "new")
	for _, command := range []string{
		fmt.Sprintf("echo blocked > %q", newOutside),
		"echo blocked > link",
		fmt.Sprintf("bash -c 'echo blocked > \"$1\"' -- %q", newOutside),
		fmt.Sprintf("truncate -s 0 %q", outside),
		fmt.Sprintf("rm %q", outside),
	} {
		got := run(command, sandbox)
		if got["exitCode"] != 1 || !strings.Contains(fmt.Sprint(got["text"]), "Permission denied") {
			t.Errorf("%s: %v", command, got)
		}
	}
	if got := run(fmt.Sprintf("cat %q", outside), sandbox); got["text"] != "readable" {
		t.Errorf("outside file was modified: %v", got)
	}

	cfg.Level = "full-access"
	unrestricted := prepareSandbox(context.Background(), cfg, filepath.Join(base, "home"), probeSandbox)
	if unrestricted.report != nil {
		t.Fatalf("full-access sandbox report: %+v", unrestricted.report)
	}
	if got := run(fmt.Sprintf("echo ok > %q", newOutside), unrestricted); got["exitCode"] != 0 {
		t.Errorf("full-access write: %v", got)
	}
}

func TestLandlockRejectsChangedWritablePath(t *testing.T) {
	cfg, base := sandboxFixture(t)
	sandbox := activeLandlock(t, cfg, base)
	extra := cfg.WritableDirs[0]
	if err := os.Remove(extra); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(base, "outside")
	if err := os.Symlink(outside, extra); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(outside, "escaped")
	args := &toolArgs{Command: fmt.Sprintf("echo blocked > %q", target)}
	got := runCommand(context.Background(), "bash", cfg.Root, args, func(string, string) {}, sandbox)
	if got["exitCode"] != 125 || !strings.Contains(fmt.Sprint(got["text"]), "cannot open writable path") {
		t.Errorf("unexpected result after writable path changed: %v", got)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Errorf("command ran after sandbox setup failed: %v", err)
	}
}

func TestLandlockUnavailable(t *testing.T) {
	cfg := config{scope: scope{Root: testRoot(t), Level: "root-write"}}
	for _, tc := range []struct {
		abi  int
		err  error
		want string
	}{
		{abi: 2, want: "ABI 3 or newer is required"},
		{err: unix.ENOSYS, want: "function not implemented"},
		{err: unix.EOPNOTSUPP, want: "operation not supported"},
	} {
		sandbox := prepareSandbox(context.Background(), cfg, testRoot(t), func(context.Context) (string, error) {
			return "", requireLandlock(func() (int, error) { return tc.abi, tc.err })
		})
		if sandbox.report.Status != "unavailable" || !strings.Contains(sandbox.report.Reason, tc.want) || len(sandbox.dirs) != 0 {
			t.Errorf("unexpected sandbox report: %+v", sandbox.report)
		}
		got := runCommand(context.Background(), "bash", cfg.Root, &toolArgs{Command: "echo ok"}, func(string, string) {}, sandbox)
		if got["text"] != "ok\n" || got["exitCode"] != 0 {
			t.Errorf("command should run when unavailable: %v", got)
		}
	}
}

func TestLandlockProcessTree(t *testing.T) {
	cfg, base := sandboxFixture(t)
	testBashCommandProcessTree(t, cfg.Root, activeLandlock(t, cfg, base))
}
