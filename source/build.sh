#!/bin/sh
# Builds the Windows app. Needs Go 1.24 or newer and nothing else.
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-H windowsgui -s -w" -o "../Print Bench.exe" .
