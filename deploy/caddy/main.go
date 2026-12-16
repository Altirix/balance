// The Caddy of the web image (deploy/Dockerfile, stage "caddy"): the standard Caddy modules, built
// from source so the release image scan sees patched Go and patched dependencies.
package main

import (
	caddycmd "github.com/caddyserver/caddy/v2/cmd"

	_ "github.com/caddyserver/caddy/v2/modules/standard"
)

func main() { caddycmd.Main() }
