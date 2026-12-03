package main

import (
	"os"
	"os/exec"
	"strconv"
	"syscall"
)

func configureProcess(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}

func killProcessTree(process *os.Process) error {
	if process == nil {
		return os.ErrProcessDone
	}
	kill := exec.Command("taskkill.exe", "/PID", strconv.Itoa(process.Pid), "/T", "/F")
	configureProcess(kill)
	if err := kill.Run(); err != nil {
		return process.Kill()
	}
	return nil
}

func exitCode(state *os.ProcessState) int { return state.ExitCode() }
