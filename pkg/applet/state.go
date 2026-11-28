package applet

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// maxStateSize limits the state file of one applet, so a page cannot
// fill the disk.
const maxStateSize = 1 << 20

// stateAPI reads (GET) or sets (POST) one key of the applet's state:
// values an applet keeps across runs, such as the last page of a
// book. Each applet has one JSON object in <stateDir>/<name>.json.
func (s *Server) stateAPI(inst Instance, key, method string, body []byte) Response {
	if key == "" {
		return textResponse(400, "state needs a key")
	}
	s.stateMu.Lock()
	defer s.stateMu.Unlock()
	file, err := s.stateFile(inst.Name)
	if err != nil {
		return textResponse(500, err.Error())
	}
	state, err := readState(file)
	if err != nil {
		return textResponse(500, err.Error())
	}
	if method != "POST" {
		return stateValue(state, key)
	}
	return setState(file, state, key, body)
}

func (s *Server) stateFile(name string) (string, error) {
	if s.stateDir == "" {
		return "", errors.New("applet state is off: no state folder")
	}
	if name == "" || strings.ContainsAny(name, `/\`) || strings.HasPrefix(name, ".") {
		return "", fmt.Errorf("applet name %q cannot name a state file", name)
	}
	return filepath.Join(s.stateDir, name+".json"), nil
}

func stateValue(state map[string]json.RawMessage, key string) Response {
	value, ok := state[key]
	if !ok {
		value = json.RawMessage("null")
	}
	return Response{Status: 200, MIME: "application/json", Body: value}
}

func setState(file string, state map[string]json.RawMessage, key string, body []byte) Response {
	if !json.Valid(body) {
		return textResponse(400, "state value is not JSON")
	}
	state[key] = json.RawMessage(body)
	if string(body) == "null" {
		delete(state, key)
	}
	data, err := json.Marshal(state)
	if err != nil {
		return textResponse(500, fmt.Sprintf("encode state: %v", err))
	}
	if len(data) > maxStateSize {
		return textResponse(413, fmt.Sprintf("state is larger than %d bytes", maxStateSize))
	}
	if err := writeFileAtomic(file, data); err != nil {
		return textResponse(500, err.Error())
	}
	return textResponse(200, "ok")
}

// readState reads a state file. A missing file is an empty state.
func readState(file string) (map[string]json.RawMessage, error) {
	state := make(map[string]json.RawMessage)
	data, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		return state, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read state: %w", err)
	}
	if err := json.Unmarshal(data, &state); err != nil {
		return nil, fmt.Errorf("read state %s: %w", file, err)
	}
	return state, nil
}

// writeFileAtomic replaces file in one step, so a crash or a second
// window never leaves half a file.
func writeFileAtomic(file string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return fmt.Errorf("write state: %w", err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(file), ".state-*")
	if err != nil {
		return fmt.Errorf("write state: %w", err)
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("write state: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("write state: %w", err)
	}
	if err := os.Rename(tmp.Name(), file); err != nil {
		return fmt.Errorf("write state: %w", err)
	}
	return nil
}
