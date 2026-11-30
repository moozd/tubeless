#compdef tubeless
# zsh completion for tubeless, printed by `tubeless completion zsh`.
# Applet names come from `tubeless exec --names` at completion time,
# so new applets complete with no reinstall.

_tubeless_applets() {
	local -a applets
	applets=(${(f)"$(tubeless exec --names 2>/dev/null)"})
	_describe -t applets 'applet' applets
}

_tubeless_exec_options() {
	local -a options
	options=('--list:list the applets' '--help:show exec help')
	_describe -t options 'option' options
}

_tubeless_exec() {
	if (( CURRENT == 2 )); then
		_alternative \
			'applets:applet:_tubeless_applets' \
			'options:option:_tubeless_exec_options'
		return
	fi
	_alternative \
		'options:option:(--help)' \
		'files:file:_files'
}

_tubeless() {
	local curcontext=$curcontext state line
	local -a commands
	commands=(
		'exec:open an applet in this pane'
		'config:open the settings UI'
		'upgrade:update tubeless'
		'ssh-integration:forward the terminfo entry over ssh'
		'completion:print shell completion'
	)
	_arguments -C \
		'--theme[starting theme]:theme:(__THEMES__)' \
		'--shell[program to run instead of $SHELL]:program:_command_names -e' \
		'--font[installed font family]:family:' \
		'--font-size[font size in pixels]:size:' \
		'--version[print the version]' \
		'1: :->command' \
		'*:: :->args'
	case $state in
	command) _describe -t commands 'command' commands ;;
	args) _tubeless_command ;;
	esac
}

# _tubeless_command completes the args of a command; words[1] is the
# command here.
_tubeless_command() {
	case $words[1] in
	exec) _tubeless_exec ;;
	ssh-integration) (( CURRENT == 2 )) && _values 'action' install remove status ;;
	completion) (( CURRENT == 2 )) && _values 'shell' zsh ;;
	esac
}

_tubeless "$@"
