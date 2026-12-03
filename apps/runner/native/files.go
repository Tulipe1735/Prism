package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

func within(root, target string) bool {
	relative, err := filepath.Rel(root, target)
	return err == nil && filepath.IsLocal(relative)
}

func resolveTarget(root, input string) (string, error) {
	if !filepath.IsAbs(input) {
		if filepath.VolumeName(input) != "" {
			return "", errors.New("drive-relative paths are not supported")
		}
		input = filepath.Join(root, input)
	}
	return canonical(input, 0)
}

func canonical(input string, links int) (string, error) {
	if links > 40 {
		return "", errors.New("too many symbolic links")
	}
	real, err := filepath.EvalSymlinks(input)
	if err == nil || !errors.Is(err, os.ErrNotExist) {
		return real, err
	}
	if link, linkErr := os.Readlink(input); linkErr == nil {
		if !filepath.IsAbs(link) {
			link = filepath.Join(filepath.Dir(input), link)
		}
		return canonical(link, links+1)
	}
	parent := filepath.Dir(input)
	if parent == input {
		return "", err
	}
	resolved, err := canonical(parent, links)
	if err != nil {
		return "", err
	}
	return filepath.Join(resolved, filepath.Base(input)), nil
}

func dispatch(ctx context.Context, cfg config, mode string, frame serverFrame, approval <-chan bool, send sendFrame) result {
	call, args := frame.Call.Tool, frame.Call.Args
	input := args.Path
	if call == "run_command" {
		input = "."
		if args.Cwd != nil {
			input = *args.Cwd
		}
	}
	target, err := resolveTarget(cfg.Root, input)
	if err != nil {
		return failure(err)
	}
	inside := within(cfg.Root, target)
	if cfg.Level == "read-only" && call != "read_file" {
		return result{"outcome": "denied", "reason": "This Runner is read-only; " + call + " is not allowed."}
	}
	if cfg.Level != "full-access" && !inside {
		return result{"outcome": "denied", "reason": fmt.Sprintf("%s is outside the root directory %s.", target, cfg.Root)}
	}
	if inside && frame.KnownInstructions != nil {
		dir := target
		if call != "run_command" {
			dir = filepath.Dir(target)
		}
		files, err := newInstructions(cfg.Root, dir, frame.KnownInstructions)
		if err != nil {
			return failure(err)
		}
		if len(files) != 0 {
			return result{"outcome": "instructions", "files": files}
		}
	}
	if ctx.Err() != nil {
		return result{"outcome": "cancelled", "text": ""}
	}
	if call == "run_command" {
		if cfg.Level == "root-write" {
			reason := commandRisk(args.Command, cfg.Shell, cfg.Root, target)
			if mode == "ask" && reason == "" {
				reason = "Every command needs approval in ask mode."
			}
			if reason != "" {
				if stopped := requestApproval(ctx, frame.ID, reason, approval, send); stopped != nil {
					return stopped
				}
			}
		}
		return runCommand(ctx, cfg.Shell, target, args, func(stream, chunk string) {
			send(map[string]any{"type": "output", "id": frame.ID, "stream": stream, "chunk": chunk})
		}, cfg.sandbox)
	}

	var fsys fileAccess = unrestrictedFiles{}
	name := target
	if cfg.Level != "full-access" {
		root, err := os.OpenRoot(cfg.Root)
		if err != nil {
			return failure(err)
		}
		defer root.Close()
		fsys = root
		name, err = filepath.Rel(cfg.Root, target)
		if err != nil {
			return failure(err)
		}
	}
	return fileTool(fsys, name, target, call, args)
}

func requestApproval(ctx context.Context, id, reason string, approval <-chan bool, send sendFrame) result {
	send(map[string]any{"type": "approval_required", "id": id, "reason": reason})
	select {
	case <-ctx.Done():
		return result{"outcome": "cancelled", "text": ""}
	case allowed := <-approval:
		if !allowed {
			return result{"outcome": "refused"}
		}
		return nil
	}
}

type fileAccess interface {
	Open(string) (*os.File, error)
	OpenFile(string, int, os.FileMode) (*os.File, error)
	Mkdir(string, os.FileMode) error
	Stat(string) (os.FileInfo, error)
}

