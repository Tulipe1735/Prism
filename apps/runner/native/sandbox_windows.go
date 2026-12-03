package main

import (
	"context"
	"errors"
	"os/exec"
)

func probeSandbox(context.Context) (string, error) {
	return "", errors.New("command write confinement is not supported on Windows")
}

func sandboxCommand(_ context.Context, _ commandSandbox, _ string, _ []string) *exec.Cmd {
	panic("command sandbox unexpectedly active on Windows")
}

func runSandboxHelper(_ []string) error {
	return errors.New("the Landlock helper is only available on Linux")
}
