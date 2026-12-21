#!/bin/bash
# Pornire cu dublu-click: deschide aplicația desktop «Canal Agenti» (ea pornește singură
# nucleul dacă nu rulează). Panoul web nu mai există.
# În afara aplicației instalate, nucleul singur se pornește cu: ./canal start --fundal
if ! command -v canal-agenti-desktop >/dev/null 2>&1; then
  echo "aplicația desktop nu e instalată (canal-agenti-desktop); vezi desktop-tauri/README.md" >&2
  exit 1
fi
nohup canal-agenti-desktop >/dev/null 2>&1 &
