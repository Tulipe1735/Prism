package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	mcpStartupTimeout = 15 * time.Second
	mcpConfigLimit    = 1 << 20
	mcpServerLimit    = 16
	mcpToolLimit      = 64
	mcpReportLimit    = 131072
)

type mcpCommand struct {
	Command string
	Args    []string
	Env     map[string]string
	Tools   []string
}

func readMcpConfig(filename string) (map[string]mcpCommand, error) {
	if filename == "" {
		return nil, nil
	}
	file, err := os.Open(filename)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, errors.New("Could not read mcp.json.")
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, mcpConfigLimit+1))
	if err != nil || len(data) > mcpConfigLimit {
		return nil, errors.New("Could not read mcp.json within the 1 MiB limit.")
	}
	var cfg struct {
		Servers map[string]mcpCommand `json:"mcpServers"`
	}
	if json.Unmarshal(data, &cfg) != nil || cfg.Servers == nil || len(cfg.Servers) > mcpServerLimit {
		return nil, errors.New("mcp.json must contain an mcpServers object with at most 16 servers.")
	}
	for name, server := range cfg.Servers {
		if strings.TrimSpace(name) == "" || len(name) > 128 || strings.TrimSpace(server.Command) == "" {
			return nil, errors.New("Each mcp.json entry needs a name of at most 128 bytes and a command.")
		}
		if len(server.Tools) > mcpToolLimit || slices.ContainsFunc(server.Tools, func(tool string) bool {
			return tool == "" || len(tool) > 256
		}) {
			return nil, errors.New("tools in mcp.json must list at most 64 tool names.")
		}
	}
	return cfg.Servers, nil
}

// Reports are replaced under mu and never mutated once published.
type mcpServer struct {
	Name    string    `json:"name"`
	Status  string    `json:"status"`
	Error   string    `json:"error,omitempty"`
	Tools   []mcpTool `json:"tools"`
	session *mcp.ClientSession
	stop    context.CancelFunc
}

type mcpTool struct {
	Name        string               `json:"name"`
	Description string               `json:"description,omitempty"`
	InputSchema json.RawMessage      `json:"inputSchema"`
	Annotations *mcp.ToolAnnotations `json:"annotations,omitempty"`
}

type localMcp struct {
	mu          sync.RWMutex
	servers     map[string]mcpServer
	configError string
	revision    uint64
	updates     chan struct{}
	workers     sync.WaitGroup
	startOnce   sync.Once
}

func (m *localMcp) start(ctx context.Context, cfg config) {
	m.startOnce.Do(func() {
		m.workers.Add(1)
		go func() {
			defer m.workers.Done()
			commands, err := readMcpConfig(cfg.mcpConfigPath)
			var initial sync.WaitGroup
			for name, command := range commands {
				initial.Add(1)
				m.workers.Add(1)
				go func() {
					defer m.workers.Done()
					m.serve(ctx, cfg.Root, name, command, initial.Done)
				}()
			}
			initial.Wait()
			m.mu.Lock()
			if err != nil {
				m.configError = err.Error()
			}
			m.revision = 1
			m.mu.Unlock()
			m.changed()
		}()
	})
}

func (m *localMcp) changed() {
	select {
	case m.updates <- struct{}{}:
	default:
	}
}

func (m *localMcp) put(server mcpServer) {
	m.mu.Lock()
	m.servers[server.Name] = server
	if m.revision != 0 {
		m.revision++
	}
	m.mu.Unlock()
	m.changed()
}

func (m *localMcp) report(last uint64) (map[string]any, uint64) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if m.revision == last {
		return nil, last
	}
	names := make([]string, 0, len(m.servers))
	for name := range m.servers {
		names = append(names, name)
	}
	slices.Sort(names)
	servers := make([]mcpServer, 0, len(names))
	for _, name := range names {
		servers = append(servers, m.servers[name])
	}
	frame := map[string]any{"type": "mcp_servers", "servers": servers}
	if m.configError != "" {
		frame["error"] = m.configError
	}
	return frame, m.revision
}

