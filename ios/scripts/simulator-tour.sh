#!/usr/bin/env bash
# Run the iOS simulator screen tour (web/simulator-tour/) on one device model
# and save a screenshot per tour step and pass.
#
# Usage: simulator-tour.sh <app-bundle> <output-dir> <label> <device-type>... -- <pass>...
#   device-type  simulator device type names, the first one available wins;
#                an exact name first, otherwise the newest name it prefixes
#   pass         <name>:<appearance light|dark>:<content size, e.g. large>[:landscape]
#
# TOUR_LOCALE (optional, e.g. de_DE) sets the simulator's language and region.
# TOUR_RETAKE (optional) replaces the shot of a step repeated after a WebView
# reload instead of keeping the first one.
# TOUR_MEDIA (optional) adds these image files to the simulator's photo
# library before the app starts (the native check picks one).
# TOUR_GRANT (optional) grants these privacy services (simctl privacy)
# before the app starts, so no permission alert can cover later steps.
# TOUR_CALENDAR_APP (optional) shows the iOS Calendar app after the tour.
#
# The tour writes markers to the console, which Capacitor's Debug bridge
# forwards to stdout. `EIMIR_TOUR_TAP` asks for a real tap (Maestro) so that
# iOS shows the software keyboard; without Maestro that step is skipped.
set -euo pipefail

app=$1
out=$2
label=$3
shift 3
device_types=()
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do
  device_types+=("$1")
  shift
done
shift
passes=("$@")
bundle_id=de.eimir.app
mkdir -p "$out"

runtime=$(xcrun simctl list runtimes --json |
  python3 -c 'import json,sys; r=[x for x in json.load(sys.stdin)["runtimes"] if x["isAvailable"] and x["platform"]=="iOS"]; print(sorted(r,key=lambda x:[int(p) for p in x["version"].split(".")])[-1]["identifier"])')
device_type=""
types=$(xcrun simctl list devicetypes)
for candidate in "${device_types[@]}"; do
  line=$(grep -F "${candidate} (com.apple" <<<"$types" | head -n 1 || true)
  [ -n "$line" ] || line=$(grep -F "$candidate" <<<"$types" | tail -n 1 || true)
  if [ -n "$line" ]; then
    device_type=$(sed -E 's/.*\((com\.apple[^)]*)\)$/\1/' <<<"$line")
    break
  fi
done
if [ -z "$device_type" ]; then
  echo "None of these device types is available: ${device_types[*]}" >&2
  xcrun simctl list devicetypes >&2
  exit 1
fi
echo "Device: ${device_type} on ${runtime}" | tee "$out/device.txt"

# Without a connected hardware keyboard iOS shows the software keyboard.
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false
udid=$(xcrun simctl create "eimir-tour-${label}" "$device_type" "$runtime")

# Every pass starts on an erased, freshly booted device: signed out, no
# Keychain, and no state left by the previous pass or its Maestro driver.
fresh_device() {
  xcrun simctl shutdown "$udid" 2>/dev/null || true
  xcrun simctl erase "$udid"
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" -b >/dev/null
  if [ -n "${TOUR_LOCALE:-}" ]; then
    xcrun simctl spawn "$udid" defaults write -g AppleLanguages -array "${TOUR_LOCALE/_/-}"
    xcrun simctl spawn "$udid" defaults write -g AppleLocale "$TOUR_LOCALE"
  fi
  xcrun simctl status_bar "$udid" override --time 9:41 --dataNetwork wifi \
    --wifiBars 3 --cellularMode active --cellularBars 4 --batteryState charged \
    --batteryLevel 100
}

maestro_flow() {
  local flow
  if ! command -v maestro >/dev/null 2>&1; then
    echo "maestro is not installed; skipped: $1" >&2
    return 0
  fi
  flow=$(mktemp -t flow).yaml
  printf 'appId: %s\n---\n%s\n' "$bundle_id" "$1" >"$flow"
  # The first flow on a fresh simulator installs Maestro's XCTest driver,
  # which can miss its startup timeout on a busy runner: try once more.
  maestro --device "$udid" test "$flow" >>"$out/maestro.log" 2>&1 ||
    maestro --device "$udid" test "$flow" >>"$out/maestro.log" 2>&1 ||
    echo "::warning::maestro step failed, see maestro.log: $1"
}

