#!/bin/sh
# Installs Hush, night mode for the Snapmaker U1, on Linux and macOS, for you only:
#
#   curl -fsSL https://u1-hush.cosmocodm2518.workers.dev/install.sh | sh
#
# It downloads the program for this computer from the newest release on GitHub, checks it against
# the release's SHA256SUMS and puts it into ~/.local/bin as hush. When that folder is not on your
# PATH, it adds one line to the start file of your shell. It never asks for the root password.
# Run it again to update. To take it all out again:
#
#   curl -fsSL https://u1-hush.cosmocodm2518.workers.dev/install.sh | sh -s -- --remove
#
# Set before running, if you need to:
#   HUSH_VERSION    a certain release, such as 0.2.0
#   HUSH_FOLDER     another folder
#   HUSH_DOWNLOADS  another place with the releases, laid out as on GitHub

set -eu

site=https://u1-hush.cosmocodm2518.workers.dev
mark='# added by the Hush installer'
releases=${HUSH_DOWNLOADS:-https://github.com/cosmoh8sgrass/u1-hush/releases}
releases=${releases%/}
folder=${HUSH_FOLDER:-$HOME/.local/bin}
case $folder in /*) ;; *) folder=$PWD/$folder ;; esac
program=$folder/hush
work=
made=

stop() {
  echo "Nothing was changed: $1" >&2
  exit 1
}

clean() {
  if [ -n "$work" ]; then rm -rf "$work"; fi
  # Only if this made it, and nothing came into it.
  if [ -n "$made" ]; then rmdir "$folder" 2>/dev/null || true; fi
}

fetch() { # name of the file, where to
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL -o "$2" "$from/$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q -O "$2" "$from/$1"
  else
    stop 'it needs curl or wget to download.'
  fi || stop "$from/$1 could not be downloaded."
}

sum() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -c 1-64
}

# What a program answers as Hush, such as "hush 0.3.0", or nothing. Another program may have the same name.
version_of() {
  answer=$("$1" version 2>/dev/null </dev/null) || return 0
  case $answer in 'hush '[0-9]*) echo "$answer" ;; esac
}

# The program's file name in the release.
file_for_this_computer() {
  node="With Node 20 or newer, hush.mjs from $releases works too."
  case $(uname -s) in
    Linux) system=linux ;;
    Darwin) system=darwin ;;
    *) stop "there is no program for $(uname -s). $node" ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) cpu=x64 ;;
    aarch64 | arm64) cpu=arm64 ;;
    *) stop "there is no program for a $(uname -m) processor. $node" ;;
  esac
  for musl in /lib/ld-musl-*; do
    if [ -e "$musl" ]; then stop "there is no program for a Linux with musl, such as Alpine. $node"; fi
  done
  file=hush-$system-$cpu
}

# The file that the owner's shell reads at the start, and the line for it.
start_file() {
  line="export PATH=\"$folder:\$PATH\" $mark"
  case ${SHELL:-} in
    */zsh) start=${ZDOTDIR:-$HOME}/.zshrc ;;
    */fish)
      start=${XDG_CONFIG_HOME:-$HOME/.config}/fish/config.fish
      line="fish_add_path \"$folder\" $mark"
      ;;
    */bash)
      start=$HOME/.bashrc
      if [ "$(uname -s)" = Darwin ]; then
        # A terminal on a Mac reads only the first of these that is there, so a new one would hide the old one.
        start=$HOME/.bash_profile
        if [ ! -e "$start" ] && [ -e "$HOME/.profile" ]; then start=$HOME/.profile; fi
      fi
      ;;
    *) start=$HOME/.profile ;;
  esac
}

remove() {
  [ -n "$(version_of "$program")" ] || stop "there is no Hush in $folder."
  rm -f "$program"
  start_file
  if [ -f "$start" ] && grep -qF "$mark" "$start"; then
    kept=$(mktemp)
    grep -vF "$mark" "$start" >"$kept" || true
    # Written into the same file, which may be a link to somewhere else.
    cat "$kept" >"$start"
    rm -f "$kept"
    # Empty now: there was none before.
    if [ ! -s "$start" ] && [ ! -L "$start" ]; then rm -f "$start"; fi
    echo "Hush is gone from $folder, and its line from $start."
  else
    echo "Hush is gone from $folder."
  fi
  for settings in "${XDG_CONFIG_HOME:-$HOME/.config}/hush" "$HOME/Library/Application Support/hush"; do
    if [ -d "$settings" ]; then echo "Your settings are still in $settings."; fi
  done
}

install() {
  if [ "$(id -u)" = 0 ] && [ -n "${SUDO_USER:-}" ]; then stop 'run it without sudo. It installs Hush for you only and needs no root password.'; fi
  file_for_this_computer
  command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 || stop 'it needs sha256sum or shasum to check the download.'
  if [ -e "$program" ] && [ -z "$(version_of "$program")" ]; then stop "$program is another program with the same name. Choose another folder: HUSH_FOLDER=~/hush"; fi
  if [ -n "${HUSH_VERSION:-}" ]; then from=$releases/download/v${HUSH_VERSION#v}; else from=$releases/latest/download; fi

  trap clean EXIT
  if [ ! -d "$folder" ]; then
    mkdir -p "$folder" || stop "$folder could not be made."
    made=yes
  fi
  # Next to its final place, so that the last step is one rename and never half a program.
  work=$(mktemp -d "$folder/.hush-XXXXXX") || stop "$folder may not be written."
  trap 'exit 130' INT
  trap 'exit 143' TERM

  echo "Downloading Hush from $from (60 to 110 MB)."
  fetch SHA256SUMS "$work/SHA256SUMS"
  fetch "$file" "$work/hush"
  wanted=$(grep "^[0-9a-f]\{64\} [ *]$file\$" "$work/SHA256SUMS" | cut -c 1-64)
  [ ${#wanted} = 64 ] || stop "the release does not list $file, so the download cannot be checked."
  [ "$(sum "$work/hush")" = "$wanted" ] || stop 'the download is not the file of the release: its checksum is another one. Try again. If it stays so, do not use it, and tell us at https://github.com/cosmoh8sgrass/u1-hush/issues.'
  chmod 755 "$work/hush"
  version=$(version_of "$work/hush")
  [ -n "$version" ] || stop "the program does not start on this computer. With Node 20 or newer, hush.mjs from $releases may."
  mv -f "$work/hush" "$program"

  echo
  echo "$version is installed: $program"
  echo 'The checksum is the one of the release.'
  case :$PATH: in
    *":$folder:"*) ;;
    *)
      start_file
      if ! { [ -f "$start" ] && grep -qF "$mark" "$start"; }; then
        mkdir -p "$(dirname "$start")"
        # The last line of the file may have no end.
        if [ -s "$start" ] && [ -n "$(tail -c 1 "$start")" ]; then echo >>"$start"; fi
        echo "$line" >>"$start"
      fi
      echo "Its folder is on your PATH from the next terminal on: that is one line in $start."
      ;;
  esac
  echo
  echo '  hush your-print.gcode      make a sliced print quiet'
  echo '  hush find                  look for the printer in your network'
  echo '  hush help                  everything else'
  echo
  echo 'To update, run the same line again. To take Hush out again:'
  echo "  curl -fsSL $site/install.sh | sh -s -- --remove"
}

# Called on the last line, so that half a download of this file does nothing.
case ${1:-} in
  '') install ;;
  --remove) remove ;;
  *) stop "it does not know \"$1\". It knows --remove." ;;
esac
