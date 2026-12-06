package main

import (
	"context"
	"crypto/sha256"
	"encoding/csv"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func writeCLIFixture(t *testing.T, environment, name string, windows bool, text string) (launcher, skill string) {
	t.Helper()
	binDir, siteDir, script := "bin", filepath.Join("lib", "python3.11", "site-packages"), name
	if windows {
		binDir, siteDir, script = "Scripts", filepath.Join("Lib", "site-packages"), name+".cmd"
	}
	launcher = filepath.Join(environment, binDir, script)
	site := filepath.Join(environment, siteDir)
	module := strings.TrimPrefix(name, "cli-anything-")
	info := filepath.Join(site, "cli_anything_"+module+"-1.0.dist-info")
	mkdir(t, filepath.Dir(launcher))
	mkdir(t, info)
	marker := filepath.Join(environment, "ran")
	contents := fmt.Sprintf("#!/bin/sh\ntouch '%s'\n", marker)
	if windows {
		contents = fmt.Sprintf("@echo off\r\ntype nul > \"%s\"\r\n", marker)
	}
	if err := os.WriteFile(launcher, []byte(contents), 0755); err != nil {
		t.Fatal(err)
	}
	writeText(t, filepath.Join(info, "entry_points.txt"), "[console_scripts]\n"+name+" = cli_anything."+module+".main:cli\n")
	listed, err := filepath.Rel(site, launcher)
	if err != nil {
		t.Fatal(err)
	}
	listedSkill := "cli_anything/" + module + "/skills/SKILL.md"
	var record strings.Builder
	if err := csv.NewWriter(&record).WriteAll([][]string{{filepath.ToSlash(listed), "", ""}, {listedSkill, "", ""}}); err != nil {
		t.Fatal(err)
	}
	writeText(t, filepath.Join(info, "RECORD"), record.String())
	skill = filepath.Join(site, filepath.FromSlash(listedSkill))
	mkdir(t, filepath.Dir(skill))
	writeText(t, skill, text)
	return launcher, skill
}

func TestCLIAnythingScan(t *testing.T) {
	for _, windows := range []bool{false, true} {
		t.Run(fmt.Sprintf("windows=%v", windows), func(t *testing.T) {
			if runtime.GOOS == "windows" && !windows {
				t.Skip("checks POSIX executable permission bits")
			}
			env := t.TempDir()
			other := t.TempDir()
			command := "cli-anything-demo"
			text := "---\nname: cli-anything-demo\ndescription: Demo CLI\n---\n"
			launcher, skill := writeCLIFixture(t, env, command, windows, text)
			shadow, _ := writeCLIFixture(t, other, command, windows, "shadowed")
			bin := filepath.Dir(launcher)
			path := strings.Join([]string{bin, filepath.Dir(shadow)}, string(os.PathListSeparator))
			writeText(t, filepath.Join(bin, "cli-hub.exe"), "ignored")
			writeText(t, filepath.Join(bin, "wrong-cli-anything-demo.cmd"), "ignored")
			writeText(t, filepath.Join(bin, "cli-anything-bat.bat"), "ignored")
			if windows {
				t.Setenv("PATHEXT", ".CMD;.EXE")
				writeText(t, filepath.Join(bin, command+".exe"), "shadowed by cmd via PATHEXT")
				writeText(t, filepath.Join(bin, "CLI-ANYTHING-WINDOWS.EXE"), "executable")
				writeText(t, filepath.Join(bin, "cli-anything-no-extension"), "ignored")
				mkdir(t, filepath.Join(bin, "cli-anything-folder.exe"))
			} else {
				if err := os.WriteFile(filepath.Join(bin, "cli-anything-not-executable"), nil, 0644); err != nil {
					t.Fatal(err)
				}
				mkdir(t, filepath.Join(bin, "cli-anything-folder"))
			}
			got := scanCLIAnything(path, windows)
			names := []string{command}
			if windows {
				names = append(names, "cli-anything-windows")
			}
			var actual []string
			for _, cli := range got {
				actual = append(actual, cli.Name)
			}
			if !slices.Equal(actual, names) {
				t.Fatalf("commands = %v, want %v", actual, names)
			}
			resolved, err := filepath.EvalSymlinks(launcher)
			if err != nil {
				t.Fatal(err)
			}
			want := discoveredCLI{
				Name: command, Path: resolved,
				Skill: cliSkill{Status: "available", Text: text, SHA256: fmt.Sprintf("%x", sha256.Sum256([]byte(text)))},
			}
			if got[0] != want {
				t.Fatalf("first command = %+v, want %+v", got[0], want)
			}
			if windows && got[1].Skill != missingCLISkill("metadata-not-found") {
				t.Fatalf("unexpected Windows CLI skill: %+v", got[1].Skill)
			}
			if _, err := os.Stat(filepath.Join(env, "ran")); !os.IsNotExist(err) {
				t.Fatalf("discovery executed the launcher: %v", err)
			}
			writeText(t, skill, strings.Repeat("中", maxCLISkill/3+1))
			if got := scanCLIAnything(path, windows)[0].Skill; got != missingCLISkill("skill-too-large") {
				t.Fatalf("oversized skill = %+v", got)
			}
			if err := os.Remove(skill); err != nil {
				t.Fatal(err)
			}
			if got := scanCLIAnything(path, windows)[0].Skill; got != missingCLISkill("skill-not-found") {
				t.Fatalf("missing skill = %+v", got)
			}
			outside := filepath.Join(other, "outside.txt")
			writeText(t, outside, "outside the package directory")
			if err := os.Symlink(outside, skill); err == nil {
				if got := scanCLIAnything(path, windows)[0].Skill; got != missingCLISkill("skill-unreadable") {
					t.Fatalf("skill symlink outside site-packages = %+v", got)
				}
			} else if runtime.GOOS != "windows" {
				t.Fatal(err)
			}
		})
	}
}

func TestCLIAnythingReportLimit(t *testing.T) {
	env := t.TempDir()
	windows := runtime.GOOS == "windows"
	wantText := strings.Repeat("x", maxCLISkill)
	var bin string
	for i := range maxCLIEntries + 1 {
		name := fmt.Sprintf("cli-anything-demo%02d", i)
		launcher, _ := writeCLIFixture(t, env, name, windows, wantText)
		bin = filepath.Dir(launcher)
	}
	clis := scanCLIAnything(bin, windows)
	if len(clis) != maxCLIEntries || clis[0].Skill.Text != wantText || clis[3].Skill.Reason != "report-too-large" {
		t.Fatalf("got %d commands, expected %d and only the first 3 skills", len(clis), maxCLIEntries)
	}
	total := 0
	for _, cli := range clis {
		total += len(cli.Name) + len(cli.Path) + len(cli.Skill.Text) + len(cli.Skill.SHA256) + len(cli.Skill.Reason)
	}
	if total > maxCLIReport {
		t.Fatalf("report = %d bytes, max %d", total, maxCLIReport)
	}
}

func TestCLIAnythingReportsOnlyChanges(t *testing.T) {
	empty := []discoveredCLI{}
	installed := []discoveredCLI{{Name: "cli-anything-demo", Path: "/bin/cli-anything-demo", Skill: missingCLISkill("metadata-not-found")}}
	snapshots := make(chan []discoveredCLI, 4)
	for _, scan := range [][]discoveredCLI{empty, installed, slices.Clone(installed), empty} {
		snapshots <- scan
	}
	ticks := make(chan time.Time, 3)
	reports := make(chan map[string]any, 4)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go watchCLIAnything(ctx, ticks, func() []discoveredCLI { return <-snapshots }, func(frame map[string]any) { reports <- frame })
	receive := func(want []discoveredCLI) {
		t.Helper()
		select {
		case report := <-reports:
			clis, ok := report["clis"].([]discoveredCLI)
			if report["type"] != "cli_anything" || !ok || clis == nil || !slices.Equal(clis, want) {
				t.Fatalf("snapshot = %+v, want %+v", report, want)
			}
		case <-time.After(time.Second):
			t.Fatal("missing CLI snapshot")
		}
	}
	receive(empty)
	ticks <- time.Now()
	receive(installed)
	ticks <- time.Now()
	ticks <- time.Now()
	receive(empty)
}
