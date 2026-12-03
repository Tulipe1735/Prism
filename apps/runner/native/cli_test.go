package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	if os.Getenv("PRISM_RUNNER_TEST_CLI") == "1" || len(os.Args) > 1 && os.Args[1] == sandboxHelper {
		main()
		return
	}
	os.Exit(m.Run())
}

type cliProcess struct {
	command *exec.Cmd
	output  *bytes.Buffer
	done    chan struct{}
	err     error
}

func startCLI(t *testing.T, home, cwd, input string, args ...string) *cliProcess {
	t.Helper()
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("PRISM_RUNNER_TEST_CLI", "1")
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	cmd := exec.CommandContext(ctx, executable, args...)
	cmd.Dir = cwd
	cmd.Stdin = strings.NewReader(input)
	cli := &cliProcess{command: cmd, output: &bytes.Buffer{}, done: make(chan struct{})}
	cmd.Stdout, cmd.Stderr = cli.output, cli.output
	if err := cmd.Start(); err != nil {
		cancel()
		t.Fatal(err)
	}
	go func() {
		cli.err = cmd.Wait()
		close(cli.done)
	}()
	t.Cleanup(func() {
		cancel()
		<-cli.done
	})
	return cli
}

func (cli *cliProcess) expectExit(t *testing.T, code int) string {
	t.Helper()
	<-cli.done
	got := 0
	if cli.err != nil {
		var exit *exec.ExitError
		if !errors.As(cli.err, &exit) {
			t.Fatal(cli.err)
		}
		got = exit.ExitCode()
	}
	output := cli.output.String()
	if got != code {
		t.Fatalf("CLI exit %d, want %d. Output:\n%s", got, code, output)
	}
	return output
}

func savedConfig(t *testing.T, filename string) wireMessage {
	t.Helper()
	var cfg wireMessage
	if err := json.Unmarshal([]byte(readText(t, filename)), &cfg); err != nil {
		t.Fatal(err)
	}
	return cfg
}

func TestDeviceBindingCLI(t *testing.T) {
	home, root := testRoot(t), testRoot(t)
	env, shell, err := detectPlatform()
	if err != nil {
		t.Fatal(err)
	}
	requests := make(chan wireMessage, 4)
	polls := 0
	server := newTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		body, err := requestBody(r)
		if err != nil || r.Method != http.MethodPost {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		requests <- body
		var reply wireMessage
		switch r.URL.Path {
		case "/runner/device":
			reply = wireMessage{
				"deviceCode": "device-1", "userCode": "WXYZ-1234",
				"verificationUrl": "https://prism.example/runners/new",
				"intervalSeconds": 1, "expiresInSeconds": 60,
			}
		case "/runner/device/token":
			polls++
			reply = wireMessage{"status": "pending"}
			if polls >= 2 {
				reply = wireMessage{"status": "approved", "runnerId": "runner-1", "token": "token-1"}
			}
		}
		_ = json.NewEncoder(w).Encode(reply)
	})
	cli := startCLI(t, home, root, "\nread-only\n", "connect", "--server", server.url, "--name", "test-box")
	peer := server.next(t)
	hello := peer.receive(t, "hello", "")
	if peer.authorization != "Bearer token-1" || hello["version"] != version ||
		!reflect.DeepEqual(hello["scope"], wireMessage{"root": root, "level": "read-only", "sandbox": nil}) {
		t.Errorf("unexpected hello: %v", hello)
	}
	for _, want := range []wireMessage{
		{"runner": wireMessage{"name": "test-box", "environment": env, "shell": shell}},
		{"deviceCode": "device-1"},
		{"deviceCode": "device-1"},
	} {
		select {
		case got := <-requests:
			if !reflect.DeepEqual(got, want) {
				t.Errorf("device request %v, want %v", got, want)
			}
		default:
			t.Fatal("missing device request")
		}
	}
	filename := filepath.Join(home, ".prism-runner", "config.json")
	want := wireMessage{
		"server": server.url, "runnerId": "runner-1", "token": "token-1",
		"name": "test-box", "environment": env, "shell": shell, "root": root, "level": "read-only",
	}
	if got := savedConfig(t, filename); !reflect.DeepEqual(got, want) {
		t.Errorf("saved config: %v, want %v", got, want)
	}
	if runtime.GOOS == "windows" {
		peer.closeWith(t, 4409)
	} else {
		info, err := os.Stat(filename)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != 0600 {
			t.Errorf("config mode = %o, want 600", info.Mode().Perm())
		}
		if err := cli.command.Process.Signal(os.Interrupt); err != nil {
			t.Fatal(err)
		}
	}
	output := cli.expectExit(t, 0)
	for _, prompt := range []string{"Root directory", "Level", "WXYZ-1234", "https://prism.example/runners/new"} {
		if !strings.Contains(output, prompt) {
			t.Errorf("CLI output missing %q: %s", prompt, output)
		}
	}
}

