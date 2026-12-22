#!/bin/sh
# ================================================================
#  V2Crack OpenWrt Auto-Installer
#  Supports OpenWrt 23.05 / 24.10 (opkg) and 25.12+ (apk)
#  Architectures: mipsel (MT7621), mips, aarch64, armv7, x86_64
#  NEVER auto-enables proxy/firewall on install (safe for active LAN).
# ================================================================

set -e

REPO="wifitldev/v2crack-openwrt"
XRAY_API="https://api.github.com/repos/XTLS/Xray-core/releases/latest"
SINGBOX_API="https://api.github.com/repos/SagerNet/sing-box/releases/latest"
OPT_BIN="/opt/v2crack/bin"

log()  { printf '[+] %s\n' "$*"; }
info() { printf '[i] %s\n' "$*"; }
warn() { printf '[!] %s\n' "$*"; }
die()  { printf '[ERROR] %s\n' "$*" >&2; exit 1; }

detect_env() {
	[ -r /etc/openwrt_release ] || die "This installer is intended for OpenWrt."
	. /etc/openwrt_release
	info "OpenWrt: ${DISTRIB_RELEASE:-unknown} (${DISTRIB_TARGET:-unknown} / ${DISTRIB_ARCH:-unknown})"

	if command -v apk >/dev/null 2>&1; then
		PKG_MGR="apk"
	elif command -v opkg >/dev/null 2>&1; then
		PKG_MGR="opkg"
	else
		die "Neither apk nor opkg found."
	fi
	info "Package manager: $PKG_MGR"

	case "${DISTRIB_ARCH:-$(uname -m)}" in
		mipsel*|mips32le*)
			XRAY_ARCH="mips32le"
			SING_ARCH="mipsle-softfloat"
			;;
		mips64el*)
			XRAY_ARCH="mips64le"
			SING_ARCH="mips64le"
			;;
		mips_*)
			XRAY_ARCH="mips32"
			SING_ARCH="mips-softfloat"
			;;
		aarch64*|arm64*)
			XRAY_ARCH="arm64-v8a"
			SING_ARCH="arm64"
			;;
		arm_*|armv7*)
			XRAY_ARCH="arm32-v7a"
			SING_ARCH="armv7"
			;;
		x86_64*|amd64*)
			XRAY_ARCH="64"
			SING_ARCH="amd64"
			;;
		*)
			die "Unsupported architecture: ${DISTRIB_ARCH:-$(uname -m)}"
			;;
	esac
	info "Detected core arch: xray=$XRAY_ARCH, sing-box=$SING_ARCH"
}

pkg_update() {
	log "Updating package lists..."
	if [ "$PKG_MGR" = "apk" ]; then
		apk update
	else
		opkg update
	fi
}

pkg_install() {
	if [ "$PKG_MGR" = "apk" ]; then
		apk add "$@"
	else
		opkg install "$@"
	fi
}

install_deps() {
	log "Installing required OpenWrt dependencies..."
	pkg_install curl ca-bundle ucode kmod-nft-tproxy kmod-nft-bridge kmod-tun unzip || warn "Some optional packages failed to install."
}

fetch_text() {
	if command -v curl >/dev/null 2>&1; then
		curl -fsSL --max-time 20 "$1"
	else
		wget -qO- "$1"
	fi
}

fetch_file() {
	if command -v curl >/dev/null 2>&1; then
		curl -fL --max-time 120 -o "$2" "$1"
	else
		wget -O "$2" "$1"
	fi
}

install_xray() {
	mkdir -p "$OPT_BIN"
	if [ -x /usr/bin/xray ] || [ -x "$OPT_BIN/xray" ]; then
		info "Xray already installed."
		return 0
	fi
	log "Trying OpenWrt repository package xray-core (recommended, softfloat-safe)..."
	if pkg_install xray-core v2ray-geoip v2ray-geosite 2>/dev/null || pkg_install xray-core 2>/dev/null; then
		if [ -x /usr/bin/xray ]; then
			log "Installed Xray from OpenWrt repo: $(/usr/bin/xray version | head -n 1)"
			return 0
		fi
	fi
	log "Fetching latest Xray-core ($XRAY_ARCH) from GitHub..."
	local tag url tmpzip
	tag="$(fetch_text "$XRAY_API" | sed -n 's/.*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
	[ -n "$tag" ] || die "Could not determine latest Xray-core release tag."
	url="https://github.com/XTLS/Xray-core/releases/download/${tag}/Xray-linux-${XRAY_ARCH}.zip"
	tmpzip="/tmp/xray-${tag}.zip"
	fetch_file "$url" "$tmpzip"
	unzip -o "$tmpzip" xray geoip.dat geosite.dat -d "$OPT_BIN" >/dev/null
	chmod +x "$OPT_BIN/xray"
	rm -f "$tmpzip"
	log "Installed Xray: $($OPT_BIN/xray version | head -n 1)"
}

install_singbox() {
	mkdir -p "$OPT_BIN"
	if [ -x "$OPT_BIN/sing-box" ]; then
		info "sing-box already installed at $OPT_BIN/sing-box"
		return 0
	fi
	log "Fetching latest sing-box ($SING_ARCH)..."
	local tag ver url tmptgz
	tag="$(fetch_text "$SINGBOX_API" | sed -n 's/.*"tag_name":[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
	[ -n "$tag" ] || { warn "Could not determine latest sing-box tag; skipping."; return 0; }
	ver="${tag#v}"
	url="https://github.com/SagerNet/sing-box/releases/download/${tag}/sing-box-${ver}-linux-${SING_ARCH}.tar.gz"
	tmptgz="/tmp/sing-box-${ver}.tar.gz"
	fetch_file "$url" "$tmptgz"
	tar -xzf "$tmptgz" -C /tmp "sing-box-${ver}-linux-${SING_ARCH}/sing-box"
	mv "/tmp/sing-box-${ver}-linux-${SING_ARCH}/sing-box" "$OPT_BIN/sing-box"
	chmod +x "$OPT_BIN/sing-box"
	rm -rf "/tmp/sing-box-${ver}-linux-${SING_ARCH}" "$tmptgz"
	log "Installed sing-box: $($OPT_BIN/sing-box version | head -n 1)"
}

reload_luci() {
	log "Clearing LuCI cache and reloading rpcd..."
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache 2>/dev/null || true
	[ -f /lib/apk/db/installed ] && touch /lib/apk/db/installed 2>/dev/null || true
	[ -f /usr/lib/opkg/status ] && touch /usr/lib/opkg/status 2>/dev/null || true
	[ -x /etc/init.d/rpcd ] && /etc/init.d/rpcd restart >/dev/null 2>&1 || true
	[ -x /etc/init.d/uhttpd ] && /etc/init.d/uhttpd restart >/dev/null 2>&1 || true
}

main() {
	detect_env
	pkg_update
	install_deps
	install_xray
	if [ "$1" = "--with-singbox" ]; then
		install_singbox
	else
		info "Skipping sing-box download by default to save router flash (re-run with --with-singbox to add it)."
	fi
	reload_luci
	echo ""
	log "V2Crack OpenWrt dependencies and core are ready!"
	info "Service stays DISABLED until you select a server and click Connect in LuCI -> Services -> V2Crack."
	info "Note: Re-login to LuCI (Log out -> Log in) if the menu entry does not appear immediately."
}

main "$@"
