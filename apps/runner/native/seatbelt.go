//go:build darwin || linux

package main

import (
	"fmt"
	"strings"
)

func seatbeltProfile(dirs, files []string) string {
	var profile strings.Builder
	profile.WriteString("(version 1)\n(allow default)\n(deny file-write*)\n")
	escape := strings.NewReplacer("\\", "\\\\", "\"", "\\\"", "\n", "\\n", "\r", "\\r", "\t", "\\t")
	for _, path := range dirs {
		fmt.Fprintf(&profile, "(allow file-write* (subpath \"%s\"))\n", escape.Replace(path))
	}
	for _, path := range files {
		fmt.Fprintf(&profile, "(allow file-write* (literal \"%s\"))\n", escape.Replace(path))
	}
	return profile.String()
}
