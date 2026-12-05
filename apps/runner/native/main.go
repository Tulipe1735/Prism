package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"
	"unicode/utf16"
)

var version = "0.1.0"

type description struct {
	Name        string `json:"name"`
	Environment string `json:"environment"`
	Shell       string `json:"shell"`
}

type scope struct {
	Root  string `json:"root"`
	Level string `json:"level"`
}

type config struct {
	description
	scope
	Server        string   `json:"server"`
	RunnerID      string   `json:"runnerId,omitempty"`
	Token         string   `json:"token,omitempty"`
	WritableDirs  []string `json:"writableDirs,omitempty"`
	mcpConfigPath string
	sandbox       commandSandbox
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == sandboxHelper {
		if err := runSandboxHelper(os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(125)
		}
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:]); err != nil && ctx.Err() == nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string) error {
	if len(args) > 0 && (args[0] == "--help" || args[0] == "-h") {
		fmt.Println("Usage: prism-runner connect --server <url> [--name <name>] [--reset]")
		return nil
	}
	if len(args) == 0 || args[0] != "connect" {
		return errors.New("usage: prism-runner connect --server <url> [--name <name>] [--reset]")
	}
	flags := flag.NewFlagSet("connect", flag.ContinueOnError)
	server := flags.String("server", "", "Prism Server URL")
	name := flags.String("name", "", "Runner name")
	reset := flags.Bool("reset", false, "configure and bind again")
	if err := flags.Parse(args[1:]); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("unexpected arguments")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	filename := filepath.Join(home, ".prism-runner", "config.json")
	cfg, err := loadConfig(filename)
	if err != nil && !*reset {
		return err
	}
	if *server == "" {
		*server = cfg.Server
	}
	base, err := normalizeServer(*server)
	if err != nil {
		return err
	}

	if *reset || cfg.Token == "" || cfg.Server != base {
		cfg.Server = base
		cfg.Environment, cfg.Shell, err = detectPlatform()
		if err != nil {
			return err
		}
		if *name != "" {
			cfg.Name = *name
		}
		if cfg.Name == "" {
			host, _ := os.Hostname()
			cfg.Name = strings.Split(host, ".")[0] + "-" + cfg.Environment
			for len(utf16.Encode([]rune(cfg.Name))) > 64 {
				runes := []rune(cfg.Name)
				cfg.Name = string(runes[:len(runes)-1])
			}
		}
		if len(utf16.Encode([]rune(cfg.Name))) > 64 {
			return errors.New("--name must be 1 to 64 characters")
		}
		if err := promptScope(&cfg.scope, home, bufio.NewReader(os.Stdin)); err != nil {
			return err
		}
		if err := bind(ctx, &cfg); err != nil {
			return err
		}
		if err := saveConfig(filename, cfg); err != nil {
			return err
		}
		fmt.Println("Confirmed.")
	} else if *name != "" && *name != cfg.Name {
		fmt.Printf("This Runner is named %s; run with --reset to rename it.\n", cfg.Name)
	}
	cfg.Root, err = directory(cfg.Root)
	if err != nil {
		return fmt.Errorf("Runner root is unavailable; run with --reset: %w", err)
	}
	cfg.mcpConfigPath = filepath.Join(home, ".prism-runner", "mcp.json")
	fmt.Printf("%s (%s, %s): %s in %s\n", cfg.Name, cfg.Environment, cfg.Shell, cfg.Level, cfg.Root)
	cfg.sandbox = prepareSandbox(ctx, cfg, home, probeSandbox)
	if report := cfg.sandbox.report; report != nil {
		if report.Status == "active" {
			fmt.Printf("Command write sandbox active (%s). Writable directories: %q\n", report.Kind, cfg.sandbox.dirs)
		} else {
			fmt.Printf("Command write sandbox unavailable: %s. Commands run without OS write confinement.\n", report.Reason)
		}
	}
	switch serve(ctx, cfg, runnerHeartbeat) {
	case 4401:
		cfg.Token = ""
		if err := saveConfig(filename, cfg); err != nil {
			return err
		}
		return fmt.Errorf("the Server revoked this Runner's token. To connect again, run prism-runner connect --server %s", cfg.Server)
	case 4409:
		fmt.Fprintln(os.Stderr, "This Runner connected again from another process; this one exits.")
	}
	return nil
}

func detectPlatform() (string, string, error) {
	var data []byte
	if runtime.GOOS == "linux" {
		data, _ = os.ReadFile("/proc/version")
	}
	return platformDescription(runtime.GOOS, string(data))
}

func platformDescription(platform, procVersion string) (string, string, error) {
	switch platform {
	case "windows":
		return "windows", "powershell", nil
	case "darwin":
		return "macos", "bash", nil
	case "linux":
		if strings.Contains(strings.ToLower(procVersion), "microsoft") {
			return "wsl", "bash", nil
		}
		return "linux", "bash", nil
	default:
		return "", "", fmt.Errorf("unsupported platform %s", platform)
	}
}

func validLevel(s string) bool {
	return s == "read-only" || s == "root-write" || s == "full-access"
}

