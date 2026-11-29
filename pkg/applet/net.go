package applet

import (
	"encoding/json"
	"fmt"
)

// netAPI answers tubeless.net(): the network connections of this
// computer, with their places, for applets whose applet.toml allows
// network = "connections".
func (s *Server) netAPI(inst Instance) Response {
	if inst.Manifest.Permissions.Network != NetworkConnections {
		return textResponse(403, "applet.toml does not allow network = \"connections\"")
	}
	if s.net == nil {
		return textResponse(503, "network connections are off in this window")
	}
	snap, err := s.net.Snapshot()
	if err != nil {
		return textResponse(500, err.Error())
	}
	data, err := json.Marshal(snap)
	if err != nil {
		return textResponse(500, fmt.Sprintf("encode connections: %v", err))
	}
	return Response{Status: 200, MIME: "application/json", Body: data}
}