tap() {
  maestro_flow "- tapOn:
    point: \"$1%,$2%\""
}

# Like maestro_flow, but reports failure instead of warning.
maestro_try() {
  local flow
  command -v maestro >/dev/null 2>&1 || return 1
  flow=$(mktemp -t flow).yaml
  printf 'appId: %s
---
%s
' "$bundle_id" "$1" >"$flow"
  maestro --device "$udid" test "$flow" >>"$out/maestro.log" 2>&1
}

# iOS asks for full calendar access: shoot the alert, then allow it.
# With TOUR_GRANT the access is already granted and there is no alert.
allow_calendar() {
  sleep 2
  xcrun simctl io "$udid" screenshot --type=png "$out/${label}-${name}-$1.png" >/dev/null || true
  case " ${TOUR_GRANT:-} " in *" calendar "*) return 0 ;; esac
  maestro_try '- tapOn: "Allow Full Access"' ||
    maestro_try '- tapOn: "Allow Full Access"' ||
    echo "::warning::${label}-${name}: could not allow calendar access, see maestro.log"
}

# Apple's photo picker: shoot it, pick the first photo, confirm with Add.
pick_photo() {
  sleep 3
  xcrun simctl io "$udid" screenshot --type=png "$out/${label}-${name}-$1.png" >/dev/null || true
  # By position: a text match on the out-of-process picker can wait for
  # minutes before it fails.
  maestro_try '- tapOn:
    point: "16%,47%"' ||
    echo "::warning::${label}-${name}: could not pick a photo, see maestro.log"
  sleep 1
  xcrun simctl io "$udid" screenshot --type=png "$out/${label}-${name}-$1-selected.png" >/dev/null || true
  # The first photo sits below Apple's "Private Access" notice; the
  # checkmark at the top right (iOS 26) confirms the pick.
  maestro_try '- tapOn:
    point: "90%,16%"' ||
    echo "::warning::${label}-${name}: could not confirm the picker, see maestro.log"
  sleep 3
  xcrun simctl io "$udid" screenshot --type=png "$out/${label}-${name}-$1-confirmed.png" >/dev/null || true
}