func TestSavedTokenCLI(t *testing.T) {
	for _, tc := range []struct {
		name string
		code int
	}{
		{"revoked", 4401},
		{"replaced", 4409},
		{"unauthorized upgrade", http.StatusUnauthorized},
	} {
		t.Run(tc.name, func(t *testing.T) {
			home, root := testRoot(t), testRoot(t)
			env, shell, err := detectPlatform()
			if err != nil {
				t.Fatal(err)
			}
			var server *testServer
			var url string
			if tc.code == http.StatusUnauthorized {
				unauthorized := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					w.WriteHeader(http.StatusUnauthorized)
				}))
				t.Cleanup(unauthorized.Close)
				url = unauthorized.URL + "/"
			} else {
				server = newTestServer(t, nil)
				url = server.url
			}
			filename := filepath.Join(home, ".prism-runner", "config.json")
			cfg := wireMessage{
				"server": url, "runnerId": "runner-1", "token": "token-1", "name": "test-box",
				"environment": env, "shell": shell, "root": root, "level": "root-write",
			}
			mkdir(t, filepath.Dir(filename))
			data, err := json.Marshal(cfg)
			if err != nil {
				t.Fatal(err)
			}
			writeText(t, filename, string(data))
			cli := startCLI(t, home, root, "", "connect")
			if server != nil {
				peer := server.next(t)
				got := peer.receive(t, "hello", "")
				scope := got["scope"].(map[string]any)
				if scope["root"] != root || scope["level"] != "root-write" || scope["sandbox"] == nil {
					t.Errorf("unexpected hello: %v", got)
				}
				peer.closeWith(t, tc.code)
			}

			if tc.code == 4409 {
				cli.expectExit(t, 0)
			} else {
				if output := cli.expectExit(t, 1); !strings.Contains(output, "revoked") {
					t.Errorf("revocation missing from CLI output: %s", output)
				}
				delete(cfg, "token")
			}
			if got := savedConfig(t, filename); !reflect.DeepEqual(got, cfg) {
				t.Errorf("saved config: %v, want %v", got, cfg)
			}
		})
	}
}

func TestPlatformDescription(t *testing.T) {
	for _, tc := range []struct {
		platform, procVersion, environment, shell string
	}{
		{"windows", "", "windows", "powershell"},
		{"linux", "Linux version 5.15.167.4-microsoft-standard-WSL2", "wsl", "bash"},
		{"linux", "Linux version 6.12.0-amd64 (debian)", "linux", "bash"},
		{"darwin", "", "macos", "bash"},
	} {
		if environment, shell, err := platformDescription(tc.platform, tc.procVersion); err != nil || environment != tc.environment || shell != tc.shell {
			t.Errorf("%s (%s): %q %q %v", tc.platform, tc.procVersion, environment, shell, err)
		}
	}
	if _, _, err := platformDescription("freebsd", ""); err == nil {
		t.Error("unsupported platform accepted")
	}
}

func TestLoadConfigWritableDirs(t *testing.T) {
	root := testRoot(t)
	path := filepath.Join(root, "config.json")
	file := filepath.Join(root, "file")
	writeText(t, file, "")
	env, shell, err := detectPlatform()
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		path string
		want string
	}{
		{path: root},
		{path: ".", want: "must be an absolute directory"},
		{path: filepath.Join(root, "missing"), want: "invalid writableDirs entry"},
		{path: file, want: "not a directory"},
	} {
		cfg := config{
			description:  description{Name: "test", Environment: env, Shell: shell},
			scope:        scope{Root: root, Level: "root-write"},
			WritableDirs: []string{tc.path},
		}
		if err := saveConfig(path, cfg); err != nil {
			t.Fatal(err)
		}
		got, err := loadConfig(path)
		if tc.want == "" {
			if err != nil || !reflect.DeepEqual(got.WritableDirs, cfg.WritableDirs) {
				t.Errorf("loadConfig(%q) = %v, %v", tc.path, got.WritableDirs, err)
			}
		} else if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("loadConfig(%q) error = %v, want %q", tc.path, err, tc.want)
		}
	}
}
