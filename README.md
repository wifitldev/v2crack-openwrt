# V2Crack OpenWrt (`luci-app-v2crack`)

A lightweight, native LuCI2 VPN client for OpenWrt routers powered by **Xray-core** and **sing-box**, with transparent proxying via **nftables TProxy** or **TUN**, per-interface and per-device bypass, subscription management, and live logs.

- **Windows client:** [V2CrackPC](https://github.com/wifitldev/v2crackpc)
- **Android client (V2CrackNG) & updates:** [t.me/v2crackNG](https://t.me/v2crackNG)

## Features

- **Dual Core Support:** `Xray-core` (default — full VLESS, XHTTP, REALITY, VMess, Trojan, Shadowsocks, WireGuard, Hysteria 2, raw JSON) and `sing-box`.
- **Transparent Proxy Modes:**
  - **TProxy (`nftables` / `fw4`)** — fast, low-overhead TCP + UDP proxying.
  - **TUN** — virtual interface mode.
- **Per-Interface & Per-Port Routing:**
  - **Exclusion Mode** (proxy all interfaces except selected ones, with automatic WAN detection) and **Explicit Mode** (proxy only selected interfaces).
  - Supports **per-port bridge filtering** (`lan1`, `lan2`, `lan3`, `phy0-ap0`, `phy1-ap0`) via `kmod-nft-bridge` so excluded LAN/Wi-Fi ports never drop packets when starting or restarting VPN.
- **Per-Device Bypass (Local IP):**
  - Pick connected devices directly from router DHCP leases or add static IPv4 / CIDR addresses manually to bypass VPN.
- **Domain & IP Routing Rules:**
  - Top-down `vpn` / `direct` / `block` rules for domains (`domain:`, `full:`, `keyword:`, `regexp:`, `geosite:`) and IPs (`CIDR`, `geoip:`), with one-click country presets.
  - Applied cleanly on top of both URI profiles and multi-outbound JSON configs.
- **Subscriptions & Latency Probes:**
  - HTTPS subscriptions with `Subscription-Userinfo`, `Profile-Title`, `Profile-Update-Interval`, optional HWID headers, and cron auto-update.
  - Four ping modes (`Proxy GET`, `Proxy HEAD`, `TCP`, `ICMP`) with sliding worker pool, search, sort by ping, and "Fastest" auto-select.
- **Safety & Low Footprint:**
  - Validates generated Xray / sing-box configs (`-test` / `check`) before applying firewall rules so a broken rule never cuts off router internet.
  - Runs with `GOGC=50` for low RAM usage (~30–47 MB RSS on MT7621 with 256 MB RAM).
  - Never auto-enables VPN on installation.
- **Bilingual LuCI UI:** English and Russian (`Auto` follows LuCI language, plus manual `RU` / `EN` switcher).

## Supported OpenWrt Versions

- **OpenWrt 25.12+** (`apk` package manager, `fw4` / `nftables`)
- **OpenWrt 23.05 / 24.10** (`opkg` package manager, `fw4` / `nftables`)
- Tested on **ASUS RT-AX53U** (`ramips/mt7621`, `mipsel_24kc` softfloat, OpenWrt 25.12.1)

## Quick Install

Run on your OpenWrt router over SSH:

```sh
curl -fsSL https://raw.githubusercontent.com/wifitldev/v2crack-openwrt/main/install.sh | ash
```

The installer automatically detects `apk` or `opkg`, installs required packages (`curl`, `ucode`, `kmod-nft-tproxy`, `kmod-nft-bridge`, `kmod-tun`, `xray-core`), downloads `geoip.dat` / `geosite.dat`, and installs the LuCI app **without enabling VPN** so your active connection is not interrupted.

After installation:
1. Open LuCI → **Services → V2Crack** (refresh with `Ctrl+Shift+R` or re-login).
2. Add a subscription or config in **Profiles**, select a server, and configure **Routing** if needed.
3. Click **Connect** on the **Connection** tab.

## Uninstall

```sh
/etc/init.d/v2crack stop
/etc/init.d/v2crack disable
rm -rf /etc/init.d/v2crack /etc/config/v2crack /etc/v2crack \
       /usr/lib/v2crack /usr/libexec/rpcd/v2crack \
       /usr/share/rpcd/acl.d/luci-app-v2crack.json \
       /usr/share/luci/menu.d/luci-app-v2crack.json \
       /www/luci-static/resources/view/v2crack \
       /opt/v2crack /tmp/luci-indexcache* /tmp/luci-modulecache
/etc/init.d/rpcd restart
```

## License

GNU GPL-3.0 — see [LICENSE](LICENSE).
