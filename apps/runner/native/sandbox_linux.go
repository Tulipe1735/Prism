package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"syscall"

	"github.com/landlock-lsm/go-landlock/landlock"
	"golang.org/x/sys/unix"
)

type landlockPaths struct {
	Dirs  []string
	Files []string
}

func landlockABI() (int, error) {
	abi, _, errno := unix.Syscall(unix.SYS_LANDLOCK_CREATE_RULESET, 0, 0, unix.LANDLOCK_CREATE_RULESET_VERSION)
	if errno != 0 {
		return 0, errno
	}
	return int(abi), nil
}

func requireLandlock(probe func() (int, error)) error {
	abi, err := probe()
	if err != nil {
		return fmt.Errorf("Landlock ABI probe failed: %w", err)
	}
	if abi < 3 {
		return fmt.Errorf("Landlock ABI %d is available, but ABI 3 or newer is required", abi)
	}
	return nil
}

func probeSandbox(ctx context.Context) (string, error) {
	if err := requireLandlock(landlockABI); err != nil {
		return "", err
	}
	// Exercise path-rule installation as well as the ABI query. Some
	// hosts allow the version probe while blocking the required syscalls.
	cmd := sandboxCommand(ctx, commandSandbox{dirs: []string{"/"}}, "/bin/true", nil)
	if output, err := cmd.CombinedOutput(); err != nil {
		return "", sandboxProbeError("Landlock", err, output)
	}
	return "landlock", nil
}

func sandboxCommand(ctx context.Context, sandbox commandSandbox, path string, args []string) *exec.Cmd {
	policy, _ := json.Marshal(landlockPaths{Dirs: sandbox.dirs, Files: sandbox.files})
	// Re-exec the running image even if its on-disk name has been replaced.
	return exec.CommandContext(ctx, "/proc/self/exe", append([]string{sandboxHelper, string(policy), path}, args...)...)
}

func runSandboxHelper(args []string) error {
	var paths landlockPaths
	if len(args) < 2 || json.Unmarshal([]byte(args[0]), &paths) != nil {
		return fmt.Errorf("invalid Landlock helper arguments")
	}
	runtime.LockOSThread()
	rules := []landlock.Rule{landlock.RODirs("/")}
	for _, path := range paths.Dirs {
		fd, err := openLandlockPath(path, unix.O_DIRECTORY)
		if err != nil {
			return err
		}
		defer unix.Close(fd)
		rules = append(rules, landlock.RWDirs(fmt.Sprintf("/proc/self/fd/%d", fd)).WithRefer())
	}
	for _, path := range paths.Files {
		fd, err := openLandlockPath(path, 0)
		if err != nil {
			return err
		}
		defer unix.Close(fd)
		var info unix.Stat_t
		if err := unix.Fstat(fd, &info); err != nil || info.Mode&unix.S_IFMT != unix.S_IFCHR {
			return fmt.Errorf("Landlock: %q is no longer a character device", path)
		}
		rules = append(rules, landlock.RWFiles(fmt.Sprintf("/proc/self/fd/%d", fd)))
	}
	if err := landlock.V3.RestrictPaths(rules...); err != nil {
		return fmt.Errorf("Landlock: %w", err)
	}
	return syscall.Exec(args[1], args[1:], os.Environ())
}

func openLandlockPath(path string, flags int) (int, error) {
	// Pin the rule to an open directory or device. A command must not be
	// able to enlarge the next command's policy by substituting a symlink.
	fd, err := unix.Openat2(unix.AT_FDCWD, path, &unix.OpenHow{
		Flags:   uint64(unix.O_PATH | unix.O_CLOEXEC | flags),
		Resolve: unix.RESOLVE_NO_SYMLINKS,
	})
	if err != nil {
		return -1, fmt.Errorf("Landlock: cannot open writable path %q: %w", path, err)
	}
	return fd, nil
}
