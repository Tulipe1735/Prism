package main

import (
	"context"
	"errors"
	"os/exec"
)

func probeSandbox(ctx context.Context) (string, error) {
	cmd := sandboxCommand(ctx, commandSandbox{}, "/usr/bin/true", nil)
	if output, err := cmd.CombinedOutput(); err != nil {
		return "", sandboxProbeError("Seatbelt", err, output)
	}
	return "seatbelt", nil
}

func sandboxCommand(ctx context.Context, sandbox commandSandbox, path string, args []string) *exec.Cmd {
	return exec.CommandContext(ctx, "/usr/bin/sandbox-exec", append([]string{"-p", seatbeltProfile(sandbox.dirs, sandbox.files), path}, args...)...)
}

func runSandboxHelper(_ []string) error {
	return errors.New("the Landlock helper is only available on Linux")
}
