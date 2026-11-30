package main

import (
	_ "embed"
	"fmt"
	"os"
	"strings"

	"github.com/moozd/tubeless/pkg/config"
)

//go:embed completion.zsh
var zshCompletion string

// runCompletion implements `tubeless completion zsh`: it prints the
// completion script, with the theme names filled in.
func runCompletion(args []string) {
	if len(args) != 1 || args[0] != "zsh" {
		fmt.Fprintln(os.Stderr, "usage: tubeless completion zsh")
		os.Exit(2)
	}
	themes := strings.Join(config.ThemeNames(), " ")
	fmt.Print(strings.ReplaceAll(zshCompletion, "__THEMES__", themes))
	os.Exit(0)
}
