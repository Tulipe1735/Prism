package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func testRoot(t *testing.T) string {
	t.Helper()
	root, err := directory(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return root
}

func mkdir(t *testing.T, name string) {
	t.Helper()
	if err := os.MkdirAll(name, 0755); err != nil {
		t.Fatal(err)
	}
}

func writeText(t *testing.T, name, text string) {
	t.Helper()
	if err := os.WriteFile(name, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
}

func readText(t *testing.T, name string) string {
	t.Helper()
	data, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func assertMissing(t *testing.T, name string) {
	t.Helper()
	if _, err := os.Stat(name); !os.IsNotExist(err) {
		t.Fatalf("%s: expected absent, stat returned %v", name, err)
	}
}

func link(t *testing.T, target, name string) {
	t.Helper()
	if err := os.Symlink(target, name); err != nil {
		t.Skipf("symlink unavailable: %v", err)
	}
}

func ptr[T any](value T) *T { return &value }

func useTool(cfg config, tool string, args toolArgs) result {
	return dispatch(context.Background(), cfg, "ask", serverFrame{
		ID: "file", Call: &toolCall{Tool: tool, Args: &args},
	}, nil, func(map[string]any) {})
}

func TestFileRead(t *testing.T) {
	root := testRoot(t)
	cfg := config{scope: scope{Root: root, Level: "read-only"}}
	path := filepath.Join(root, "notes.txt")
	line := strings.Repeat("x", 999)
	for _, tc := range []struct {
		name, input, text string
		offset, limit     *int64
	}{
		{name: "whole", input: "one\ntwo\n", text: "one\ntwo"},
		{
			name: "slice", input: "line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10\n",
			offset: ptr(int64(3)), limit: ptr(int64(2)),
			text: "line 3\nline 4\n\n[Showing lines 3-4 of 10. Continue with offset 5.]",
		},
		{
			name: "character cap", input: strings.Repeat(line+"\n", 100),
			text: strings.TrimSuffix(strings.Repeat(line+"\n", 50), "\n") +
				"\n\n[Showing lines 1-50 of 100. Continue with offset 51.]",
		},
		{
			name: "past end", input: "line 1\nline 2\nline 3\n", offset: ptr(int64(10)),
			text: fmt.Sprintf("[%s has 3 lines.]", path),
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			writeText(t, path, tc.input)
			got := useTool(cfg, "read_file", toolArgs{Path: "notes.txt", Offset: tc.offset, Limit: tc.limit})
			if got["outcome"] != "ok" || got["text"] != tc.text {
				t.Fatalf("read_file: outcome=%v, text length differs or text mismatch (got %d bytes, want %d)", got["outcome"], len(fmt.Sprint(got["text"])), len(tc.text))
			}
		})
	}
	writeText(t, path, "\x01\x00\x02")
	for _, name := range []string{"notes.txt", "missing.txt"} {
		if got := useTool(cfg, "read_file", toolArgs{Path: name}); got["outcome"] != "error" {
			t.Errorf("read_file %s: %v", name, got)
		}
	}
}

func TestWriteAndEdit(t *testing.T) {
	root := testRoot(t)
	cfg := config{scope: scope{Root: root, Level: "root-write"}}
	name := "a/b/c.txt"
	path := filepath.Join(root, name)
	for _, content := range []string{"héllo", "new"} {
		got := useTool(cfg, "write_file", toolArgs{Path: name, Content: &content})
		if got["outcome"] != "ok" || readText(t, path) != content {
			t.Fatalf("write_file: %v", got)
		}
	}
	for _, tc := range []struct {
		input, old, replacement, want, errorText string
	}{
		{"const a = 1;\nconst b = 2;\n", "b = 2", "b = 3", "const a = 1;\nconst b = 3;\n", ""},
		{"const a = 1;\n", "const z", "x", "const a = 1;\n", "0 times"},
		{"x = 1;\nx = 1;\n", "x = 1;", "x = 2;", "x = 1;\nx = 1;\n", "2 times"},
		{"price\n", "price", "$& $1 $$", "$& $1 $$\n", ""},
		{"a\r\nb\r\nc\r\n", "a\nb", "a\nB\nb", "a\r\nB\r\nb\r\nc\r\n", ""},
	} {
		writeText(t, path, tc.input)
		got := useTool(cfg, "edit_file", toolArgs{Path: name, OldText: tc.old, NewText: &tc.replacement})
		if tc.errorText == "" {
			if got["outcome"] != "ok" {
				t.Errorf("edit_file %q: %v", tc.old, got)
			}
		} else if got["outcome"] != "error" || !strings.Contains(fmt.Sprint(got["message"]), tc.errorText) {
			t.Errorf("edit_file %q: %v, want %s", tc.old, got, tc.errorText)
		}
		if text := readText(t, path); text != tc.want {
			t.Errorf("edit_file %q left %q, want %q", tc.old, text, tc.want)
		}
	}
}

func TestRootConfinement(t *testing.T) {
	dir := testRoot(t)
	root := filepath.Join(dir, "root")
	outside := filepath.Join(dir, "outside")
	mkdir(t, filepath.Join(root, "src"))
	mkdir(t, outside)
	mkdir(t, root+"-sibling")
	writeText(t, filepath.Join(root, "src", "a.txt"), "inside")
	secret := filepath.Join(outside, "secret.txt")
	writeText(t, secret, "secret")
	cfg := config{scope: scope{Root: root, Level: "root-write"}}
	read := func(t *testing.T, cfg config, path string) {
		t.Helper()
		if got := useTool(cfg, "read_file", toolArgs{Path: path}); got["outcome"] != "ok" || got["text"] != "inside" {
			t.Errorf("read %q: %v", path, got)
		}
	}
	denied := func(t *testing.T, path string) {
		t.Helper()
		if got := useTool(cfg, "write_file", toolArgs{Path: path, Content: ptr("changed")}); got["outcome"] != "denied" {
			t.Errorf("write %q: %v", path, got)
		}
	}
	read(t, cfg, "src/a.txt")
	read(t, cfg, filepath.Join(root, "src", "a.txt"))
	for _, path := range []string{"src/../../outside/secret.txt", secret, filepath.Join(root+"-sibling", "x"), "../new.txt"} {
		denied(t, path)
	}
	assertMissing(t, filepath.Join(dir, "new.txt"))
	t.Run("symbolic links", func(t *testing.T) {
		link(t, outside, filepath.Join(root, "escape"))
		link(t, filepath.Join(outside, "not-yet.txt"), filepath.Join(root, "dangling"))
		link(t, filepath.Join(root, "src"), filepath.Join(root, "alias"))
		linkedRoot := filepath.Join(dir, "linked-root")
		link(t, root, linkedRoot)
		for _, path := range []string{"escape/secret.txt", "escape/new/file.txt", "dangling"} {
			denied(t, path)
		}
		if got := useTool(cfg, "read_file", toolArgs{Path: "escape/secret.txt"}); got["outcome"] != "denied" {
			t.Errorf("read escaped symlink: %v", got)
		}
		assertMissing(t, filepath.Join(outside, "new"))
		assertMissing(t, filepath.Join(outside, "not-yet.txt"))
		read(t, cfg, "alias/a.txt")

		linked, err := directory(linkedRoot)
		if err != nil {
			t.Fatal(err)
		}
		read(t, config{scope: scope{Root: linked, Level: "root-write"}}, "src/a.txt")
	})
	if text := readText(t, secret); text != "secret" {
		t.Errorf("outside file changed to %q", text)
	}
}
