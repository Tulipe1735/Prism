package main

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"testing"
)

func TestFrameValidation(t *testing.T) {
	for _, wire := range []string{
		`{"type":"call","id":"x","call":{"tool":"run_command","args":{"command":"ls","timeoutMs":1.5}}}`,
		`{"type":"call","id":"x","call":{"tool":"write_file","args":{"path":"note.txt"}}}`,
		`{"type":"approval","id":"x","granted":null}`,
		`{"type":"call","id":"x","call":{"tool":"read_file","args":{"path":"a","offset":9007199254740992}}}`,
		`{"type":"call","id":"x","knownInstructions":{"AGENTS.md":null},"call":{"tool":"read_file","args":{"path":"a"}}}`,
		`{"type":"call","id":"x","call":{"tool":"run_command","args":{"command":"echo hi","Command":"echo other"}}}`,
		`{"type":"call","id":"x","call":{"tool":"run_command","args":{"command":"ls","cwd":null}}}`,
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

func TestFrameDecodesValidatedObject(t *testing.T) {
	wire := `{"type":"call","id":"x","call":{"tool":"run_command","args":{"cwd":"","command":"other"},"args":{"command":"ls","timeoutMs":1e2}}}`
	frame, err := parseFrame([]byte(wire))
	if err != nil {
		t.Fatal(err)
	}
	if args := frame.Call.Args; args.Cwd != nil || args.Command != "ls" || args.TimeoutMS == nil || *args.TimeoutMS != 100 {
		t.Fatalf("unexpected call args: %+v", args)
	}
}

func TestSkillFrameLimits(t *testing.T) {
	files := make(map[string]string, 10001)
	for i := range 10001 {
		files[strconv.Itoa(i)] = ""
	}
	for _, tc := range []struct {
		name  string
		files map[string]string
		valid bool
	}{
		{"empty", map[string]string{}, true},
		{"null content", nil, false},
		{"long name in UTF-16", map[string]string{strings.Repeat("😀", 513): ""}, false},
		{"file count", files, false},
		{"total length", map[string]string{"a": strings.Repeat("x", 3400000), "b": strings.Repeat("x", 3310001)}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			wire, err := json.Marshal(map[string]any{
				"type": "cache_skill", "id": "cache",
				"skill": cacheRequest{Name: "test-skill", Revision: strings.Repeat("a", 64), Files: tc.files},
			})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := parseFrame(wire); (err == nil) != tc.valid {
				t.Errorf("valid = %t, want %t", err == nil, tc.valid)
			}
		})
	}
}

func TestSkillPathEscape(t *testing.T) {
	request := cacheRequest{Name: "test-skill", Revision: strings.Repeat("a", 64), Files: map[string]string{"../outside": "YQ=="}}
	if _, err := cacheSkill(context.Background(), request); err == nil {
		t.Fatal("accepted parent traversal")
	}
}
