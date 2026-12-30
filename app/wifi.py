"""Wi-Fi setup from the wall screen (for when a dashboard lands in a new house).

Uses nmcli (NetworkManager's command line) through `sudo -n`, so it only works
on Pis where the dashboard's user has passwordless sudo (the gift units). Where
sudo needs a password, `available` is False and the page doesn't offer it.
The routes in main.py only answer requests from the Pi itself (the kiosk).
"""

import subprocess
import threading

NMCLI = ["sudo", "-n", "nmcli"]


def _run(args, timeout=20):
    p = subprocess.run(NMCLI + args, capture_output=True, text=True, timeout=timeout)
    return p.returncode, p.stdout, (p.stderr or p.stdout).strip()


def _split(line):
    """nmcli -t output: fields separated by ':', with '\\:' for a literal colon."""
    out, cur, esc = [], "", False
    for ch in line:
        if esc:
            cur += ch; esc = False
        elif ch == "\\":
            esc = True
        elif ch == ":":
            out.append(cur); cur = ""
        else:
            cur += ch
    out.append(cur)
    return out


_available = None


def available():
    global _available
    if _available is None:
        try:
            _available = _run(["-v"], timeout=5)[0] == 0
        except Exception:
            _available = False
    return _available


def status():
    if not available():
        return {"available": False}
    try:
        _, conn, _ = _run(["networking", "connectivity", "check"], timeout=15)
        _, act, _ = _run(["-t", "-f", "ACTIVE,SSID", "dev", "wifi"], timeout=10)
    except Exception:
        return {"available": True, "online": False, "ssid": None}
    ssid = next((_split(l)[1] for l in act.splitlines() if l.startswith("yes:")), None)
    return {"available": True, "online": conn.strip() == "full", "ssid": ssid}


def scan():
    _run(["dev", "wifi", "rescan"], timeout=15)   # fails harmlessly if a scan just ran
    code, out, err = _run(["-t", "-f", "SSID,SIGNAL,SECURITY,IN-USE", "dev", "wifi", "list"], timeout=15)
    if code:
        raise RuntimeError(err or "Couldn't scan for Wi-Fi")
    best = {}
    for line in out.splitlines():
        f = _split(line)
        if len(f) < 4 or not f[0]:
            continue
        ssid, sig, sec, used = f[0], int(f[1] or 0), f[2], f[3] == "*"
        n = best.setdefault(ssid, {"ssid": ssid, "signal": 0, "secure": False, "connected": False})
        n["signal"] = max(n["signal"], sig)          # same network on 2.4 + 5 GHz: one row
        n["secure"] = n["secure"] or bool(sec and sec != "--")
        n["connected"] = n["connected"] or used
    return sorted(best.values(), key=lambda n: (-n["connected"], -n["signal"]))


_lock = threading.Lock()   # one connect/reconnect at a time


def _saved():
    """(uuid, ssid) of every saved Wi-Fi connection."""
    _, out, _ = _run(["-t", "-f", "UUID,TYPE", "connection", "show"], timeout=10)
    res = []
    for line in out.splitlines():
        f = _split(line)
        if len(f) >= 2 and f[1] == "802-11-wireless":
            _, s, _ = _run(["--escape", "no", "-g", "802-11-wireless.ssid", "connection", "show", f[0]], timeout=10)
            res.append((f[0], s.rstrip("\n")))
    return res


def _saved_for(ssid):
    """Saved connections for this network (e.g. one typed in ahead of time)."""
    return [u for u, s in _saved() if s == ssid]


def _psk(uuid):
    """The saved password (read as root), so a failed retype can put it back."""
    code, out, _ = _run(["--escape", "no", "-s", "-g", "802-11-wireless-security.psk", "connection", "show", uuid], timeout=10)
    return out.rstrip("\n") if code == 0 else ""


def _forever(ssid):
    """Keep retrying this network forever if it drops (stock NetworkManager gives up after 4)."""
    for u in _saved_for(ssid):
        _run(["connection", "modify", u, "connection.autoconnect-retries", "0"], timeout=10)


def reconnect():
    """Act like a phone: if Wi-Fi dropped, try the saved networks that are in range.

    NetworkManager stops auto-connecting after a failed attempt (e.g. the router
    was rebooting and rejected us), even once the network is fine again. The wall
    screen calls this every minute or so while offline to nudge it.
    Returns status() plus saved_in_range (False = nothing we know is nearby).
    """
    st = status()
    if not st.get("available") or st.get("online") or st.get("ssid"):
        return st                       # online, or on Wi-Fi but the internet itself is down
    if not _lock.acquire(blocking=False):
        return st                       # someone is connecting from the popup right now
    try:
        try:
            signal = {n["ssid"]: n["signal"] for n in scan()}
        except Exception:
            return st
        nearby = sorted([(u, s) for u, s in _saved() if s in signal], key=lambda us: -signal[us[1]])
        for u, _ in nearby:
            if _run(["--wait", "30", "connection", "up", u], timeout=40)[0] == 0:
                break
        st = status()
        st["saved_in_range"] = bool(nearby)
        return st
    finally:
        _lock.release()


def connect(ssid, password):
    with _lock:
        return _connect(ssid, password)


def _connect(ssid, password):
    saved = _saved_for(ssid)
    if saved:
        # Fix the saved one (most likely a typo'd password) instead of adding a duplicate,
        # but put the old password back if the new one doesn't work.
        uuid = saved[0]
        old = _psk(uuid) if password else ""
        if password:
            _run(["connection", "modify", uuid, "wifi-sec.key-mgmt", "wpa-psk", "wifi-sec.psk", password])
        code, _, err = _run(["--wait", "40", "connection", "up", uuid], timeout=50)
        if code and old and old != password:
            _run(["connection", "modify", uuid, "wifi-sec.psk", old])
    else:
        args = ["--wait", "40", "dev", "wifi", "connect", ssid, "ifname", "wlan0"]
        if password:
            args += ["password", password]
        code, _, err = _run(args, timeout=50)
    if not code:
        _forever(ssid)
    if code:
        low = err.lower()
        if "secrets were required" in low or "802-1x" in low or "password" in low or "psk" in low:
            raise ValueError("Wrong password. Check it (capital letters count) and try again.")
        raise ValueError("Couldn't connect to that network. Move closer to the router or try again.")
    return status()
