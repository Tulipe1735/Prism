package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const outputLimit = 50000

type outputTail struct {
	mu    sync.Mutex
	text  []rune
	total int
}

type outputWriter struct {
	tail    *outputTail
	pending []byte
	send    func(string)
}

func (w *outputWriter) Write(p []byte) (int, error) {
	data := append(w.pending, p...)
	end := len(data)
	for start := end - 1; start >= 0 && start >= end-4; start-- {
		if utf8.RuneStart(data[start]) {
			if !utf8.FullRune(data[start:]) {
				end = start
			}
			break
		}
	}
	w.push(strings.ToValidUTF8(string(data[:end]), "\uFFFD"))
	w.pending = append(w.pending[:0], data[end:]...)
	return len(p), nil
}

func (w *outputWriter) push(chunk string) {
	if chunk == "" {
		return
	}
	w.tail.mu.Lock()
	defer w.tail.mu.Unlock()
	runes := []rune(chunk)
	w.tail.total += len(runes)
	w.tail.text = append(w.tail.text, runes...)
	if len(w.tail.text) > 2*outputLimit {
		w.tail.text = append(w.tail.text[:0], w.tail.text[len(w.tail.text)-outputLimit:]...)
	}
	w.send(chunk)
}

func runCommand(parent context.Context, shell, cwd string, args *toolArgs, send func(string, string), sandbox commandSandbox) result {
	info, err := os.Stat(cwd)
	if err != nil || !info.IsDir() {
		return failure(fmt.Errorf("cwd is not a directory: %s", cwd))
	}
	timeout := 120000
	if args.TimeoutMS != nil {
		timeout = *args.TimeoutMS
	}
	ctx, cancel := context.WithTimeout(parent, time.Duration(timeout)*time.Millisecond)
	defer cancel()
	var cmd *exec.Cmd
	if shell == "bash" {
		cmd = exec.CommandContext(ctx, "bash", "-c", args.Command)
	} else {
		pwsh, err := exec.LookPath("pwsh")
		if err != nil {
			pwsh = "powershell.exe"
		}
		prelude := "$ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding"
		cmd = exec.CommandContext(ctx, pwsh, "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", prelude+"\n"+args.Command)
	}
	if sandbox.active() && cmd.Err == nil {
		cmd = sandboxCommand(ctx, sandbox, cmd.Path, cmd.Args[1:])
	}
	cmd.Dir = cwd
	configureProcess(cmd)
	cmd.Cancel = func() error { return killProcessTree(cmd.Process) }
	cmd.WaitDelay = 500 * time.Millisecond
	tail := &outputTail{}
	stdout := &outputWriter{tail: tail, send: func(chunk string) { send("stdout", chunk) }}
	stderr := &outputWriter{tail: tail, send: func(chunk string) { send("stderr", chunk) }}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	err = cmd.Run()
	stdout.push(strings.ToValidUTF8(string(stdout.pending), "\uFFFD"))
	stderr.push(strings.ToValidUTF8(string(stderr.pending), "\uFFFD"))
	text := string(tail.text)
	if tail.total > outputLimit {
		text = fmt.Sprintf("[output truncated: showing the last %d of %d characters]\n%s", outputLimit, tail.total, string(tail.text[len(tail.text)-outputLimit:]))
	}
	if ctx.Err() != nil {
		outcome := "cancelled"
		if parent.Err() == nil {
			outcome = "timeout"
		}
		return result{"outcome": outcome, "text": text}
	}
	if err != nil && !errors.Is(err, exec.ErrWaitDelay) {
		var exit *exec.ExitError
		if !errors.As(err, &exit) {
			return failure(err)
		}
	}
	return result{"outcome": "ok", "text": text, "exitCode": exitCode(cmd.ProcessState)}
}
