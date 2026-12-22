#!/bin/sh
# V2Crack OpenWrt nftables (fw4) firewall helper
# Dedicated table "inet v2crack" and routing table 100 — never modifies fw4 rules,
# never hijacks router-local addresses (SSH/LuCI stay reachable even if core fails).

TABLE_NAME="v2crack"
ROUTE_TABLE="100"
FWMARK="0x1"
BYPASS_MARK="0xff"

fw_log() {
	printf '[%s] [firewall] [%s] %s\n' "$(date '+%H:%M:%S')" "$1" "$2"
}

detect_wan_iface() {
	local dev=""
	# Prefer UCI/ubus WAN l3_device so boot-time races never pick br-lan
	dev="$(ubus call network.interface.wan status 2>/dev/null | sed -n 's/.*"l3_device"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)"
	if [ -z "$dev" ]; then
		dev="$(ubus call network.interface.wan status 2>/dev/null | sed -n 's/.*"device"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n1)"
	fi
	if [ -z "$dev" ]; then
		dev="$(ip route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="dev"){print $(i+1); exit}}')"
	fi
	case "$dev" in
		""|lo|br-lan|lan*|v2crack*) echo "" ;;
		*) echo "$dev" ;;
	esac
}

build_iface_set_csv() {
	# Converts comma/space-separated interface names into nft quoted list: "wan", "lan1"
	local raw="$1"
	local out=""
	local item
	for item in $(echo "$raw" | tr ',' ' '); do
		[ -n "$item" ] || continue
		case "$item" in
			*[!a-zA-Z0-9._-]*) continue ;;
		esac
		if [ -z "$out" ]; then
			out="\"$item\""
		else
			out="$out, \"$item\""
		fi
	done
	echo "$out"
}

build_ip_set_csv() {
	# Converts comma/space-separated IPv4/CIDR into nft list: 192.168.1.50, 192.168.1.60
	local raw="$1"
	local out="" item
	for item in $(echo "$raw" | tr ',' ' '); do
		[ -n "$item" ] || continue
		case "$item" in
			*.* ) ;;
			* ) continue ;;
		esac
		case "$item" in
			*[!0-9./]*) continue ;;
		esac
		if [ -z "$out" ]; then
			out="$item"
		else
			out="$out, $item"
		fi
	done
	echo "$out"
}

