package main

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	cliScanInterval = 60 * time.Second
	maxCLIEntries   = 32
	maxCLIName      = 128
	maxCLIPath      = 4096
	maxCLISkill     = 64 * 1024
	maxCLIReport    = 256 * 1024
	maxPipMetadata  = 2 * 1024 * 1024
)

var (
	cliCommand       = regexp.MustCompile(`^cli-anything-[a-z0-9][a-z0-9._-]*$`)
	cliModule        = regexp.MustCompile(`^cli_anything\.([a-zA-Z_][a-zA-Z0-9_]*)(?:\.|:)`)
	pipNameSeparator = regexp.MustCompile(`[-_.]+`)
	pathControl      = regexp.MustCompile(`[\x00-\x1f\x7f]`)
	errFileTooLarge  = errors.New("file exceeds size limit")
)

type discoveredCLI struct {
	Name  string   `json:"name"`
	Path  string   `json:"path"`
	Skill cliSkill `json:"skill"`
}

type cliSkill struct {
	Status string `json:"status"`
	Reason string `json:"reason,omitempty"`
	Text   string `json:"text,omitempty"`
	SHA256 string `json:"sha256,omitempty"`
}

func missingCLISkill(reason string) cliSkill {
	return cliSkill{Status: "missing", Reason: reason}
}

func watchCLIAnything(ctx context.Context, ticks <-chan time.Time, scan func() []discoveredCLI, send sendFrame) {
	var previous []discoveredCLI
	for ctx.Err() == nil {
		current := scan()
		if previous == nil || !slices.Equal(current, previous) {
			send(map[string]any{"type": "cli_anything", "clis": current})
			previous = current
		}
		select {
		case <-ctx.Done():
			return
		case <-ticks:
		}
	}
}

func scanCLIAnything(path string, windows bool) []discoveredCLI {
	clis := make([]discoveredCLI, 0, maxCLIEntries)
	seen := make(map[string]bool)
	extensions := strings.Split(strings.ToLower(os.Getenv("PATHEXT")), ";")
	extensionRank := func(entry os.DirEntry) int {
		ext := strings.ToLower(filepath.Ext(entry.Name()))
		if rank := slices.Index(extensions, ext); rank >= 0 {
			return rank
		}
		if ext == ".exe" {
			return len(extensions)
		}
		return len(extensions) + 1
	}
	for _, dir := range filepath.SplitList(path) {
		absolute, err := filepath.Abs(dir)
		if err != nil {
			continue
		}
		entries, err := os.ReadDir(absolute)
		if err != nil {
			continue
		}
		if windows {
			slices.SortStableFunc(entries, func(a, b os.DirEntry) int {
				return cmp.Compare(extensionRank(a), extensionRank(b))
			})
		}
		for _, entry := range entries {
			name := cliCommandName(entry.Name(), windows)
			if name == "" || seen[name] {
				continue
			}
			launcher := filepath.Join(absolute, entry.Name())
			real, err := filepath.EvalSymlinks(launcher)
			if err != nil || len(real) > maxCLIPath || !utf8.ValidString(real) || pathControl.MatchString(real) {
				continue
			}
			info, err := os.Stat(real)
			if err != nil || !info.Mode().IsRegular() || !windows && info.Mode().Perm()&0111 == 0 {
				continue
			}
			seen[name] = true
			clis = append(clis, discoveredCLI{Name: name, Path: real, Skill: installedCLISkill(name, launcher, real)})
			if len(clis) == maxCLIEntries {
				return limitCLIReport(clis)
			}
		}
	}
	return limitCLIReport(clis)
}

func cliCommandName(filename string, windows bool) string {
	name := filename
	if windows {
		name = strings.ToLower(name)
		ext := filepath.Ext(name)
		if ext != ".exe" && ext != ".cmd" {
			return ""
		}
		name = strings.TrimSuffix(name, ext)
	}
	if len(name) > maxCLIName || !cliCommand.MatchString(name) {
		return ""
	}
	return name
}

func limitCLIReport(clis []discoveredCLI) []discoveredCLI {
	// Reserve space for every command and an error reason before including skill text.
	const overflow = "report-too-large"
	remaining := maxCLIReport
	for _, cli := range clis {
		remaining -= len(cli.Name) + len(cli.Path) + max(len(overflow), len(cli.Skill.Reason))
	}
	for i, cli := range clis {
		if cli.Skill.Status != "available" {
			continue
		}
		extra := len(cli.Skill.Text) + len(cli.Skill.SHA256) - len(overflow)
		if extra > remaining {
			clis[i].Skill = missingCLISkill(overflow)
		} else {
			remaining -= extra
		}
	}
	slices.SortFunc(clis, func(a, b discoveredCLI) int { return strings.Compare(a.Name, b.Name) })
	return clis
}

