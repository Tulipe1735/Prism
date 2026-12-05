//go:build darwin || linux

package main

import "testing"

func TestSeatbeltProfile(t *testing.T) {
	dirs := []string{"/private/tmp", "/private/var/folders/a b", "/work/a\"\\b\n"}
	files := []string{"/dev/null"}
	want := `(version 1)
(allow default)
(deny file-write*)
(allow file-write* (subpath "/private/tmp"))
(allow file-write* (subpath "/private/var/folders/a b"))
(allow file-write* (subpath "/work/a\"\\b\n"))
(allow file-write* (literal "/dev/null"))
`
	if got := seatbeltProfile(dirs, files); got != want {
		t.Errorf("profile = %q, want %q", got, want)
	}
}