type unrestrictedFiles struct{}

func (unrestrictedFiles) Open(s string) (*os.File, error) { return os.Open(s) }
func (unrestrictedFiles) OpenFile(s string, f int, m os.FileMode) (*os.File, error) {
	return os.OpenFile(s, f, m)
}
func (unrestrictedFiles) Mkdir(s string, m os.FileMode) error { return os.Mkdir(s, m) }
func (unrestrictedFiles) Stat(s string) (os.FileInfo, error)  { return os.Stat(s) }

func mkdirs(fs fileAccess, name string) error {
	info, err := fs.Stat(name)
	if err == nil {
		if !info.IsDir() {
			return fmt.Errorf("not a directory: %s", name)
		}
		return nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	parent := filepath.Dir(name)
	if parent == name {
		return err
	}
	if err := mkdirs(fs, parent); err != nil {
		return err
	}
	err = fs.Mkdir(name, 0755)
	if errors.Is(err, os.ErrExist) {
		if info, statErr := fs.Stat(name); statErr == nil && info.IsDir() {
			return nil
		}
	}
	return err
}

func readRegular(fs fileAccess, name string) (*os.File, error) {
	info, err := fs.Stat(name)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("%s is not a regular file", name)
	}
	return fs.Open(name)
}

func fileTool(fs fileAccess, name, target, tool string, args *toolArgs) result {
	switch tool {
	case "read_file":
		file, err := readRegular(fs, name)
		if err != nil {
			return failure(err)
		}
		defer file.Close()
		offset, limit := int64(1), int64(2000)
		if args.Offset != nil {
			offset = *args.Offset
		}
		if args.Limit != nil {
			limit = *args.Limit
		}
		text, err := readLines(file, target, offset, limit)
		if err != nil {
			return failure(err)
		}
		return result{"outcome": "ok", "text": text}
	case "write_file":
		if err := mkdirs(fs, filepath.Dir(name)); err != nil {
			return failure(err)
		}
		if err := putFile(fs, name, *args.Content); err != nil {
			return failure(err)
		}
		return result{"outcome": "ok", "text": fmt.Sprintf("Wrote %d bytes to %s.", len(*args.Content), target)}
	case "edit_file":
		file, err := readRegular(fs, name)
		if err != nil {
			return failure(err)
		}
		b, err := io.ReadAll(file)
		file.Close()
		if err != nil {
			return failure(err)
		}
		old, replacement := args.OldText, *args.NewText
		if bytes.Contains(b, []byte("\r\n")) && !strings.ContainsRune(old, '\r') {
			old = strings.ReplaceAll(old, "\n", "\r\n")
			replacement = strings.ReplaceAll(replacement, "\n", "\r\n")
		}
		text := string(b)
		if count := strings.Count(text, old); count != 1 {
			return failure(fmt.Errorf("oldText must occur exactly once in %s; it occurs %d times", target, count))
		}
		if err := putFile(fs, name, strings.Replace(text, old, replacement, 1)); err != nil {
			return failure(err)
		}
		return result{"outcome": "ok", "text": fmt.Sprintf("Edited %s.", target)}
	}
	return failure(errors.New("unknown tool"))
}

func putFile(fs fileAccess, name, text string) error {
	if info, err := fs.Stat(name); err == nil && !info.Mode().IsRegular() {
		return fmt.Errorf("%s is not a regular file", name)
	}
	f, err := fs.OpenFile(name, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0666)
	if err != nil {
		return err
	}
	_, err = f.WriteString(text)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	return err
}