func (m *localMcp) serve(ctx context.Context, root, name string, command mcpCommand, discovered func()) {
	fail := func(message string) {
		m.put(mcpServer{Name: name, Status: "failed", Error: message, Tools: []mcpTool{}})
	}
	processCtx, stopProcess := context.WithCancel(ctx)
	defer stopProcess()
	cmd := exec.CommandContext(processCtx, command.Command, command.Args...)
	cmd.Dir = root
	cmd.Env = cmd.Environ()
	for key, value := range command.Env {
		cmd.Env = append(cmd.Env, key+"="+value)
	}
	configureProcess(cmd)
	cmd.Cancel = func() error { return killProcessTree(cmd.Process) }

	client := mcp.NewClient(&mcp.Implementation{Name: "Prism Runner", Version: version}, nil)
	startup, cancel := context.WithTimeout(ctx, mcpStartupTimeout)
	stopOnStartupTimeout := context.AfterFunc(startup, stopProcess)
	session, err := client.Connect(startup, &mcp.CommandTransport{
		Command: cmd, TerminateDuration: 500 * time.Millisecond,
	}, nil)
	if err != nil {
		stopOnStartupTimeout()
		cancel()
		fail("Could not start or initialize the MCP process.")
		discovered()
		return
	}
	defer session.Close()
	tools, err := discoverMcpTools(startup, session, command.Tools)
	stopOnStartupTimeout()
	cancel()
	if err != nil {
		fail(err.Error())
		discovered()
		return
	}
	server := mcpServer{Name: name, Status: "ready", Tools: tools, session: session, stop: stopProcess}
	encoded, err := json.Marshal(server)
	if err != nil || len(encoded) > mcpReportLimit {
		fail("The MCP tool list exceeds the Runner's report limit.")
		discovered()
		return
	}
	m.put(server)
	discovered()
	stop := context.AfterFunc(ctx, func() { _ = session.Close() })
	defer stop()
	_ = session.Wait()
	fail("The MCP process disconnected.")
}

func discoverMcpTools(ctx context.Context, session *mcp.ClientSession, allowed []string) ([]mcpTool, error) {
	tools := []mcpTool{}
	names := make(map[string]bool)
	if session.InitializeResult().Capabilities.Tools != nil {
		for tool, err := range session.Tools(ctx, nil) {
			if err != nil {
				return nil, errors.New("Could not list MCP tools.")
			}
			if tool != nil && allowed != nil && !slices.Contains(allowed, tool.Name) {
				continue
			}
			if len(tools) == mcpToolLimit {
				return nil, errors.New("The MCP server advertises more than 64 tools; list the ones to use in tools in mcp.json.")
			}
			if tool == nil || len(tool.Name) == 0 || len(tool.Name) > 256 || names[tool.Name] {
				return nil, errors.New("The MCP server advertises an invalid or duplicate tool name.")
			}
			schema, err := json.Marshal(tool.InputSchema)
			if err != nil || len(schema) == 0 || schema[0] != '{' {
				return nil, errors.New("An MCP tool has an invalid input schema.")
			}
			annotations := tool.Annotations
			if annotations != nil {
				trimmed := *annotations
				trimmed.Title = trimMcpText(trimmed.Title, 256)
				annotations = &trimmed
			}
			names[tool.Name] = true
			tools = append(tools, mcpTool{
				Name: tool.Name, Description: trimMcpText(tool.Description, 4096),
				InputSchema: schema, Annotations: annotations,
			})
		}
	}
	for _, name := range allowed {
		if !names[name] {
			return nil, fmt.Errorf("mcp.json lists tool %q, which the MCP server does not advertise.", name)
		}
	}
	return tools, nil
}