status=0
for pass in "${passes[@]}"; do
  IFS=: read -r name appearance content_size orientation <<<"$pass"
  echo "::group::Pass ${label}-${name} (${appearance}, ${content_size}, ${orientation:-portrait})"
  fresh_device
  xcrun simctl ui "$udid" appearance "$appearance"
  xcrun simctl ui "$udid" content_size "$content_size"
  xcrun simctl install "$udid" "$app"
  for service in ${TOUR_GRANT:-}; do
    xcrun simctl privacy "$udid" grant "$service" "$bundle_id"
  done
  if [ -n "${TOUR_MEDIA:-}" ]; then
    # shellcheck disable=SC2086 # a list of files
    xcrun simctl addmedia "$udid" $TOUR_MEDIA
    # Start Maestro's driver now: its first start takes minutes, longer
    # than the app waits at the calendar permission.
    maestro_try '- waitForAnimationToEnd' ||
      echo "::warning::${label}-${name}: Maestro warm-up failed, see maestro.log"
  fi
  # Served by the app as /tour-ack.txt (see web/simulator-tour/tour.ts).
  ack="$(xcrun simctl get_app_container "$udid" "$bundle_id" app)/public/tour-ack.txt"
  : >"$ack"
  # The first screenshot after a boot is slow; take it before the tour waits.
  xcrun simctl io "$udid" screenshot --type=png "$out/.warm-up.png" >/dev/null || true
  rm -f "$out/.warm-up.png"
  if [ "${orientation:-portrait}" = landscape ]; then
    maestro_flow '- setOrientation: LANDSCAPE_LEFT'
  fi

  log="$out/${label}-${name}.console.log"
  : >"$log"
  touch "$log.start"
  # `script -F` gives simctl a terminal and flushes every line: written to a
  # plain file, its output arrived in late bursts and the shots lagged behind.
  script -q -F "$log" xcrun simctl launch --console-pty \
    --terminate-running-process "$udid" "$bundle_id" >/dev/null 2>&1 </dev/null &
  launcher=$!

  handled=0
  # Room for the tour's own focus (150 s) and acknowledgement (120 s)
  # timeouts on top of the regular steps and WebView reloads.
  deadline=$((SECONDS + 1200))
  done=false
  while [ "$SECONDS" -lt "$deadline" ]; do
    # Markers in order (macOS ships bash 3.2: no mapfile).
    grep -ao 'EIMIR_TOUR [A-Z]*[^"]*' "$log" | tr -d '\r' >"$log.markers" || true
    total=$(wc -l <"$log.markers" | tr -d ' ')
    while [ "$handled" -lt "$total" ]; do
      handled=$((handled + 1))
      read -r _ kind step x y <<<"$(sed -n "${handled}p" "$log.markers")"
      case "$kind" in
      SHOT)
        # A step repeated after a WebView reload keeps its first shot, unless
        # TOUR_RETAKE asks for the newer one, but is acknowledged again.
        shot="$out/${label}-${name}-${step}.png"
        if [ ! -f "$shot" ] || [ -n "${TOUR_RETAKE:-}" ]; then
          xcrun simctl io "$udid" screenshot --type=png "$shot" >/dev/null
        fi
        # The tour holds the screen until it reads this acknowledgement.
        printf '%s' "$step" >"$ack"
        echo "captured ${step}"
        ;;
      TAP) tap "$x" "$y" ;;
      SKIP) echo "::warning::${label}-${name}: skipped ${step} (${x:-})" ;;
      ALLOW) allow_calendar "$step" ;;
      PICK) pick_photo "$step" ;;
      FAIL)
        echo "::error::${label}-${name}: ${step} failed (${x:-})"
        status=1
        ;;
      DONE) done=true ;;
      esac
    done
    if $done; then break; fi
    sleep 0.4
  done
  if $done && [ -n "${TOUR_CALENDAR_APP:-}" ]; then
    # What EventKit wrote, as the person sees it in Apple's Calendar app.
    xcrun simctl launch "$udid" com.apple.mobilecal >/dev/null 2>&1 || true
    sleep 6
    maestro_try '- tapOn: "Continue"' || true
    maestro_try '- tapOn: "Don.t Allow"' || true
    sleep 2
    xcrun simctl io "$udid" screenshot --type=png "$out/${label}-${name}-calendar-app.png" >/dev/null || true
  fi
  kill "$launcher" 2>/dev/null || true
  pkill -f "simctl launch --console-pty" 2>/dev/null || true
  # Why the WebView content process ended, if it did: crash and jetsam
  # (memory) reports and the WebKit log of this pass.
  terminated=$(grep -ac "WebView process terminated" "$log" || true)
  if [ "${terminated:-0}" -gt 0 ]; then
    echo "::warning::${label}-${name}: the WebView content process was terminated ${terminated} time(s)"
    reports="$out/${label}-${name}-reports"
    mkdir -p "$reports"
    find "$HOME/Library/Logs/DiagnosticReports" -type f -newer "$log.start" \
      -exec cp {} "$reports/" \; 2>/dev/null || true
    xcrun simctl spawn "$udid" log show --last 20m --style compact \
      --predicate 'process CONTAINS "WebContent" OR process CONTAINS "GPU" OR eventMessage CONTAINS[c] "jetsam"' \
      >"$reports/webkit.log" 2>/dev/null || true
  fi
  if ! $done; then
    xcrun simctl io "$udid" screenshot --type=png "$out/${label}-${name}-timeout.png" >/dev/null || true
    # Momente runs last because its media can crash the runner's simulator
    # GPU host. Losing only that step to a WebView termination is reported,
    # not failed; anything earlier fails the pass.
    if [ "${terminated:-0}" -gt 0 ] && grep -aq "EIMIR_TOUR SHOT 09-composer-keyboard" "$log"; then
      echo "::warning::${label}-${name}: the WebView ended during the final Momente step, see ${log}"
    else
      echo "::error::${label}-${name}: the tour did not finish, see ${log}"
      status=1
    fi
  fi
  echo "::endgroup::"
done

xcrun simctl shutdown "$udid" || true
xcrun simctl delete "$udid" || true
exit "$status"