func readLines(file io.Reader, target string, offset, limit int64) (string, error) {
	reader := bufio.NewReaderSize(file, 8192)
	prefix, err := reader.Peek(8000)
	if err != nil && !errors.Is(err, io.EOF) {
		return "", err
	}
	if bytes.IndexByte(prefix, 0) >= 0 {
		return "", fmt.Errorf("%s is a binary file", target)
	}
	const characterLimit = 50000
	var output strings.Builder
	var lines, shown int64
	size := 0
	filled := false
	for {
		part, more, err := reader.ReadLine()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return "", err
		}
		lines++
		collect := lines >= offset && shown < limit && !filled
		var data bytes.Buffer
		for {
			if collect && data.Len() < 4*characterLimit {
				data.Write(part[:min(len(part), 4*characterLimit-data.Len())])
			}
			if !more {
				break
			}
			part, more, err = reader.ReadLine()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return "", err
			}
		}
		if !collect {
			continue
		}
		text := strings.ToValidUTF8(data.String(), "\uFFFD")
		units := utf16.Encode([]rune(text))
		if len(units) > characterLimit-size {
			filled = true
			if shown == 0 {
				output.WriteString(string(utf16.Decode(units[:characterLimit])))
				shown++
			}
			continue
		}
		if shown > 0 {
			output.WriteByte('\n')
		}
		output.WriteString(text)
		size += len(units) + 1
		shown++
	}
	if shown == 0 {
		return fmt.Sprintf("[%s has %d lines.]", target, lines), nil
	}
	last := offset + shown - 1
	if last < lines {
		return output.String() + fmt.Sprintf("\n\n[Showing lines %d-%d of %d. Continue with offset %d.]", offset, last, lines, last+1), nil
	}
	return output.String(), nil
}

func newInstructions(root, dir string, known map[string]string) ([]map[string]string, error) {
	if !within(root, dir) {
		return nil, nil
	}
	var directories []string
	for current := dir; ; current = filepath.Dir(current) {
		directories = append(directories, current)
		if current == root || filepath.Dir(current) == current {
			break
		}
	}
	slices.Reverse(directories)
	fs, err := os.OpenRoot(root)
	if err != nil {
		return nil, err
	}
	defer fs.Close()
	var files []map[string]string
	for _, current := range directories {
		path := filepath.Join(current, "AGENTS.md")
		target, err := resolveTarget(root, path)
		if err != nil {
			return nil, err
		}
		if !within(root, target) {
			continue
		}
		relative, err := filepath.Rel(root, target)
		if err != nil {
			return nil, err
		}
		info, err := fs.Stat(relative)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		if !info.Mode().IsRegular() {
			continue
		}
		file, err := fs.Open(relative)
		if err != nil {
			return nil, err
		}
		b, err := io.ReadAll(io.LimitReader(file, 16385))
		file.Close()
		if err != nil {
			return nil, err
		}
		text := strings.ToValidUTF8(string(b[:min(len(b), 16384)]), "\uFFFD")
		if len(b) > 16384 {
			text += "\n[AGENTS.md truncated after 16384 bytes.]"
		}
		digest := fmt.Sprintf("%x", sha256.Sum256([]byte(text)))
		if known[path] != digest {
			files = append(files, map[string]string{"path": path, "text": text, "digest": digest})
		}
	}
	return files, nil
}

func cacheSkill(ctx context.Context, request cacheRequest) (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	root := filepath.Join(home, ".prism-runner", "skills")
	target := filepath.Join(root, request.Name+"@"+request.Revision)
	if info, err := os.Lstat(target); err == nil && info.IsDir() {
		return target, nil
	}
	for name := range request.Files {
		for _, part := range strings.Split(name, "/") {
			if !filepath.IsLocal(part) || part == "." || strings.ContainsAny(part, `\:<>|?*"`) ||
				strings.TrimRight(part, " .") != part || strings.IndexFunc(part, func(r rune) bool { return r < 32 }) >= 0 ||
				!utf8.ValidString(part) {
				return "", fmt.Errorf("invalid Skill path: %s", name)
			}
		}
	}
	if err := os.MkdirAll(root, 0700); err != nil {
		return "", err
	}
	tmp, err := os.MkdirTemp(root, ".install-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(tmp)
	for name, value := range request.Files {
		if err := ctx.Err(); err != nil {
			return "", err
		}
		data, err := base64.StdEncoding.Strict().DecodeString(value)
		if err != nil {
			return "", err
		}
		dest := filepath.Join(tmp, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(dest), 0700); err != nil {
			return "", err
		}
		f, err := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return "", err
		}
		_, err = f.Write(data)
		if closeErr := f.Close(); err == nil {
			err = closeErr
		}
		if err != nil {
			return "", err
		}
	}
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if err := os.Rename(tmp, target); err != nil {
		if info, statErr := os.Lstat(target); statErr != nil || !info.IsDir() {
			return "", err
		}
	}
	return target, nil
}
