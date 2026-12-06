package main

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestReadMcpConfig(t *testing.T) {
	filename := filepath.Join(t.TempDir(), "mcp.json")
	if config, err := readMcpConfig(filename); config != nil || err != nil {
		t.Fatalf("missing config: %v, %v", config, err)
	}
	for _, invalid := range []string{
		`{`,
		`{}`,
		`{"mcpServers":null}`,
		`{"mcpServers":{"bad":{"command":"","env":{"TOKEN":"secret-value"}}}}`,
		`{"mcpServers":{"bad":{"command":"some-command","args":"not an array"}}}`,
		`{"mcpServers":{"bad":{"command":"some-command","tools":"desktop_snapshot"}}}`,
		`{"mcpServers":{"bad":{"command":"some-command","tools":[""]}}}`,
		`{"mcpServers":{"bad":{"command":"some-command","tools":["` + strings.Repeat("t\",\"", 64) + `t"]}}}`,
	} {
		writeText(t, filename, invalid)
		if config, err := readMcpConfig(filename); config != nil || err == nil || strings.Contains(err.Error(), "secret-value") {
			t.Fatalf("invalid config returned %v, %v", config, err)
		}
	}
	writeText(t, filename, `{"mcpServers":{"notes":{"command":"python","args":["notes.py"],"env":{"LABEL":"notes"}},"desktop":{"command":"agent-desktop","args":["mcp"],"tools":["desktop_snapshot"]}}}`)
	config, err := readMcpConfig(filename)
	if err != nil {
		t.Fatal(err)
	}
	notes := config["notes"]
	if notes.Command != "python" || len(notes.Args) != 1 || notes.Args[0] != "notes.py" || notes.Env["LABEL"] != "notes" || notes.Tools != nil {
		t.Fatalf("unexpected config: %v", notes)
	}
	if desktop := config["desktop"]; len(desktop.Tools) != 1 || desktop.Tools[0] != "desktop_snapshot" {
		t.Fatalf("unexpected tools: %v", desktop.Tools)
	}
}

func TestMcpWireArgs(t *testing.T) {
	for _, args := range []string{
		`{"server":"fixture","name":"inspect"}`,
		`{"server":"fixture","name":"inspect","arguments":[]}`,
		`{"server":"fixture","name":"inspect","arguments":{},"timeoutMs":0}`,
		`{"server":"fixture","name":"inspect","arguments":{},"cwd":"/other"}`,
	} {
		if _, err := parseFrame([]byte(`{"type":"call","id":"one","call":{"tool":"mcp_call","args":` + args + `}}`)); err == nil {
			t.Errorf("accepted invalid args %s", args)
		}
	}
	frame, err := parseFrame([]byte(`{"type":"call","id":"one","call":{"tool":"mcp_call","args":{"server":"fixture","name":"inspect","arguments":{"nested":[true,null]}}}}`))
	if err != nil || frame.Call.Args.Name != "inspect" || string(frame.Call.Args.Arguments) != `{"nested":[true,null]}` {
		t.Fatalf("unexpected frame: %+v, %v", frame, err)
	}
}

func TestMcpResultBounds(t *testing.T) {
	response := &mcp.CallToolResult{
		IsError: true,
		Content: []mcp.Content{
			&mcp.AudioContent{MIMEType: "audio/ogg", Data: []byte("bytes")},
			&mcp.TextContent{Text: strings.Repeat("界", outputLimit)},
		},
	}
	value := formatMcpResult(response)
	message := value["message"].(string)
	if value["outcome"] != "error" || len(message) > outputLimit || !strings.Contains(message, "[MCP output truncated]") {
		t.Fatalf("unexpected outcome %v, message size %d", value["outcome"], len(message))
	}
	details, err := json.Marshal(value["mcp"])
	if err != nil || !strings.Contains(string(details), `"type":"audio","text":"[MCP audio: audio/ogg, 5 bytes]"`) {
		t.Fatalf("unexpected MCP audio summary: %s, %v", string(details[:min(len(details), 128)]), err)
	}
}
