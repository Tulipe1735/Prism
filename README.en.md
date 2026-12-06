# Prism

English | [简体中文](README.md)

**Prism is being rewritten as a multi-user web agent service.**

Open Prism in a phone or desktop browser. The agent runs on the Server and, through
Runners you connect on your own machine, executes commands and file operations in
Windows PowerShell or WSL bash. Capabilities come from built-in tools, MCP and skills.

The web rewrite is available as an
[M1 preview](https://github.com/Tulipe1735/Prism/releases/tag/web-m1-preview.1). See the
[rewrite plan](docs/rewrite-plan.md) (Chinese) for goals and milestones,
[ADRs](docs/adr/) for decisions, and [GLOSSARY.md](GLOSSARY.md) for terms.

To run the workbench from source and connect Windows and WSL Runners, see the
[M1 acceptance guide](docs/guide/m1-preview.md) (Chinese).

For the previous Windows desktop workbench, use
[v0.6.1](https://github.com/Tulipe1735/Prism/releases/tag/v0.6.1); it no longer receives
updates.

## Connect Runners automatically at Windows sign-in

First run `prism-runner connect` once in Windows PowerShell and once in WSL to confirm
the device codes and choose each root directory and level. The Windows Runner's level
must not be read-only. With both Runners online and a model configured in the workbench,
send the agent this prompt:

```text
Set up my Prism Runners to connect in the background whenever I sign in to Windows.

Rules:
- Run every command with run_command on the Windows PowerShell Runner. Do not use the WSL Runner, and do not use write_file: the target files are outside the root directory.
- Do not run autostart.ps1 below and do not start another prism-runner process. When the same Runner connects again, the current process exits and the running command is cut off.
- If there is no WSL Runner, skip the WSL steps and leave out the Start-Process line of autostart.ps1.

Steps:
1. Use wsl.exe -l -q and the list of online Runners to find the distribution the WSL Runner runs in; call it <distro> below.
2. Copy the running Runner programs to a fixed location, because the npx cache can be cleaned:
   New-Item -ItemType Directory -Force "$HOME\.prism-runner\bin" | Out-Null
   Copy-Item (Get-Process prism-runner | Select-Object -First 1).Path "$HOME\.prism-runner\bin\prism-runner.exe"
   wsl.exe -d <distro> -e sh -c 'mkdir -p ~/.prism-runner/bin && cp $(readlink /proc/$(pgrep -xo prism-runner)/exe) ~/.prism-runner/bin/prism-runner'
3. With a single-quoted here-string (@' … '@), write these three lines to $HOME\.prism-runner\autostart.ps1. Replace only <distro>; keep $HOME and the other variables as written:
   $dir = Join-Path $HOME '.prism-runner'
   Start-Process wsl.exe -WindowStyle Hidden -ArgumentList '-d <distro> -e sh -c "exec $HOME/.prism-runner/bin/prism-runner connect >>$HOME/.prism-runner/runner.log 2>&1"'
   & "$dir\bin\prism-runner.exe" connect *>> "$dir\runner.log"
4. Under HKCU:\Software\Microsoft\Windows\CurrentVersion\Run, set the string value PrismRunner to:
   powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "<full path of autostart.ps1>"
5. Read back both programs, autostart.ps1 and the registry value to confirm they exist and are correct. Then tell me to close both Runner terminals, sign out of Windows and back in, and check that both Runners are online in the workbench.
```

- These commands write outside the root directory, so each one asks for approval. Check
  each command before you approve it.
- A PowerShell window flashes briefly at sign-in. Logs go to
  `~/.prism-runner/runner.log` in Windows and in WSL.
- When its token is revoked, the background Runner exits. Bind it again with
  `prism-runner connect`, then sign out and back in.
- Before updating the Runner, stop the background Runners; send the prompt again after
  the update.

To stop the Runners and turn automatic connection off, run this in PowerShell (replace
`Ubuntu` with your distribution):

```powershell
Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name PrismRunner
Stop-Process -Name prism-runner
wsl.exe -d Ubuntu -e pkill -x prism-runner
```

## Security

A Runner executes commands sent by the agent on your machine. With `root-write` on
supported Linux, WSL and macOS systems, the OS confines direct command writes to the
root directory and allowed locations. Commands retain read access outside the root and
can still delegate writes to local services. Windows and environments where the sandbox
is unavailable run commands without OS write confinement. High-risk command detection is
a guardrail against mistakes. Connect Runners only to a Prism Server you trust. See the
[Runner command sandbox guide](docs/guide/runner-sandbox.md) (Chinese). A browser
configured as a Runner-local MCP server runs outside the sandbox, and one that takes
over your signed-in Chrome can act on every site you are signed in to; see the
[Runner browser guide](docs/guide/runner-browser.md) (Chinese). Desktop control
configured as a Runner-local MCP server also runs outside the sandbox, can start any
program and reads window contents on your desktop; see the
[Runner desktop guide](docs/guide/runner-desktop.md) (Chinese).

Runners send discovered CLI-Anything commands, their paths, and the text of packaged
`SKILL.md` files to the Server. The CLIs and the upstream applications they launch
follow the `run_command` approval rules and command sandbox. See the
[Runner CLI-Anything guide](docs/guide/runner-cli-anything.md) (Chinese).

## License

MIT License.
