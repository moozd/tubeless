package main

import (
	"fmt"
	"io"
	"os"
	"slices"
	"strings"

	"github.com/moozd/tubeless/pkg/applet"
)

const execUsage = `usage: tubeless exec <applet> [args...]
       tubeless exec <applet> --help
       tubeless exec --list

Opens an applet (a web page) in the current pane. Run
"tubeless exec <applet> --help" for the applet's own args and keys.
`

// isHelpArg reports whether args ask for help. tubeless answers it
// itself, so an applet never sees --help or -h.
func isHelpArg(args []string) bool {
	return slices.Contains(args, "--help") || slices.Contains(args, "-h")
}

// printExecHelp prints exec's usage and the applets it can open.
func printExecHelp(out io.Writer) error {
	fmt.Fprint(out, execUsage)
	fmt.Fprintln(out)
	return runExecList(out)
}

// printAppletHelp prints the help in the applet's applet.toml.
func printAppletHelp(out io.Writer, name string) error {
	dir, err := findApplet(name)
	if err != nil {
		return err
	}
	m, err := applet.LoadManifest(dir)
	if err != nil {
		return fmt.Errorf("applet %s: %w", name, err)
	}
	if !m.HasHelp() {
		return fmt.Errorf("applet %s has no help: add help to %s/applet.toml", name, dir)
	}
	fmt.Fprintf(out, "%s - %s\n\n%s\n", name, appletTitle(name, dir, io.Discard), strings.TrimSpace(m.Help))
	return nil
}

// printAppletNames prints "name:title" lines for shell completion.
func printAppletNames(out io.Writer) error {
	entries, err := listApplets(appletSearchDirs(), io.Discard)
	if err != nil {
		return err
	}
	for _, e := range entries {
		fmt.Fprintf(out, "%s:%s\n", e.name, e.title)
	}
	return nil
}

// exitWith prints err, if any, and exits 1 on an error, else 0.
func exitWith(err error) {
	if err == nil {
		os.Exit(0)
	}
	fmt.Fprintln(os.Stderr, "tubeless exec:", err)
	os.Exit(1)
}
