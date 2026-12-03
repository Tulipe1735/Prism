package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"
)

const sandboxHelper = "__prism_landlock"

type sandboxReport struct {
	Status        string   `json:"status"`
	Kind          string   `json:"kind,omitempty"`
	Reason        string   `json:"reason,omitempty"`
	WritableFiles []string `json:"writableFiles,omitempty"`
}

type reportedScope struct {
	scope
	WritableDirs []string       `json:"writableDirs,omitempty"`
	Sandbox      *sandboxReport `json:"sandbox"`
}

type commandSandbox struct {
	report *sandboxReport
	dirs   []string
	files  []string
}

func (s commandSandbox) active() bool {
	return s.report != nil && s.report.Status == "active"
}

func prepareSandbox(parent context.Context, cfg config, home string, probe func(context.Context) (string, error)) commandSandbox {
	if cfg.Level != "root-write" {
		return commandSandbox{}
	}
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	kind, err := probe(ctx)
	if err != nil {
		return commandSandbox{report: &sandboxReport{Status: "unavailable", Reason: err.Error()}}
	}

	dirs := []string{cfg.Root}
	for _, path := range cfg.WritableDirs {
		if !slices.Contains(dirs, path) {
			dirs = append(dirs, path)
		}
	}
	cache := filepath.Join(home, ".cache")
	_ = os.Mkdir(cache, 0700)
	defaults := []string{"/tmp", os.Getenv("TMPDIR"), cache}
	if runtime.GOOS == "darwin" {
		defaults = append(defaults, "/private/var/folders")
	}
	for _, path := range defaults {
		if !filepath.IsAbs(path) {
			continue
		}
		if real, err := directory(path); err == nil && !slices.Contains(dirs, real) {
			dirs = append(dirs, real)
		}
	}
	files := make([]string, 0, 3)
	for _, path := range []string{"/dev/null", "/dev/zero", "/dev/tty"} {
		real, err := filepath.EvalSymlinks(path)
		if err != nil {
			continue
		}
		if info, err := os.Stat(real); err == nil && info.Mode()&os.ModeCharDevice != 0 {
			files = append(files, real)
		}
	}
	return commandSandbox{
		report: &sandboxReport{Status: "active", Kind: kind, WritableFiles: files},
		dirs:   dirs, files: files,
	}
}

func sandboxProbeError(kind string, err error, output []byte) error {
	if detail := strings.TrimSpace(string(output)); detail != "" {
		return fmt.Errorf("%s setup failed: %s", kind, detail)
	}
	return fmt.Errorf("%s setup failed: %w", kind, err)
}
