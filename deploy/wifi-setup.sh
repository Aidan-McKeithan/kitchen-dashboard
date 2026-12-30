#!/bin/bash
# Make the dashboard's Wi-Fi behave like a phone. Run once per Pi (install.sh does it).
# Safe to run again. Needs sudo once (asks for the password if sudo isn't passwordless).
#
#   1. Every saved Wi-Fi network keeps retrying forever (stock: gives up after 4
#      failures, e.g. while the router reboots, and then never reconnects until
#      someone retypes the password). NetworkManager has no global default for this,
#      so it's set per network here; app/wifi.py sets it on networks it saves later.
#      Plus Wi-Fi power saving off (a common cause of Pi Wi-Fi dropouts).
#   2. Let this user run nmcli (and only nmcli) without a password, so the wall
#      screen's "Connect to Wi-Fi" popup and auto-reconnect work (app/wifi.py).
set -euo pipefail

CONF=/etc/NetworkManager/conf.d/90-kitchen-wifi.conf
SUDOERS=/etc/sudoers.d/020_kitchen-nmcli
NMCLI=$(command -v nmcli)

echo "Wi-Fi: power saving off ($CONF), saved networks retry forever"
sudo tee "$CONF" >/dev/null <<'EOF'
# Kitchen Dashboard (deploy/wifi-setup.sh): reconnect like a phone.
[connection]
wifi.powersave=2
EOF
sudo chmod 644 "$CONF"
sudo nmcli general reload conf
for u in $(nmcli -t -f UUID,TYPE connection show | grep 802-11-wireless | cut -d: -f1); do
  sudo nmcli connection modify "$u" connection.autoconnect-retries 0
done

echo "Wi-Fi: allow $USER to run nmcli without a password ($SUDOERS)"
TMP=$(mktemp)
echo "$USER ALL=(root) NOPASSWD: $NMCLI" > "$TMP"
if sudo visudo -cf "$TMP" >/dev/null; then
  sudo install -m 440 -o root -g root "$TMP" "$SUDOERS"
else
  echo "  (sudoers check failed; skipped)"
fi
rm -f "$TMP"

echo "Done. Restart the dashboard so it notices: systemctl --user restart kitchen-dashboard"