func installedCLISkill(name, launcher, real string) cliSkill {
	prefix := pipNameSeparator.ReplaceAllString(name, "_") + "-"
	bin := filepath.Dir(real)
	environment := filepath.Dir(bin)
	// Scripts belongs to Lib/site-packages in Windows virtual environments, and
	// to site-packages for a per-user Windows Python install.
	sites := []string{
		filepath.Join(environment, "Lib", "site-packages"),
		filepath.Join(environment, "site-packages"),
		filepath.Join(environment, "lib", "python", "site-packages"),
	}
	for _, lib := range []string{"lib", "lib64"} {
		libDir := filepath.Join(environment, lib)
		entries, _ := os.ReadDir(libDir)
		for _, entry := range entries {
			if strings.HasPrefix(entry.Name(), "python") {
				dir := filepath.Join(libDir, entry.Name())
				sites = append(sites, filepath.Join(dir, "site-packages"), filepath.Join(dir, "dist-packages"))
			}
		}
	}
	for _, site := range sites {
		entries, err := os.ReadDir(site)
		if err != nil {
			continue
		}
		root, err := os.OpenRoot(site)
		if err != nil {
			continue
		}
		skill := findCLISkill(root, entries, prefix, name, launcher, real)
		_ = root.Close()
		if skill.Status != "" {
			return skill
		}
	}
	return missingCLISkill("metadata-not-found")
}

func findCLISkill(root *os.Root, entries []os.DirEntry, prefix, name, launcher, real string) cliSkill {
	for _, entry := range entries {
		dist := entry.Name()
		if !entry.IsDir() || !strings.HasPrefix(dist, prefix) || !strings.HasSuffix(dist, ".dist-info") {
			continue
		}
		module := readCLIEntryPoint(root, dist, name)
		if module == "" {
			continue
		}
		skill := "cli_anything/" + module + "/skills/SKILL.md"
		ownsLauncher, ownsSkill := cliRecord(root, dist, launcher, real, skill)
		if !ownsLauncher {
			continue
		}
		if !ownsSkill {
			return missingCLISkill("skill-not-found")
		}
		content, err := readCLIFile(root, skill, maxCLISkill)
		switch {
		case errors.Is(err, os.ErrNotExist):
			return missingCLISkill("skill-not-found")
		case errors.Is(err, errFileTooLarge):
			return missingCLISkill("skill-too-large")
		case err != nil || len(content) == 0 || !utf8.Valid(content):
			return missingCLISkill("skill-unreadable")
		}
		sum := sha256.Sum256(content)
		return cliSkill{Status: "available", Text: string(content), SHA256: hex.EncodeToString(sum[:])}
	}
	return cliSkill{}
}

func readCLIEntryPoint(root *os.Root, dist, name string) string {
	content, err := readCLIFile(root, filepath.Join(dist, "entry_points.txt"), maxPipMetadata)
	if err != nil {
		return ""
	}
	consoleScripts := false
	for _, line := range strings.Split(string(content), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") {
			consoleScripts = line == "[console_scripts]"
		}
		key, value, ok := strings.Cut(line, "=")
		if !consoleScripts || !ok || strings.TrimSpace(key) != name {
			continue
		}
		if module := cliModule.FindStringSubmatch(strings.TrimSpace(value)); module != nil {
			return module[1]
		}
	}
	return ""
}

func cliRecord(root *os.Root, dist, launcher, real, skill string) (ownsLauncher, ownsSkill bool) {
	content, err := readCLIFile(root, filepath.Join(dist, "RECORD"), maxPipMetadata)
	if err != nil {
		return false, false
	}
	reader := csv.NewReader(strings.NewReader(string(content)))
	reader.FieldsPerRecord = 3
	for {
		row, err := reader.Read()
		if err == io.EOF {
			return ownsLauncher, ownsSkill
		}
		if err != nil {
			return false, false
		}
		ownsSkill = ownsSkill || row[0] == skill
		path := filepath.FromSlash(row[0])
		if !filepath.IsAbs(path) {
			path = filepath.Join(root.Name(), path)
		} else {
			path = filepath.Clean(path)
		}
		ownsLauncher = ownsLauncher || sameCLIPath(path, launcher) || sameCLIPath(path, real)
	}
}

func sameCLIPath(a, b string) bool {
	if runtime.GOOS == "windows" {
		return strings.EqualFold(a, b)
	}
	return a == b
}

func readCLIFile(root *os.Root, path string, limit int64) ([]byte, error) {
	info, err := root.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("not a regular file")
	}
	if info.Size() > limit {
		return nil, errFileTooLarge
	}
	file, err := root.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, limit+1))
	if int64(len(content)) > limit {
		return nil, errFileTooLarge
	}
	return content, err
}
