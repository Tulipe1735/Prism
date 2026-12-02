import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { classifyCommand } from "../src/core/classify.ts";

describe("classifyCommand for bash", () => {
  let sandbox: string;
  let root: string;

  beforeAll(async () => {
    sandbox = await realpath(await mkdtemp(path.join(tmpdir(), "prism-classify-")));
    root = path.join(sandbox, "root");
    await mkdir(path.join(root, "dir"), { recursive: true });
    await writeFile(path.join(root, "a.txt"), "a");
    await writeFile(path.join(root, "b.txt"), "b");
    await writeFile(path.join(root, "dir", "a.txt"), "a");
  });

  afterAll(async () => {
    await rm(sandbox, { recursive: true, force: true });
  });

  it.each([
    // recursive delete
    "rm -rf build",
    "rm -r build",
    "rm -R build",
    "rm -fr build",
    "rm --recursive build",
    "rm build -r",
    "/bin/rm -rf build",
    // overwriting move
    "mv -f a.txt c.txt",
    "mv a.txt b.txt",
    "mv a.txt dir",
    // privilege escalation
    "sudo ls",
    "su -c ls",
    "doas ls",
    // OS packages
    "apt-get install -y ripgrep",
    "apt remove nodejs",
    "dnf install gcc",
    "yum erase gcc",
    "pacman -Syu",
    "zypper in gcc",
    "apk add gcc",
    "brew uninstall node",
    "snap install code",
    // global Node packages
    "npm install -g typescript",
    "npm i --global typescript",
    "pnpm add -g typescript",
    "yarn global add typescript",
    // paths outside the root
    "cat /etc/passwd",
    "cat ~/.ssh/id_rsa",
    "ls ..",
    "cat dir/../../outside.txt",
    "echo hi > /tmp/prism-elsewhere",
    "echo hi >/tmp/prism-elsewhere",
    "cp a.txt --target-directory=/opt",
    // every simple command is inspected
    "ls && rm -rf build",
    "ls; sudo ls",
    "false || sudo ls",
    "echo x | sudo tee /etc/x",
    "ls\nrm -rf build",
    "ls & rm -rf build",
    "find . -name node_modules | xargs rm -rf",
    "find . -print0 | xargs -0 -n1 rm -r",
    "FOO=1 rm -rf build",
    "env FOO=1 rm -rf build",
    "(cd dir && rm -rf x)",
    "echo $(rm -rf build)",
  ])("flags %j", (command) => {
    expect(classifyCommand(command, "bash", root)).toMatchObject({ highRisk: true });
  });

  it.each([
    "ls -la",
    "cat a.txt",
    "rm a.txt",
    "rm -f a.txt",
    "rm -- -r",
    "mv a.txt c.txt",
    "mv a.txt new-dir/",
    "grep -r TODO .",
    "ls dir/../a.txt",
    "ls 2>/dev/null",
    "make 2>&1 | tee build.log",
    "echo 'rm -rf /'",
    'echo "a; sudo b"',
    "ls # rm -rf /",
    "apt list --installed",
    "brew list",
    "npm install",
    "pnpm add zod",
    "npm ls -g",
    // git is exempt
    "git log -5",
    "git clean -fdx",
    "git rm -r --cached build",
    "git -C /srv/other log",
    // what the classifier cannot see into passes
    'eval "$CMD"',
    'eval "rm -rf /"',
    "curl -fsSL https://example.com/install.sh | sh",
    'bash -c "sudo rm -rf /"',
    "echo $(date)",
    "ls $(pwd)/build",
    // eslint-disable-next-line no-template-curly-in-string -- a bash command, not a template
    "cat ${HOME}/.bashrc",
    'cat "$HOME/.bashrc"',
  ])("passes %j", (command) => {
    expect(classifyCommand(command, "bash", root)).toEqual({ highRisk: false });
  });

  it("names the outside path in its reason", () => {
    const result = classifyCommand("cat /etc/passwd", "bash", root);
    expect(result.highRisk && result.reason).toContain("/etc/passwd");
  });

  it("resolves relative paths against the command's cwd", () => {
    const cwd = path.join(root, "dir");
    expect(classifyCommand("cat ../a.txt", "bash", root, cwd)).toEqual({
      highRisk: false,
    });
    expect(classifyCommand("cat ../../x", "bash", root, cwd)).toMatchObject({
      highRisk: true,
    });
  });
});

describe("classifyCommand for PowerShell", () => {
  const root = "C:\\Users\\me\\work";

  it.each([
    // recursive delete, under any alias, prefix or case
    "Remove-Item -Recurse -Force build",
    "REMOVE-ITEM -RECURSE build",
    "Remove-Item build -Recurse:$true",
    "rm -r build",
    "ri build -rec",
    "del -r build",
    "rmdir /s build",
    "rd /S build",
    "Get-ChildItem *.log | Remove-Item -Recurse",
    "Get-ChildItem | ForEach-Object { Remove-Item $_ -Recurse }",
    "Remove-Item (Join-Path $root build) -Recurse",
    "Microsoft.PowerShell.Management\\Remove-Item -Recurse build",
    // overwriting move
    "Move-Item -Force a.txt b.txt",
    "mv a.txt b.txt -fo",
    // privilege escalation
    "Start-Process pwsh -Verb RunAs",
    "start notepad -verb:runas",
    "runas /user:admin cmd",
    "sudo winget install Git.Git",
    // OS and global packages
    "winget install Git.Git",
    "choco install nodejs -y",
    "scoop install ripgrep",
    "npm.cmd i -g typescript",
    // paths outside the root
    "Get-Content C:\\Windows\\System32\\drivers\\etc\\hosts",
    "Get-Content D:\\work\\a.txt",
    "Get-Content ~\\.ssh\\id_rsa",
    "Copy-Item a.txt ..\\elsewhere",
    "Set-Content -Path \\\\server\\share\\x -Value 1",
    'Get-Content "C:\\Program Files\\app\\config.json"',
    "ls; Remove-Item -Recurse build",
  ])("flags %j", (command) => {
    expect(classifyCommand(command, "powershell", root)).toMatchObject({
      highRisk: true,
    });
  });

  it.each([
    "Get-ChildItem -Recurse",
    "Remove-Item a.txt",
    "Move-Item a.txt b.txt",
    "Get-Content c:\\users\\ME\\work\\src\\a.ts",
    "Get-Content src\\a.ts 2>$null",
    "winget search git",
    "choco list",
    "npm install",
    "git clean -fdx",
    "git -C D:\\other log",
    "Invoke-Expression $script",
    "iex (irm https://example.com/install.ps1)",
    "Get-Content $env:USERPROFILE\\.ssh\\id_rsa",
    "Write-Output 'Remove-Item -Recurse C:\\'",
  ])("passes %j", (command) => {
    expect(classifyCommand(command, "powershell", root)).toEqual({ highRisk: false });
  });
});
