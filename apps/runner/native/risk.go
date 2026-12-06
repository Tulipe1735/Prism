package main

import (
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

type words struct {
	args    []string
	word    []rune
	started bool
}

func (w *words) endWord() {
	if w.started {
		w.args = append(w.args, string(w.word))
	}
	w.word = nil
	w.started = false
}

// Tokenize simple commands while retaining the surrounding word at nested expressions.
func simpleCommands(text, shell string) [][]string {
	escape := '\\'
	if shell == "powershell" {
		escape = '`'
	}
	var commands [][]string
	var stack []words
	var current words
	var quote rune
	end := func() {
		current.endWord()
		if len(current.args) > 0 {
			commands = append(commands, current.args)
		}
		current.args = nil
	}
	add := func(r rune) { current.word = append(current.word, r); current.started = true }
	chars := []rune(text)
	for i := 0; i < len(chars); i++ {
		char := chars[i]
		var next rune
		if i+1 < len(chars) {
			next = chars[i+1]
		}
		if quote != 0 {
			if char == quote {
				quote = 0
				continue
			}
			if char == escape && quote == '"' && next != 0 && (shell == "powershell" || strings.ContainsRune("$`\"\\\n", next)) {
				i++
				add(next)
			} else {
				add(char)
			}
			continue
		}
		if char == escape && next != 0 {
			i++
			if next != '\n' {
				add(next)
			}
			continue
		}
		switch {
		case char == '\'' || char == '"':
			quote = char
			current.started = true
		case char == '#' && !current.started:
			for i+1 < len(chars) && chars[i+1] != '\n' {
				i++
			}
		case strings.ContainsRune(" \t\r", char):
			current.endWord()
		case char == '&' && (next == '>' || len(current.word) > 0 && strings.ContainsRune("<>", current.word[len(current.word)-1])):
			add(char)
		case strings.ContainsRune("\n;|&", char):
			end()
		case char == '(' || char == '{':
			stack = append(stack, current)
			current = words{}
		case (char == ')' || char == '}') && len(stack) > 0:
			end()
			current = stack[len(stack)-1]
			stack = stack[:len(stack)-1]
		default:
			add(char)
		}
	}
	end()
	for len(stack) > 0 {
		current = stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		end()
	}
	return commands
}

var (
	assignment     = regexp.MustCompile(`(?i)^[a-z_]\w*=`)
	shortFlag      = regexp.MustCompile(`(?i)^-[a-z]+$`)
	pacmanFlag     = regexp.MustCompile(`^-[SRU]`)
	redirectPrefix = regexp.MustCompile(`^(?:\d*|&)(?:>>?|<)&?`)
	winPath        = regexp.MustCompile(`(?i)^(?:[a-z]:[\\/]|\\\\)`)
	winVolume      = regexp.MustCompile(`(?i)^(?:[a-z]:|//[^/]+/[^/]+)`)
)

func commandName(word, shell string) string {
	parts := strings.FieldsFunc(word, func(r rune) bool { return r == '/' || r == '\\' })
	if len(parts) == 0 {
		return word
	}
	name := parts[len(parts)-1]
	if shell == "powershell" {
		name = strings.ToLower(name)
		switch ext := filepath.Ext(name); ext {
		case ".exe", ".cmd", ".bat", ".ps1":
			name = strings.TrimSuffix(name, ext)
		}
	}
	return name
}

func commandRisk(command, shell, root, cwd string) string {
	for _, group := range simpleCommands(command, shell) {
		wrapped := false
		for len(group) > 0 {
			word := group[0]
			if assignment.MatchString(word) || wrapped && strings.HasPrefix(word, "-") {
				group = group[1:]
				continue
			}
			switch commandName(word, shell) {
			case "command", "env", "exec", "nohup", "time", "xargs":
				wrapped = true
				group = group[1:]
				continue
			}
			break
		}
		if len(group) == 0 {
			continue
		}
		name, args := commandName(group[0], shell), group[1:]
		if name == "git" {
			continue
		}
		if risk := pythonInstallRisk(group[0], name, args, shell, root, cwd); risk != "" {
			return risk
		}
		if risk := commandRule(name, args, shell, cwd); risk != "" {
			return risk
		}
		for _, arg := range args {
			word := redirectPrefix.ReplaceAllString(arg, "")
			if word == arg && strings.HasPrefix(arg, "-") {
				if _, value, ok := strings.Cut(arg, "="); ok {
					word = value
				}
			}
			switch word {
			case "/dev/null", "/dev/stdin", "/dev/stdout", "/dev/stderr", "/dev/tty":
				continue
			}
			parent := slices.Contains(strings.FieldsFunc(word, func(r rune) bool { return r == '/' || r == '\\' }), "..")
			home := word == "~" || strings.HasPrefix(word, "~/") || strings.HasPrefix(word, `~\`)
			absolute := strings.HasPrefix(word, "/")
			if shell == "powershell" {
				absolute = winPath.MatchString(word)
			}
			if (parent || home || absolute) && !commandPathWithin(shell, root, cwd, word) {
				return "Path outside the root directory: " + word
			}
		}
	}
	return ""
}

func pythonInstallRisk(command, name string, args []string, shell, root, cwd string) string {
	installVerbs := []string{"install", "uninstall"}
	toolVerbs := []string{"install", "uninstall", "upgrade", "reinstall"}
	switch name {
	case "cli-hub":
		args = subcommandArgs(args)
		if len(args) == 0 {
			return ""
		}
		if slices.Contains([]string{"install", "update", "uninstall"}, args[0]) ||
			args[0] == "matrix" && firstSubcommand(args[1:]) == "install" {
			return "CLI-Anything install or removal"
		}
		return ""
	case "pipx":
		if slices.Contains(toolVerbs, firstSubcommand(args)) {
			return "Python tool install or removal"
		}
		return ""
	case "uv":
		options := []string{"--cache-dir", "--color", "--directory", "--project", "--config-file", "--allow-insecure-host", "--python-preference"}
		args = subcommandArgs(args, options...)
		if len(args) == 0 {
			return ""
		}
		switch args[0] {
		case "tool":
			if slices.Contains(toolVerbs, firstSubcommand(args[1:], options...)) {
				return "Python tool install or removal"
			}
			return ""
		case "pip":
			args = subcommandArgs(args[1:], options...)
		default:
			return ""
		}
	case "py", "python", "python3":
		args = pipModuleArgs(args)
	case "pip", "pip3":
	default:
		return ""
	}
	verb := firstSubcommand(args, "--python", "--log", "--keyring-provider", "--proxy", "--retries", "--resume-retries", "--timeout", "--exists-action", "--trusted-host", "--cert", "--client-cert", "--cache-dir", "--use-feature", "--use-deprecated")
	if !slices.Contains(installVerbs, verb) {
		return ""
	}
	explicit := strings.ContainsRune(command, '/')
	if shell == "powershell" {
		explicit = strings.ContainsAny(command, `/\`) && (!winVolume.MatchString(command) || winPath.MatchString(command))
	}
	if explicit && commandPathWithin(shell, root, cwd, command) {
		return ""
	}
	return "Python package install or removal"
}

func pipModuleArgs(args []string) []string {
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "-m" && i+1 < len(args) && args[i+1] == "pip":
			return args[i+2:]
		case arg == "-mpip":
			return args[i+1:]
		case arg == "-W" || arg == "-X":
			i++
		case arg == "-m" || arg == "-c" || strings.HasPrefix(arg, "-c") || arg == "-" || arg == "--" || !strings.HasPrefix(arg, "-"):
			return nil
		}
	}
	return nil
}

func firstSubcommand(args []string, optionsWithValue ...string) string {
	args = subcommandArgs(args, optionsWithValue...)
	if len(args) == 0 {
		return ""
	}
	return args[0]
}

func subcommandArgs(args []string, optionsWithValue ...string) []string {
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch arg {
		case "-h", "--help", "-V", "--version":
			return nil
		case "--":
			return args[i+1:]
		}
		if !strings.HasPrefix(arg, "-") {
			return args[i:]
		}
		if slices.Contains(optionsWithValue, arg) {
			i++
		}
	}
	return nil
}

func commandPathWithin(shell, root, cwd, word string) bool {
	if shell != "powershell" || !winPath.MatchString(root) {
		return within(root, commandPath(cwd, word))
	}
	// PowerShell paths use case-insensitive drive and share names.
	normalize := func(s string) string { return strings.ToLower(strings.ReplaceAll(s, `\`, "/")) }
	root, cwd, word = normalize(root), normalize(cwd), normalize(word)
	if word == "~" || strings.HasPrefix(word, "~/") {
		home, _ := os.UserHomeDir()
		word = normalize(home) + word[1:]
	}
	volume := winVolume.FindString(cwd)
	switch {
	case winVolume.MatchString(word):
		volume = winVolume.FindString(word)
		word = strings.TrimPrefix(word, volume)
	case !strings.HasPrefix(word, "/"):
		word = path.Join(strings.TrimPrefix(cwd, volume), word)
	}
	target := volume + path.Join("/", word)
	rootVolume := winVolume.FindString(root)
	root = rootVolume + path.Join("/", strings.TrimPrefix(root, rootVolume))
	return target == root || strings.HasPrefix(target, strings.TrimSuffix(root, "/")+"/")
}

func commandPath(cwd, word string) string {
	if word == "~" || strings.HasPrefix(word, "~/") || strings.HasPrefix(word, `~\`) {
		home, _ := os.UserHomeDir()
		return filepath.Join(home, strings.TrimLeft(word[1:], `/\`))
	}
	if filepath.IsAbs(word) {
		return filepath.Clean(word)
	}
	return filepath.Join(cwd, word)
}

func commandRule(name string, args []string, shell, cwd string) string {
	switch name {
	case "sudo", "doas", "su", "runas":
		return "Privilege escalation"
	case "apk", "apt", "apt-get", "brew", "choco", "dnf", "scoop", "snap", "winget", "yum", "zypper":
		for _, arg := range args {
			switch strings.ToLower(arg) {
			case "add", "autoremove", "del", "dist-upgrade", "erase", "full-upgrade", "in", "install", "purge", "refresh", "reinstall", "remove", "rm", "uninstall", "upgrade":
				return "OS package install or removal"
			}
		}
	case "pacman":
		for _, arg := range args {
			if pacmanFlag.MatchString(arg) || slices.Contains([]string{"--sync", "--remove", "--upgrade"}, arg) {
				return "OS package install or removal"
			}
		}
	case "npm", "pnpm":
		var global, verb bool
		for _, arg := range args {
			switch arg {
			case "-g", "--global", "--location=global":
				global = true
			case "add", "i", "in", "install", "link", "ln", "r", "remove", "rm", "un", "uninstall", "up", "update", "upgrade":
				verb = true
			}
		}
		if global && verb {
			return "Global package install or removal"
		}
	case "yarn":
		if len(args) >= 2 && args[0] == "global" && slices.Contains([]string{"add", "remove", "upgrade"}, args[1]) {
			return "Global package install or removal"
		}
	}
	if shell == "bash" {
		switch name {
		case "rm":
			if flagPresent(args, "rR", "--recursive") {
				return "Recursive delete"
			}
		case "mv":
			if flagPresent(args, "f", "--force") {
				return "Forced move"
			}
			var operands []string
			for _, arg := range args {
				if !strings.HasPrefix(arg, "-") {
					operands = append(operands, arg)
				}
			}
			if len(operands) > 1 && overwrites(cwd, operands[len(operands)-1], operands[:len(operands)-1]) {
				return "Move onto an existing destination"
			}
		}
		return ""
	}
	switch name {
	case "del", "erase", "rd", "remove-item", "ri", "rm", "rmdir":
		for _, arg := range args {
			if parameter(arg, "-recurse", 2) || strings.EqualFold(arg, "/s") {
				return "Recursive delete"
			}
		}
	case "mi", "move", "move-item", "mv":
		var sources, positional []string
		var dest string
		for i := 0; i < len(args); i++ {
			arg := args[i]
			if parameter(arg, "-force", 3) {
				return "Forced move"
			}
			if !strings.HasPrefix(arg, "-") {
				positional = append(positional, arg)
				continue
			}
			isDest := parameter(arg, "-destination", 2)
			if !isDest && !parameter(arg, "-path", 2) && !parameter(arg, "-literalpath", 2) {
				continue
			}
			_, value, ok := strings.Cut(arg, ":")
			if !ok && i+1 < len(args) {
				i++
				value = args[i]
			}
			if isDest {
				dest = value
			} else {
				sources = append(sources, value)
			}
		}
		if len(sources) == 0 && len(positional) > 0 {
			sources = append(sources, positional[0])
			positional = positional[1:]
		}
		if dest == "" && len(positional) > 0 {
			dest = positional[0]
		}
		if dest != "" && len(sources) > 0 && overwrites(cwd, dest, sources) {
			return "Move onto an existing destination"
		}
	case "saps", "start", "start-process":
		for i, arg := range args {
			if strings.EqualFold(arg, "-verb:runas") || strings.EqualFold(arg, "-verb") && i+1 < len(args) && strings.EqualFold(args[i+1], "runas") {
				return "Privilege escalation"
			}
		}
	}
	return ""
}

func flagPresent(args []string, letters, long string) bool {
	for _, arg := range args {
		if arg == "--" {
			break
		}
		if arg == long || shortFlag.MatchString(arg) && strings.ContainsAny(arg, letters) {
			return true
		}
	}
	return false
}

func parameter(arg, name string, minLength int) bool {
	p, _, _ := strings.Cut(strings.ToLower(arg), ":")
	return len(p) >= minLength && strings.HasPrefix(name, p)
}

func overwrites(cwd, dest string, sources []string) bool {
	target := commandPath(cwd, dest)
	info, err := os.Stat(target)
	if err != nil {
		return false
	}
	if !info.IsDir() {
		return true
	}
	for _, source := range sources {
		if _, err := os.Stat(filepath.Join(target, filepath.Base(source))); err == nil {
			return true
		}
	}
	return false
}