build_ip6_set_csv() {
	# Converts comma/space-separated IPv6/CIDR into nft list (and resolves IPv6 neighbors of IPv4 clients)
	local raw="$1"
	local out="" item mac v6
	for item in $(echo "$raw" | tr ',' ' '); do
		[ -n "$item" ] || continue
		case "$item" in
			*:*)
				case "$item" in
					*[!0-9a-fA-F:/]*) continue ;;
				esac
				case ", $out," in
					*", $item,"*) ;;
					*) out="${out:+$out, }$item" ;;
				esac
				;;
			*.*)
				case "$item" in
					*/*|*[!0-9.]*) continue ;;
				esac
				mac="$(ip -4 neigh show "$item" 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="lladdr"){print $(i+1); exit}}')"
				[ -n "$mac" ] || continue
				for v6 in $(ip -6 neigh show 2>/dev/null | awk -v m="$mac" 'tolower($0) ~ tolower(m) && $1 !~ /^fe80:/ {print $1}'); do
					case "$v6" in
						*[!0-9a-fA-F:]*) continue ;;
					esac
					case ", $out," in
						*", $v6,"*) ;;
						*) out="${out:+$out, }$v6" ;;
					esac
				done
				;;
		esac
	done
	echo "$out"
}

stop_fw() {
	nft delete table inet "$TABLE_NAME" 2>/dev/null
	nft delete table bridge "${TABLE_NAME}_br" 2>/dev/null
	ip rule del to 127.0.0.0/8 lookup local pref 80 2>/dev/null
	ip rule del fwmark "$FWMARK" lookup "$ROUTE_TABLE" 2>/dev/null
	ip rule del not fwmark "$BYPASS_MARK" lookup "$ROUTE_TABLE" 2>/dev/null
	ip rule del lookup main suppress_prefixlength 0 pref 90 2>/dev/null
	ip route flush table "$ROUTE_TABLE" 2>/dev/null
	ip -6 rule del fwmark "$FWMARK" lookup "$ROUTE_TABLE" 2>/dev/null
	ip -6 rule del not fwmark "$BYPASS_MARK" lookup "$ROUTE_TABLE" 2>/dev/null
	ip -6 rule del lookup main suppress_prefixlength 0 pref 90 2>/dev/null
	ip -6 route flush table "$ROUTE_TABLE" 2>/dev/null
	fw_log "INFO" "nftables rules and policy routes cleaned up"
	return 0
}

collect_bridge_ports() {
	# Echoes space-separated bridge slave ports from raw list
	local raw="$1"
	local out="" item
	for item in $(echo "$raw" | tr ',' ' '); do
		[ -n "$item" ] || continue
		if [ -L "/sys/class/net/$item/master" ]; then
			out="$out $item"
		fi
	done
	echo "$out"
}

collect_bridge_masters() {
	# Echoes unique master bridge names (e.g. br-lan) for slave ports in raw list
	local raw="$1"
	local out="" item master
	for item in $(echo "$raw" | tr ',' ' '); do
		[ -n "$item" ] || continue
		if [ -L "/sys/class/net/$item/master" ]; then
			master="$(basename "$(readlink "/sys/class/net/$item/master")")"
			case " $out " in
				*" $master "*) ;;
				*) out="$out $master" ;;
			esac
		fi
	done
	echo "$out"
}

apply_bridge_filter() {
	local iface_mode="$1"
	local selected_raw="$2"
	local br_ports br_csv br_rule
	br_ports="$(collect_bridge_ports "$selected_raw")"
	br_csv="$(build_iface_set_csv "$br_ports")"
	[ -n "$br_csv" ] || return 0

	if [ "$iface_mode" = "include" ]; then
		br_rule="iifname != { $br_csv } meta mark set $BYPASS_MARK"
	else
		br_rule="iifname { $br_csv } meta mark set $BYPASS_MARK"
	fi

	nft -f - <<EOF 2>/dev/null
table bridge ${TABLE_NAME}_br {
	chain prerouting {
		type filter hook prerouting priority -300; policy accept;
		$br_rule
	}
}
EOF
	if [ $? -eq 0 ]; then
		fw_log "INFO" "Bridge port filter active (mode=$iface_mode, ports=$br_csv)"
	else
		fw_log "WARN" "Bridge port filter unavailable (install kmod-nft-bridge for per-LAN/Wi-Fi port filtering)"
	fi
}

start_tproxy() {
	local tproxy_port="${1:-12345}"
	local iface_mode="${2:-exclude}"
	local auto_wan="${3:-1}"
	local selected_raw="${4:-}"
	local block_quic="${5:-0}"
	local bypass_clients_raw="${6:-}"

	stop_fw >/dev/null 2>&1

	local wan_dev=""
	[ "$auto_wan" = "1" ] && wan_dev="$(detect_wan_iface)"

	local combined="$selected_raw"
	if [ "$iface_mode" = "exclude" ] && [ -n "$wan_dev" ]; then
		combined="$wan_dev $combined"
	elif [ "$iface_mode" = "include" ]; then
		local br_masters
		br_masters="$(collect_bridge_masters "$selected_raw")"
		[ -n "$br_masters" ] && combined="$combined $br_masters"
	fi
	local iface_list
	iface_list="$(build_iface_set_csv "$combined")"

	local iface_rule=""
	if [ "$iface_mode" = "include" ]; then
		if [ -n "$iface_list" ]; then
			iface_rule="iifname != { $iface_list } return"
		else
			fw_log "WARN" "Explicit include mode has no selected interfaces; no traffic will be proxied"
			iface_rule="return"
		fi
	else
		if [ -n "$iface_list" ]; then
			iface_rule="iifname { $iface_list } return"
		fi
	fi

	apply_bridge_filter "$iface_mode" "$selected_raw"

	local bypass_ip_list bypass_ip_rule="" bypass_ip6_list bypass_ip6_rule=""
	bypass_ip_list="$(build_ip_set_csv "$bypass_clients_raw")"
	if [ -n "$bypass_ip_list" ]; then
		bypass_ip_rule="ip saddr { $bypass_ip_list } return"
	fi
	bypass_ip6_list="$(build_ip6_set_csv "$bypass_clients_raw")"
	if [ -n "$bypass_ip6_list" ]; then
		bypass_ip6_rule="ip6 saddr { $bypass_ip6_list } return"
	fi

	local quic_rule=""
	if [ "$block_quic" = "1" ]; then
		quic_rule="udp dport 443 reject"
	fi

	ip rule add fwmark "$FWMARK" lookup "$ROUTE_TABLE" pref 100
	ip route replace local 0.0.0.0/0 dev lo table "$ROUTE_TABLE"
	ip -6 rule add fwmark "$FWMARK" lookup "$ROUTE_TABLE" pref 100 2>/dev/null
	ip -6 route replace local ::/0 dev lo table "$ROUTE_TABLE" 2>/dev/null

	nft -f - <<EOF
table inet $TABLE_NAME {
	set bypass_v4 {
		type ipv4_addr
		flags interval
		elements = {
			0.0.0.0/8,
			10.0.0.0/8,
			100.64.0.0/10,
			127.0.0.0/8,
			169.254.0.0/16,
			172.16.0.0/12,
			192.168.0.0/16,
			224.0.0.0/4,
			240.0.0.0/4
		}
	}

	set bypass_v6 {
		type ipv6_addr
		flags interval
		elements = {
			::/128,
			::1/128,
			fc00::/7,
			fe80::/10,
			ff00::/8
		}
	}

	chain prerouting {
		type filter hook prerouting priority mangle; policy accept;
		meta mark $BYPASS_MARK return
		$bypass_ip_rule
		$bypass_ip6_rule
		fib daddr type local return
		udp dport 53 return
		tcp dport 53 return
		ip daddr @bypass_v4 return
		ip6 daddr @bypass_v6 return
		$iface_rule
		$quic_rule
		meta nfproto ipv4 meta l4proto { tcp, udp } meta mark set $FWMARK tproxy ip to :$tproxy_port accept
		meta nfproto ipv6 meta l4proto { tcp, udp } meta mark set $FWMARK tproxy ip6 to :$tproxy_port accept
	}
}
EOF
	fw_log "INFO" "TProxy rules applied (port=$tproxy_port, mode=$iface_mode, wan=${wan_dev:-none}, block_quic=$block_quic)"
}

start_tun() {
	local tun_name="${1:-v2crack0}"
	local iface_mode="${2:-exclude}"
	local auto_wan="${3:-1}"
	local selected_raw="${4:-}"
	local block_quic="${5:-0}"
	local bypass_clients_raw="${6:-}"

	stop_fw >/dev/null 2>&1

	local i=0
	while [ "$i" -lt 40 ]; do
		ip link show "$tun_name" >/dev/null 2>&1 && break
		/usr/bin/ucode -e 'sleep(250)' 2>/dev/null || sleep 1
		i=$((i + 1))
	done

	if ! ip link show "$tun_name" >/dev/null 2>&1; then
		fw_log "ERROR" "TUN interface $tun_name did not appear within 10s"
		return 1
	fi

	ip link set dev "$tun_name" up 2>/dev/null
	ip rule add to 127.0.0.0/8 lookup local pref 80
	ip rule add lookup main suppress_prefixlength 0 pref 90
	ip rule add not fwmark "$BYPASS_MARK" lookup "$ROUTE_TABLE" pref 100
	ip route replace default dev "$tun_name" table "$ROUTE_TABLE"

	local wan_dev=""
	[ "$auto_wan" = "1" ] && wan_dev="$(detect_wan_iface)"

	local tun_combined="$selected_raw"
	if [ "$iface_mode" = "exclude" ] && [ -n "$wan_dev" ]; then
		tun_combined="$wan_dev $tun_combined"
	elif [ "$iface_mode" = "include" ]; then
		local br_masters
		br_masters="$(collect_bridge_masters "$selected_raw")"
		[ -n "$br_masters" ] && tun_combined="$tun_combined $br_masters"
	fi
	local iface_list
	iface_list="$(build_iface_set_csv "$tun_combined")"
	apply_bridge_filter "$iface_mode" "$selected_raw"
	local bypass_mark_rule=""
	if [ "$iface_mode" = "exclude" ] && [ -n "$iface_list" ]; then
		bypass_mark_rule="iifname { $iface_list } meta mark set $BYPASS_MARK return"
	elif [ "$iface_mode" = "include" ]; then
		if [ -n "$iface_list" ]; then
			bypass_mark_rule="iifname != { $iface_list } meta mark set $BYPASS_MARK return"
		else
			bypass_mark_rule="meta mark set $BYPASS_MARK return"
		fi
	fi

	local bypass_ip_list bypass_ip_rule="" bypass_ip6_list bypass_ip6_rule=""
	bypass_ip_list="$(build_ip_set_csv "$bypass_clients_raw")"
	if [ -n "$bypass_ip_list" ]; then
		bypass_ip_rule="ip saddr { $bypass_ip_list } meta mark set $BYPASS_MARK return"
	fi
	bypass_ip6_list="$(build_ip6_set_csv "$bypass_clients_raw")"
	if [ -n "$bypass_ip6_list" ]; then
		bypass_ip6_rule="ip6 saddr { $bypass_ip6_list } meta mark set $BYPASS_MARK return"
	fi

	local quic_rule=""
	if [ "$block_quic" = "1" ]; then
		quic_rule="udp dport 443 reject"
	fi

	nft -f - <<EOF
table inet $TABLE_NAME {
	chain prerouting {
		type filter hook prerouting priority mangle; policy accept;
		meta mark $BYPASS_MARK return
		$bypass_ip_rule
		$bypass_ip6_rule
		fib daddr type local meta mark set $BYPASS_MARK return
		udp dport 53 meta mark set $BYPASS_MARK return
		tcp dport 53 meta mark set $BYPASS_MARK return
		$bypass_mark_rule
		$quic_rule
	}
	chain forward {
		type filter hook forward priority filter; policy accept;
		iifname "$tun_name" accept
		oifname "$tun_name" accept
	}
}
EOF
	fw_log "INFO" "TUN rules applied (dev=$tun_name, mode=$iface_mode, wan=${wan_dev:-none}, block_quic=$block_quic)"
}

case "$1" in
	start)
		if [ "$2" = "tun" ]; then
			start_tun "$4" "$5" "$6" "$7" "$8" "$9"
		else
			start_tproxy "$3" "$5" "$6" "$7" "$8" "$9"
		fi
		;;
	stop)
		stop_fw
		;;
	*)
		echo "Usage: $0 {start <tproxy|tun> <tproxy_port> <tun_name> <iface_mode> <auto_wan> <selected_ifaces> <block_quic>|stop}" >&2
		exit 1
		;;
esac