func loadConfig(filename string) (config, error) {
	var cfg config
	data, err := os.ReadFile(filename)
	if errors.Is(err, os.ErrNotExist) {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	if json.Unmarshal(data, &cfg) != nil || cfg.Root == "" || !validLevel(cfg.Level) ||
		cfg.Name == "" || len(utf16.Encode([]rune(cfg.Name))) > 64 ||
		!filepath.IsAbs(cfg.Root) || (cfg.Shell != "bash" && cfg.Shell != "powershell") {
		return config{}, fmt.Errorf("%s is not a valid Runner config; run with --reset", filename)
	}
	environment, shell, err := detectPlatform()
	if err != nil || cfg.Shell != shell || cfg.Environment != environment {
		return config{}, errors.New("Runner config belongs to a different environment; run with --reset")
	}
	for i, path := range cfg.WritableDirs {
		if !filepath.IsAbs(path) {
			return config{}, fmt.Errorf("writableDirs entry %q must be an absolute directory", path)
		}
		real, err := directory(path)
		if err != nil {
			return config{}, fmt.Errorf("invalid writableDirs entry %q: %w", path, err)
		}
		cfg.WritableDirs[i] = real
	}
	return cfg, nil
}

func saveConfig(filename string, cfg config) error {
	dir := filepath.Dir(filename)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	file, err := os.CreateTemp(dir, ".config-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	encoder := json.NewEncoder(file)
	encoder.SetIndent("", "  ")
	err = encoder.Encode(cfg)
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(file.Name(), filename)
}

func normalizeServer(input string) (string, error) {
	u, err := url.Parse(input)
	if err != nil || u.Hostname() == "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil {
		return "", errors.New("--server must be an HTTP or HTTPS URL")
	}
	if !strings.HasSuffix(u.Path, "/") {
		u.Path += "/"
	}
	u.RawQuery, u.Fragment, u.RawFragment, u.RawPath = "", "", "", ""
	u.ForceQuery = false
	return u.String(), nil
}

func directory(input string) (string, error) {
	abs, err := filepath.Abs(input)
	if err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", err
	}
	info, err := os.Stat(real)
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", fmt.Errorf("%s is not a directory", input)
	}
	return real, nil
}

func promptScope(s *scope, home string, input *bufio.Reader) error {
	if s.Root == "" {
		s.Root, _ = os.Getwd()
	}
	if s.Level == "" {
		s.Level = "root-write"
	}
	ask := func(prompt, fallback string) (string, error) {
		fmt.Printf("%s [%s]: ", prompt, fallback)
		value, err := input.ReadString('\n')
		if err != nil && value == "" {
			return "", errors.New("input ended before setup finished")
		}
		value = strings.TrimSpace(value)
		if value == "" {
			value = fallback
		}
		return value, nil
	}
	for {
		value, err := ask("Root directory", s.Root)
		if err != nil {
			return err
		}
		if value == "~" {
			value = home
		} else if strings.HasPrefix(value, "~/") {
			value = filepath.Join(home, value[2:])
		}
		root, err := directory(value)
		if err == nil {
			s.Root = root
			break
		}
		fmt.Println(err)
	}
	fmt.Println("Level (root-write uses OS command write confinement where supported): read-only, root-write, full-access")
	for {
		level, err := ask("Level", s.Level)
		if err != nil {
			return err
		}
		if validLevel(level) {
			s.Level = level
			return nil
		}
		fmt.Println("Enter read-only, root-write or full-access.")
	}
}

var deviceClient = &http.Client{
	Timeout:       15 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func post(ctx context.Context, endpoint string, body any, schema string, out any) error {
	payload, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", endpoint, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := deviceClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("%s returned HTTP %d", endpoint, res.StatusCode)
	}
	const responseLimit = 65536
	data, err := io.ReadAll(io.LimitReader(res.Body, responseLimit+1))
	if err != nil {
		return err
	}
	if len(data) > responseLimit {
		return errors.New("device authorization response is too large")
	}
	return decodeServerMessage(data, schema, out)
}

func bind(ctx context.Context, cfg *config) error {
	var code struct {
		DeviceCode       string
		UserCode         string
		VerificationURL  string
		IntervalSeconds  int
		ExpiresInSeconds int
	}
	if err := post(ctx, cfg.Server+"runner/device", map[string]any{"runner": cfg.description}, "deviceStart", &code); err != nil {
		return err
	}
	link, err := url.Parse(code.VerificationURL)
	if err != nil || link.Hostname() == "" || (link.Scheme != "http" && link.Scheme != "https") ||
		code.ExpiresInSeconds > 86400 || code.IntervalSeconds > code.ExpiresInSeconds {
		return errors.New("invalid device authorization response")
	}
	fmt.Printf("To connect this Runner, open %s\nand enter the code %s\n", link, code.UserCode)
	deadline, cancel := context.WithTimeout(ctx, time.Duration(code.ExpiresInSeconds)*time.Second)
	defer cancel()
	ticker := time.NewTicker(time.Duration(code.IntervalSeconds) * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-deadline.Done():
			return errors.New("the code expired before anyone confirmed it; run the command again")
		case <-ticker.C:
			var reply struct{ Status, RunnerID, Token string }
			if err := post(deadline, cfg.Server+"runner/device/token", map[string]string{"deviceCode": code.DeviceCode}, "deviceToken", &reply); err != nil {
				return err
			}
			switch reply.Status {
			case "pending":
			case "approved":
				cfg.RunnerID, cfg.Token = reply.RunnerID, reply.Token
				return nil
			case "expired":
				return errors.New("the code expired before anyone confirmed it; run the command again")
			default:
				return errors.New("invalid device token status")
			}
		}
	}
}