func (m *localMcp) call(ctx context.Context, level, mode string, frame serverFrame, approval <-chan bool, send sendFrame) result {
	args := frame.Call.Args
	if level == "read-only" {
		return result{"outcome": "denied", "reason": "This Runner is read-only; MCP calls are not allowed."}
	}
	m.mu.RLock()
	server, found := m.servers[args.Server]
	m.mu.RUnlock()
	if !found {
		return failure(fmt.Errorf("unknown MCP server %q", args.Server))
	}
	if server.session == nil {
		return failure(fmt.Errorf("MCP server %q failed: %s", args.Server, server.Error))
	}
	index := slices.IndexFunc(server.Tools, func(tool mcpTool) bool { return tool.Name == args.Name })
	if index == -1 {
		return failure(fmt.Errorf("MCP server %q has no tool %q", args.Server, args.Name))
	}
	annotations := server.Tools[index].Annotations
	if level == "root-write" && (mode != "auto" || annotations == nil || !annotations.ReadOnlyHint) {
		reason := "Every MCP call needs approval in ask mode."
		if mode == "auto" {
			reason = "This MCP tool is not marked read-only."
		}
		if stopped := requestApproval(ctx, frame.ID, reason, approval, send); stopped != nil {
			return stopped
		}
	}
	timeout := 120000
	if args.TimeoutMS != nil {
		timeout = *args.TimeoutMS
	}
	run, cancel := context.WithTimeout(ctx, time.Duration(timeout)*time.Millisecond)
	defer cancel()
	if run.Err() != nil {
		return result{"outcome": "cancelled", "text": ""}
	}
	// The SDK sends cancellation over stdio. If the process stopped reading
	// stdin, kill it to unblock a write that would otherwise outlive the call.
	finished := make(chan struct{})
	stopWatch := context.AfterFunc(run, func() {
		timer := time.NewTimer(500 * time.Millisecond)
		defer timer.Stop()
		select {
		case <-finished:
		case <-timer.C:
			server.stop()
		}
	})
	response, err := server.session.CallTool(run, &mcp.CallToolParams{Name: args.Name, Arguments: args.Arguments})
	close(finished)
	stopWatch()
	if ctx.Err() != nil {
		return result{"outcome": "cancelled", "text": ""}
	}
	if run.Err() != nil {
		return result{"outcome": "timeout", "text": ""}
	}
	if err != nil {
		return failure(fmt.Errorf("MCP server %q: %w", args.Server, err))
	}
	return formatMcpResult(response)
}

type mcpContent struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

func formatMcpResult(response *mcp.CallToolResult) result {
	content := []mcpContent{}
	var text strings.Builder
	appendContent := func(item mcpContent) bool {
		const truncated = "[MCP output truncated]"
		budget := outputLimit - text.Len() - len(truncated) - 2
		if len(content) >= 127 || len(item.Text) > budget {
			if len(content) < 127 && budget > 0 {
				item.Text = trimMcpText(item.Text, budget)
				content = append(content, item)
				text.WriteString(item.Text)
				text.WriteByte('\n')
			}
			content = append(content, mcpContent{"text", truncated})
			text.WriteString(truncated)
			return false
		}
		content = append(content, item)
		text.WriteString(item.Text)
		text.WriteByte('\n')
		return true
	}
	complete := true
	for _, block := range response.Content {
		if !appendContent(summarizeMcpContent(block)) {
			complete = false
			break
		}
	}
	if complete && response.StructuredContent != nil {
		data, err := json.Marshal(response.StructuredContent)
		if err == nil {
			appendContent(mcpContent{"structured", string(data)})
		}
	}
	body := strings.TrimSuffix(text.String(), "\n")
	details := map[string]any{"isError": response.IsError, "content": content}
	if response.IsError {
		return result{"outcome": "error", "message": body, "mcp": details}
	}
	return result{"outcome": "ok", "text": body, "mcp": details}
}

func summarizeMcpContent(block mcp.Content) mcpContent {
	switch block := block.(type) {
	case *mcp.TextContent:
		return mcpContent{"text", block.Text}
	case *mcp.ImageContent:
		return mcpContent{"image", fmt.Sprintf("[MCP image: %s, %d bytes]", block.MIMEType, len(block.Data))}
	case *mcp.AudioContent:
		return mcpContent{"audio", fmt.Sprintf("[MCP audio: %s, %d bytes]", block.MIMEType, len(block.Data))}
	case *mcp.EmbeddedResource:
		if block.Resource != nil {
			return mcpContent{"resource", "[MCP resource: " + block.Resource.URI + "]"}
		}
		return mcpContent{"resource", "[MCP resource]"}
	case *mcp.ResourceLink:
		return mcpContent{"resource_link", "[MCP resource link: " + block.URI + "]"}
	default:
		return mcpContent{"text", fmt.Sprintf("[MCP content: %T]", block)}
	}
}

func trimMcpText(text string, maxBytes int) string {
	if len(text) <= maxBytes {
		return text
	}
	for !utf8.RuneStart(text[maxBytes]) {
		maxBytes--
	}
	return text[:maxBytes]
}
