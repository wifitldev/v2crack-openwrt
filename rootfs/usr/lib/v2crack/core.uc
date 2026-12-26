#!/usr/bin/ucode
'use strict';

import * as fs from 'fs';
import { cursor } from 'uci';

const APP_VERSION = '1.0.0';
const CONF_DIR = '/etc/v2crack';
const CATALOG_PATH = '/etc/v2crack/profiles.json';
const LOG_PATH = '/tmp/v2crack.log';
const RUN_CFG_PATH = '/var/run/v2crack/config.json';
const COMMUNITY_URL = 'https://junify.fun/subs';
const LOCAL_GROUP = 'local';
const CRON_FILE = '/etc/crontabs/root';
const CRON_TAG = '# v2crack-auto-update';

function ensure_dirs() {
	fs.mkdir(CONF_DIR);
	fs.mkdir('/var/run/v2crack');
	fs.mkdir('/opt/v2crack');
	fs.mkdir('/opt/v2crack/bin');
}

function shell_quote(s) {
	return "'" + replace('' + (s ?? ''), /'/g, "'\\''") + "'";
}

function run_cmd(cmd) {
	let p = fs.popen(cmd, 'r');
	if (!p) return { code: -1, out: '' };
	let out = p.read('all') ?? '';
	let code = p.close();
	return { code: code ?? 0, out: out };
}

function append_log(msg, comp, level) {
	let ts = trim(run_cmd("date '+%H:%M:%S'").out);
	let tag = comp || 'v2crack';
	let lvl = level || 'INFO';
	let line = '[' + ts + '] [' + tag + '] [' + lvl + '] ' + msg + '\n';
	let f = fs.open(LOG_PATH, 'a');
	if (f) {
		f.write(line);
		f.close();
	}
}

function debug_log(enabled, msg, comp) {
	if (enabled) append_log(msg, comp || 'v2crack', 'DEBUG');
}

function strip_bom(s) {
	s = '' + (s ?? '');
	if (substr(s, 0, 3) === '\xef\xbb\xbf') return substr(s, 3);
	return s;
}

function b64_decode_flex(input) {
	let clean = replace(strip_bom(input), /\s+/g, '');
	clean = replace(clean, /-/g, '+');
	clean = replace(clean, /_/g, '/');
	let rem = length(clean) % 4;
	if (rem === 2) clean += '==';
	else if (rem === 3) clean += '=';
	return b64dec(clean);
}

function url_decode(s) {
	if (s == null) return '';
	return replace('' + s, /%([0-9A-Fa-f]{2})/g, function(m, hexStr) {
		return chr(hex(hexStr));
	});
}

function parse_query(q) {
	let res = {};
	if (!q || length(q) === 0) return res;
	if (substr(q, 0, 1) === '?') q = substr(q, 1);
	for (let part in split(q, '&')) {
		if (!length(part)) continue;
		let eq = index(part, '=');
		let k = lc(url_decode(eq < 0 ? part : substr(part, 0, eq)));
		let v = eq < 0 ? '' : url_decode(substr(part, eq + 1));
		if (!length(k)) continue;
		res[k] = exists(res, k) ? (res[k] + ',' + v) : v;
	}
	return res;
}

function parse_host_port(hp) {
	hp = trim('' + (hp ?? ''));
	if (!length(hp)) return null;
	if (substr(hp, 0, 1) === '[') {
		let rb = index(hp, ']');
		if (rb < 0) return null;
		let host = substr(hp, 1, rb - 1);
		let rest = substr(hp, rb + 1);
		let port = (substr(rest, 0, 1) === ':') ? int(substr(rest, 1)) : 0;
		return { host: host, port: port };
	}
	let colon = rindex(hp, ':');
	if (colon < 0) return { host: hp, port: 0 };
	return { host: substr(hp, 0, colon), port: int(substr(hp, colon + 1)) };
}

function make_id(str) {
	let r = run_cmd('printf %s ' + shell_quote(str) + ' | sha256sum');
	let parts = split(trim(r.out), /\s+/);
	if (length(parts) > 0 && length(parts[0]) >= 16)
		return substr(parts[0], 0, 16);
	return sprintf('%x', time());
}

function sub_group_id(url) {
	return 'sub-' + make_id(url);
}

function host_of_url(url) {
	let m = match('' + url, /^https?:\/\/([^\/:?#]+)/i);
	return m ? m[1] : 'subscription';
}

function split_csv(val) {
	if (!val) return [];
	let out = [];
	for (let item in split('' + val, ',')) {
		let t = trim(item);
		if (length(t)) push(out, t);
	}
	return out;
}

function parse_link(raw) {
	let line = trim(strip_bom(raw));
	let sep = index(line, '://');
	if (sep <= 0) return null;
	let scheme = lc(substr(line, 0, sep));
	let rest = substr(line, sep + 3);

	if (scheme === 'vmess') {
		let dec = b64_decode_flex(rest);
		if (!dec) return null;
		let obj = null;
		try { obj = json(dec); } catch (e) { return null; }
		if (type(obj) !== 'object') return null;
		let host = trim('' + (obj.add ?? ''));
		let port = int(obj.port ?? 0);
		let secret = trim('' + (obj.id ?? ''));
		if (!length(host) || port < 1 || port > 65535 || !length(secret)) return null;
		let isUuid = !!match(secret, /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);
		if (!isUuid && length(secret) > 30) return null;
		let tlsRaw = lc(trim('' + (obj.tls ?? 'none')));
		let sec = (tlsRaw === 'tls' || tlsRaw === '1' || tlsRaw === 'true') ? 'tls' : 'none';
		let net = lc(trim('' + (obj.net ?? 'tcp')));
		if (net === 'raw') net = 'tcp';
		if (net === 'splithttp') net = 'xhttp';
		if (net === 'mkcp') net = 'kcp';
		return {
			kind: 'vmess',
			name: trim('' + (obj.ps ?? host)) || host,
			host: host,
			port: port,
			secret: secret,
			transport: net,
			security: sec,
			options: {
				alterId: int(obj.aid ?? 0),
				cipher: trim('' + (obj.scy ?? 'auto')) || 'auto',
				host: trim('' + (obj.host ?? '')),
				path: trim('' + (obj.path ?? '')),
				serviceName: trim('' + (obj.path ?? '')),
				sni: trim('' + (obj.sni ?? '')),
				fp: trim('' + (obj.fp ?? '')),
				alpn: trim('' + (obj.alpn ?? '')),
				headerType: trim('' + (obj.type ?? 'none'))
			}
		};
	}

	if (scheme === 'ss') {
		let fragIdx = index(rest, '#');
		let name = '';
		if (fragIdx >= 0) {
			name = url_decode(substr(rest, fragIdx + 1));
			rest = substr(rest, 0, fragIdx);
		}
		let qIdx = index(rest, '?');
		if (qIdx >= 0) {
			let q = parse_query(substr(rest, qIdx + 1));
			if (length(q.plugin ?? '') > 0) return null;
			rest = substr(rest, 0, qIdx);
		}
		rest = replace(rest, /\/+$/, '');
		if (index(rest, '@') < 0) {
			let d = b64_decode_flex(rest);
			if (!d) return null;
			rest = d;
		}
		let at = rindex(rest, '@');
		if (at <= 0) return null;
		let auth = url_decode(substr(rest, 0, at));
		if (index(auth, ':') < 0) {
			let d = b64_decode_flex(auth);
			if (!d) return null;
			auth = d;
		}
		let col = index(auth, ':');
		let hp = parse_host_port(substr(rest, at + 1));
		if (col <= 0 || !hp || !length(hp.host) || hp.port < 1 || hp.port > 65535) return null;
		return {
			kind: 'ss',
			name: trim(name) || hp.host,
			host: hp.host,
			port: hp.port,
			secret: substr(auth, col + 1),
			transport: 'tcp',
			security: 'none',
			options: { cipher: substr(auth, 0, col) }
		};
	}

	if (scheme === 'vless' || scheme === 'trojan' || scheme === 'hysteria2' || scheme === 'hy2' || scheme === 'wireguard') {
		let fragIdx = index(rest, '#');
		let name = '';
		if (fragIdx >= 0) {
			name = url_decode(substr(rest, fragIdx + 1));
			rest = substr(rest, 0, fragIdx);
		}
		let qIdx = index(rest, '?');
		let opts = {};
		if (qIdx >= 0) {
			opts = parse_query(substr(rest, qIdx + 1));
			rest = substr(rest, 0, qIdx);
		}
		let at = rindex(rest, '@');
		if (at <= 0) return null;
		let secret = url_decode(substr(rest, 0, at));
		let hostPart = substr(rest, at + 1);
		let slashIdx = index(hostPart, '/');
		if (slashIdx >= 0) hostPart = substr(hostPart, 0, slashIdx);
		let hp = parse_host_port(hostPart);
		let isHy2 = (scheme === 'hysteria2' || scheme === 'hy2');
		if (!hp || !length(hp.host) || !length(secret)) return null;
		let port = (isHy2 && hp.port === 0) ? 443 : hp.port;
		if (port < 1 || port > 65535) return null;

		if (scheme === 'vless') {
			let isUuid = !!match(secret, /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);
			if (!isUuid && length(secret) > 30) return null;
		}

		let transport = lc(trim(opts.type ?? 'tcp'));
		if (transport === 'raw') transport = 'tcp';
		if (transport === 'splithttp') transport = 'xhttp';
		if (transport === 'mkcp') transport = 'kcp';
		let security = lc(trim(opts.security ?? (scheme === 'trojan' ? 'tls' : 'none')));
		if (isHy2) {
			transport = 'quic';
			security = 'tls';
		} else if (scheme === 'wireguard') {
			transport = 'udp';
			security = 'wireguard';
		}
		if (security === 'reality' && !length(opts.pbk ?? '')) return null;
		if (!isHy2 && scheme !== 'wireguard') {
			let okNet = (transport === 'tcp' || transport === 'ws' || transport === 'grpc' || transport === 'xhttp' || transport === 'httpupgrade' || transport === 'kcp' || transport === 'h2' || transport === 'http');
			let okSec = (security === 'none' || security === 'tls' || security === 'reality');
			if (!okNet || !okSec) return null;
		}

		return {
			kind: isHy2 ? 'hysteria2' : scheme,
			name: trim(name) || hp.host,
			host: hp.host,
			port: port,
			secret: secret,
			transport: transport,
			security: security,
			options: opts
		};
	}

	return null;
}

function load_catalog() {
	ensure_dirs();
	let data = null;
	let raw = fs.readfile(CATALOG_PATH);
	if (raw) {
		try { data = json(raw); } catch (e) { data = null; }
	}
	if (type(data) !== 'object') data = {};
	if (type(data.profiles) !== 'array') data.profiles = [];
	if (type(data.groups) !== 'array') data.groups = [];

	let commId = sub_group_id(COMMUNITY_URL);
	let hasComm = false;
	for (let g in data.groups) {
		if (g.url === COMMUNITY_URL || g.id === commId) {
			g.id = commId;
			g.url = COMMUNITY_URL;
			g.name = 'Community';
			g.locked = true;
			g.pinned = true;
			hasComm = true;
			break;
		}
	}
	if (!hasComm) {
		push(data.groups, {
			id: commId,
			name: 'Community',
			url: COMMUNITY_URL,
			pinned: true,
			locked: true,
			upload: null,
			download: null,
			total: null,
			expire: null,
			update_interval_hours: null,
			last_updated: null
		});
	}
	return data;
}

function save_catalog(cat) {
	ensure_dirs();
	let tmp = CATALOG_PATH + '.tmp';
	fs.writefile(tmp, sprintf('%J', cat));
	fs.rename(tmp, CATALOG_PATH);
}

function get_uci_settings() {
	let u = cursor();
	u.load('v2crack');
	let get = (k, def) => {
		let v = u.get('v2crack', 'main', k);
		return (v == null || v === '') ? def : v;
	};
	let debugLogs = get('debug_logs', '0') === '1';
	return {
		enabled: get('enabled', '0') === '1',
		core: get('core', 'xray'),
		mode: get('mode', 'tproxy'),
		active_profile: get('active_profile', ''),
		tproxy_port: int(get('tproxy_port', '12345')),
		socks_port: int(get('socks_port', '10808')),
		http_port: int(get('http_port', '10809')),
		tun_name: get('tun_name', 'v2crack0'),
		fingerprint: get('fingerprint', 'firefox'),
		ping_method: get('ping_method', 'proxy-get'),
		iface_mode: get('iface_mode', 'exclude'),
		auto_detect_wan: get('auto_detect_wan', '1') === '1',
		selected_ifaces: get('selected_ifaces', ''),
		bypass_clients: get('bypass_clients', ''),
		block_quic: get('block_quic', '0') === '1',
		send_hwid: get('send_hwid', '1') === '1',
		lang: get('lang', 'auto'),
		routing_mode: get('routing_mode', 'vpn'),
		routing_strategy: get('routing_strategy', 'IPIfNonMatch'),
		routing_local: get('routing_local', '1') === '1',
		routing_rules: get('routing_rules', ''),
		auto_update: get('auto_update', 'off'),
		debug_logs: debugLogs,
		log_level: debugLogs ? 'debug' : 'warning'
	};
}

function find_core_bin(core) {
	let paths = (core === 'sing-box')
		? ['/opt/v2crack/bin/sing-box', '/usr/bin/sing-box']
		: ['/opt/v2crack/bin/xray', '/usr/bin/xray'];
	for (let p in paths) {
		let st = fs.stat(p);
		if (st && st.type === 'file') return p;
	}
	return null;
}

function parse_sub_headers(hdrText) {
	let meta = { title: null, upload: null, download: null, total: null, expire: null, interval: null };
	for (let line in split(hdrText, /\r?\n/)) {
		let mUser = match(line, /^subscription-userinfo:\s*(.+)$/i);
		if (mUser) {
			for (let part in split(mUser[1], ';')) {
				let kv = split(trim(part), '=');
				if (length(kv) !== 2) continue;
				let k = lc(trim(kv[0]));
				let v = int(trim(kv[1]));
				if (k === 'upload') meta.upload = v;
				else if (k === 'download') meta.download = v;
				else if (k === 'total') meta.total = v;
				else if (k === 'expire') meta.expire = v;
			}
		}
		let mTitle = match(line, /^profile-title:\s*(.+)$/i);
		if (mTitle) {
			let t = trim(mTitle[1]);
			if (lc(substr(t, 0, 7)) === 'base64:') {
				let d = b64_decode_flex(substr(t, 7));
				if (d) t = trim(d);
			}
			if (length(t) > 90) t = trim(substr(t, 0, 90));
			if (length(t)) meta.title = t;
		}
		let mInt = match(line, /^profile-update-interval:\s*(\d+)/i);
		if (mInt) {
			let hrs = int(mInt[1]);
			if (hrs >= 1 && hrs <= 720) meta.interval = hrs;
		}
	}
	return meta;
}

function download_subscription(url) {
	let s = get_uci_settings();
	let hdrFile = '/tmp/v2crack-sub-hdr-' + time() + '.txt';
	let bodyFile = '/tmp/v2crack-sub-body-' + time() + '.txt';
	let hwidFlags = s.send_hwid ? '-H "x-hwid: 8f42b9a1c3d7e056" -H "x-device-os: Android" -H "x-ver-os: 13" -H "x-device-model: KG5n" ' : '';
	let cmd = 'curl -fsSL --compressed --max-time 15 --max-redirs 5 --max-filesize 2097152 ' +
		'-A "Happ/4.13.0" ' + hwidFlags +
		'-D ' + shell_quote(hdrFile) + ' -o ' + shell_quote(bodyFile) + ' ' + shell_quote(url) + ' 2>&1';
	let res = run_cmd(cmd);
	let hdr = fs.readfile(hdrFile) ?? '';
	let body = fs.readfile(bodyFile) ?? '';
	fs.unlink(hdrFile);
	fs.unlink(bodyFile);
	if (res.code !== 0 || !length(body)) {
		return { ok: false, error: 'Не удалось загрузить подписку по HTTPS.' };
	}
	return { ok: true, body: body, meta: parse_sub_headers(hdr) };
}

function describe_json_config(cfg) {
	let res = { kind: 'JSON', name: trim('' + (cfg.remarks ?? 'JSON-конфиг')) || 'JSON-конфиг', host: '', port: 0, security: '', transport: '' };
	if (type(cfg.outbounds) !== 'array') return res;
	for (let ob in cfg.outbounds) {
		if (type(ob) !== 'object') continue;
		let isXray = exists(ob, 'protocol');
		let proto = lc('' + (isXray ? (ob.protocol ?? '') : (ob.type ?? '')));
		if (proto === 'freedom' || proto === 'blackhole' || proto === 'direct' || proto === 'block' || proto === 'dns') continue;
		res.kind = proto || 'JSON';
		let srv = isXray ? (ob.settings ?? {}) : ob;
		if (isXray && type(srv) === 'object') {
			if (type(srv.vnext) === 'array' && length(srv.vnext) > 0) srv = srv.vnext[0];
			else if (type(srv.servers) === 'array' && length(srv.servers) > 0) srv = srv.servers[0];
		}
		if (type(srv) === 'object') {
			res.host = trim('' + (srv.address ?? srv.server ?? ''));
			res.port = int(srv.port ?? srv.server_port ?? 0);
		}
		let st = ob.streamSettings;
		if (type(st) === 'object') {
			res.security = '' + (st.security ?? 'none');
			res.transport = '' + (st.network ?? 'tcp');
		} else if (type(ob.tls) === 'object') {
			res.security = ob.tls.enabled ? (type(ob.tls.reality) === 'object' ? 'reality' : 'tls') : 'none';
			res.transport = type(ob.transport) === 'object' ? ('' + (ob.transport.type ?? 'tcp')) : 'tcp';
		}
		break;
	}
	return res;
}

function import_input(rawInput, groupName) {
	let dbg = get_uci_settings().debug_logs;
	let text = trim(strip_bom(rawInput));
	if (!length(text)) return { ok: false, error: 'Вставь ссылку на сервер, JSON или HTTPS-подписку.' };

	let subUrl = null;
	let subMeta = null;
	if (index(text, '\n') < 0 && match(text, /^https:\/\//i)) {
		if (match(text, /^https:\/\/[^\/]*@/i))
			return { ok: false, error: 'Ссылка на подписку не должна содержать логин/пароль.' };
		subUrl = text;
		append_log('Subscription download started (User-Agent: Happ/4.13.0).');
		let dl = download_subscription(subUrl);
		if (!dl.ok) {
			append_log('Subscription download failed: ' + dl.error);
			return dl;
		}
		text = trim(strip_bom(dl.body));
		subMeta = dl.meta;
		debug_log(dbg, 'Subscription response received: ' + length(dl.body) + ' bytes.');
	}

	let wasBase64 = false;
	if (index(text, '://') < 0 && substr(text, 0, 1) !== '{' && substr(text, 0, 1) !== '[' && !match(text, /^<!doctype|^<html/i)) {
		let dec = b64_decode_flex(text);
		if (dec && length(trim(dec)) > 0) {
			text = trim(strip_bom(dec));
			wasBase64 = true;
		}
	}

	let fmt = (substr(text, 0, 1) === '{' || substr(text, 0, 1) === '[') ? 'JSON' : (wasBase64 ? 'Base64 link list' : 'link list');
	debug_log(dbg, 'Import format detected: ' + fmt + ' (' + length(text) + ' bytes).');

	let candidates = [];
	let skipped = 0;
	let seenSchemes = {};

	if (substr(text, 0, 1) === '{' || substr(text, 0, 1) === '[') {
		let parsedJson = null;
		try { parsedJson = json(text); } catch (e) { parsedJson = null; }
		let items = (type(parsedJson) === 'array') ? parsedJson : (type(parsedJson) === 'object' ? [parsedJson] : []);
		let jIdx = 0;
		for (let item in items) {
			jIdx++;
			if (type(item) === 'object' && type(item.outbounds) === 'array') {
				let desc = describe_json_config(item);
				push(candidates, {
					is_json: true,
					node: { kind: desc.kind, name: desc.name, host: desc.host, port: desc.port, security: desc.security, transport: desc.transport, options: {} },
					source: sprintf('%J', item)
				});
			} else {
				skipped++;
				debug_log(dbg, 'Skipped JSON entry #' + jIdx + ': missing outbounds array.');
			}
		}
	} else {
		let lineNo = 0;
		for (let line in split(text, /\r?\n/)) {
			lineNo++;
			let item = trim(strip_bom(line));
			if (!length(item) || substr(item, 0, 1) === '#') continue;
			let sep = index(item, '://');
			let sc = (sep > 0 && sep <= 20) ? lc(substr(item, 0, sep)) : 'text';
			let parsed = parse_link(item);
			if (parsed) {
				push(candidates, { is_json: false, node: parsed, source: item });
			} else {
				skipped++;
				seenSchemes[sc] = (seenSchemes[sc] ?? 0) + 1;
				let reason = (sc === 'vless' || sc === 'vmess' || sc === 'trojan' || sc === 'ss' || sc === 'hysteria2' || sc === 'hy2' || sc === 'wireguard')
					? (sc + ' — invalid link or unsupported transport/parameters')
					: ('unsupported scheme "' + sc + '"');
				debug_log(dbg, 'Skipped line #' + lineNo + ': ' + reason + '.');
			}
			if (length(candidates) + skipped >= 1000) break;
		}
	}

	if (length(candidates) === 0) {
		let hint = '';
		if (match(text, /^<!doctype|^<html/i)) hint = ' (сервер вернул HTML-страницу вместо подписки)';
		else if (match(text, /(^|\n)proxies:/)) hint = ' (ответ в формате Clash YAML — нужна V2Ray/Xray подписка)';
		else if (substr(text, 0, 1) === '{' || substr(text, 0, 1) === '[') hint = ' (JSON без поддерживаемых outbounds)';
		else if (length(keys(seenSchemes)) > 0) hint = ' (неподдерживаемый формат: ' + join(', ', keys(seenSchemes)) + ')';
		else hint = ' (пустой или нераспознанный ответ, ' + length(text) + ' байт' + (wasBase64 ? ', base64' : '') + ')';
		append_log('Import found 0 profiles' + hint);
		return { ok: false, error: 'Поддерживаемых профилей не найдено' + hint + '.' };
	}

	let cat = load_catalog();
	let targetGroup = LOCAL_GROUP;

	if (subUrl) {
		targetGroup = sub_group_id(subUrl);
		let grp = null;
		for (let g in cat.groups) {
			if (g.id === targetGroup || g.url === subUrl) { grp = g; break; }
		}
		if (grp) targetGroup = grp.id;
		if (!grp) {
			grp = {
				id: targetGroup,
				name: trim('' + (groupName ?? '')) || (subMeta?.title ?? host_of_url(subUrl)),
				url: subUrl,
				pinned: false,
				locked: false,
				upload: null, download: null, total: null, expire: null,
				update_interval_hours: null, last_updated: null
			};
			push(cat.groups, grp);
		} else if (!grp.locked && subMeta?.title && grp.name === host_of_url(subUrl)) {
			grp.name = subMeta.title;
		}
		if (subMeta) {
			if (subMeta.upload != null || subMeta.download != null || subMeta.total != null || subMeta.expire != null) {
				grp.upload = subMeta.upload;
				grp.download = subMeta.download;
				grp.total = subMeta.total;
				grp.expire = subMeta.expire;
			}
			if (subMeta.interval != null) grp.update_interval_hours = subMeta.interval;
		}
		grp.last_updated = time();
	}

	let existingBySrc = {};
	for (let p in cat.profiles) {
		if ((p.subscription ?? null) === subUrl)
			existingBySrc[p.source] = p;
	}

	let seenSources = {};
	let added = 0;
	let duplicate = 0;
	let order = 0;
	for (let c in candidates) {
		if (exists(seenSources, c.source)) continue;
		seenSources[c.source] = true;
		if (exists(existingBySrc, c.source)) {
			existingBySrc[c.source].sub_order = order++;
			duplicate++;
		} else {
			push(cat.profiles, {
				id: make_id((subUrl ?? 'local') + '|' + c.source),
				name: c.node.name,
				protocol: c.node.kind,
				security: c.node.kind === 'ss' ? (c.node.options.cipher ?? 'none') : c.node.security,
				transport: c.node.transport,
				host: c.node.host,
				port: c.node.port,
				is_json: !!c.is_json,
				source: c.source,
				group: targetGroup,
				subscription: subUrl,
				sub_order: order++,
				pinned: false
			});
			added++;
		}
	}

	if (subUrl && length(candidates) > 0) {
		cat.profiles = filter(cat.profiles, (p) => {
			if (p.subscription !== subUrl && p.group !== targetGroup) return true;
			return exists(seenSources, p.source);
		});
	}

	save_catalog(cat);
	append_log('Import finished: added=' + added + ' dup=' + duplicate + ' skipped=' + skipped);
	return { ok: true, added: added, duplicate: duplicate, skipped: skipped, group: targetGroup };
}

function build_xray_outbound(node, fp, mark) {
	let opts = node.options ?? {};
	let proto = node.kind === 'ss' ? 'shadowsocks' : (node.kind === 'hysteria2' ? 'hysteria' : node.kind);
	let settings = {};

	if (node.kind === 'vless') {
		settings = {
			address: node.host,
			port: node.port,
			id: node.secret,
			encryption: opts.encryption || 'none'
		};
		if (length(opts.flow ?? '')) settings.flow = opts.flow;
	} else if (node.kind === 'vmess') {
		settings = {
			vnext: [{
				address: node.host,
				port: node.port,
				users: [{ id: node.secret, security: opts.cipher || 'auto', alterId: int(opts.alterId ?? 0) }]
			}]
		};
	} else if (node.kind === 'trojan') {
		settings = { servers: [{ address: node.host, port: node.port, password: node.secret }] };
	} else if (node.kind === 'ss') {
		settings = { servers: [{ address: node.host, port: node.port, password: node.secret, method: opts.cipher || 'aes-128-gcm' }] };
	} else if (node.kind === 'hysteria2') {
		settings = { version: 2, address: node.host, port: node.port };
	} else if (node.kind === 'wireguard') {
		let epHost = index(node.host, ':') >= 0 ? ('[' + node.host + ']') : node.host;
		let peer = {
			endpoint: epHost + ':' + node.port,
			publicKey: opts.publickey || '',
			allowedIPs: split_csv(opts.allowedips || '0.0.0.0/0,::/0')
		};
		if (length(opts.presharedkey ?? '')) peer.preSharedKey = opts.presharedkey;
		settings = {
			secretKey: node.secret,
			address: split_csv(opts.address || '10.0.0.2/32'),
			mtu: int(opts.mtu ?? 1420),
			peers: [peer]
		};
	}

	let stream = (node.kind === 'wireguard') ? {} : { network: node.transport, security: node.security };
	if (mark) stream.sockopt = { mark: mark };

	if (node.security === 'tls' || node.security === 'reality') {
		let sni = opts.sni || (node.kind === 'vmess' ? (split_csv(opts.host)[0] ?? '') : '') || node.host;
		let useFp = (node.security === 'reality' && fp && fp !== 'profile') ? fp : (opts.fp || 'chrome');
		let tls = { serverName: sni, fingerprint: useFp };
		if (node.security === 'reality') {
			tls.publicKey = opts.pbk || '';
			tls.shortId = opts.sid || '';
			if (length(opts.spx ?? '')) tls.spiderX = opts.spx;
			stream.realitySettings = tls;
		} else {
			let alpn = split_csv(opts.alpn);
			if (length(alpn)) tls.alpn = alpn;
			let pin = trim(opts.pcs || opts.pinsha256 || '');
			if (length(pin)) {
				pin = lc(replace(replace(pin, /^sha256:/i, ''), /:/g, ''));
				tls.pinnedPeerCertSha256 = pin;
			}
			if (length(opts.vcn ?? '')) tls.verifyPeerCertByName = opts.vcn;
			stream.tlsSettings = tls;
		}
	}

	if (node.transport === 'ws' || node.transport === 'httpupgrade' || node.transport === 'xhttp') {
		let tr = { path: opts.path || '/' };
		if (length(opts.host ?? '')) tr.host = opts.host;
		if (node.transport === 'xhttp') {
			if (length(opts.mode ?? '')) tr.mode = opts.mode;
			if (length(opts.extra ?? '')) {
				try {
					let ex = json(opts.extra);
					if (type(ex) === 'object') tr.extra = ex;
				} catch (e) {}
			}
		}
		stream[node.transport + 'Settings'] = tr;
	} else if (node.transport === 'grpc') {
		let g = { serviceName: opts.servicename || opts.serviceName || '' };
		if (lc(opts.mode ?? '') === 'multi') g.multiMode = true;
		if (length(opts.authority ?? '')) g.authority = opts.authority;
		stream.grpcSettings = g;
	}

	if (node.kind === 'hysteria2') {
		stream.network = 'hysteria';
		let hy = { version: 2, auth: node.secret };
		if (length(opts.mport ?? '')) hy.udphop = { port: opts.mport, interval: 30 };
		stream.hysteriaSettings = hy;
		let tls = { serverName: opts.sni || node.host, alpn: split_csv(opts.alpn) };
		if (!length(tls.alpn)) tls.alpn = ['h3'];
		let pin = trim(opts.pcs || opts.pinsha256 || '');
		if (length(pin)) {
			pin = lc(replace(replace(pin, /^sha256:/i, ''), /:/g, ''));
			tls.pinnedPeerCertSha256 = pin;
		}
		if (length(opts.vcn ?? '')) tls.verifyPeerCertByName = opts.vcn;
		stream.tlsSettings = tls;
		if (opts.obfs === 'salamander' && length(opts['obfs-password'] ?? '')) {
			stream.finalmask = { udp: [{ type: 'salamander', settings: { password: opts['obfs-password'] } }] };
		}
	}

	let ob = { tag: 'proxy', protocol: proto, settings: settings };
	if (length(keys(stream)) > 0) ob.streamSettings = stream;
	return ob;
}

function build_singbox_outbound(node, fp, mark) {
	let opts = node.options ?? {};
	if (node.transport === 'xhttp') return null;
	if (node.kind === 'vless' && length(opts.encryption ?? '') > 0 && lc(opts.encryption) !== 'none') return null;
	let out = {
		type: node.kind === 'ss' ? 'shadowsocks' : node.kind,
		tag: 'proxy',
		server: node.host,
		server_port: node.port
	};
	if (mark) out.routing_mark = mark;

	if (node.kind === 'vless' || node.kind === 'vmess') out.uuid = node.secret;
	else if (node.kind === 'wireguard') {
		out.private_key = node.secret;
		out.peer_public_key = opts.publickey || '';
		out.local_address = split_csv(opts.address || '10.0.0.2/32');
		out.mtu = int(opts.mtu ?? 1420);
	} else out.password = node.secret;

	if (node.kind === 'ss') out.method = opts.cipher || 'aes-128-gcm';
	if (node.kind === 'vless' && length(opts.flow ?? '')) out.flow = opts.flow;
	if (node.kind === 'vmess') {
		out.security = opts.cipher || 'auto';
		out.alter_id = int(opts.alterId ?? 0);
	}
	if (node.kind === 'hysteria2' && opts.obfs === 'salamander' && length(opts['obfs-password'] ?? '')) {
		out.obfs = { type: 'salamander', password: opts['obfs-password'] };
	}

	if (node.security === 'tls' || node.security === 'reality') {
		let tls = { enabled: true, server_name: opts.sni || node.host };
		let alpn = split_csv(opts.alpn);
		if (length(alpn)) tls.alpn = alpn;
		let useFp = (node.security === 'reality' && fp && fp !== 'profile') ? fp : (opts.fp || 'chrome');
		if (node.security === 'reality' || length(opts.fp ?? '')) {
			tls.utls = { enabled: true, fingerprint: useFp };
		}
		if (node.security === 'reality') {
			tls.reality = { enabled: true, public_key: opts.pbk || '', short_id: opts.sid || '' };
		}
		out.tls = tls;
	}

	if (node.transport !== 'tcp' && node.kind !== 'hysteria2' && node.kind !== 'wireguard') {
		let tr = { type: node.transport };
		if (node.transport === 'grpc') tr.service_name = opts.servicename || opts.serviceName || '';
		else {
			tr.path = opts.path || '/';
			if (length(opts.host ?? '')) {
				if (node.transport === 'ws') tr.headers = { Host: opts.host };
				else tr.host = opts.host;
			}
		}
		out.transport = tr;
	}
	return out;
}

function parse_v2crack_rules(rawRules) {
	let parsed = [];
	let lineNum = 0;
	for (let rawLine in split('' + (rawRules ?? ''), /\r?\n/)) {
		lineNum++;
		let line = trim(rawLine);
		if (!length(line) || substr(line, 0, 1) === '#') continue;
		let m = match(line, /^(\S+)\s+(\S+)\s+(.+)$/);
		if (!m) return { ok: false, error: 'Некорректное правило маршрутизации в строке ' + lineNum + '.' };
		let action = lc(m[1]), kind = lc(m[2]), val = trim(m[3]);
		if ((action !== 'vpn' && action !== 'direct' && action !== 'block') || (kind !== 'domain' && kind !== 'ip') || !length(val))
			return { ok: false, error: 'Некорректное правило маршрутизации в строке ' + lineNum + '.' };
		push(parsed, { action: action, kind: kind, value: val });
	}
	return { ok: true, rules: parsed };
}

function apply_json_fingerprint(cfg, core, fp) {
	if (!fp || fp === 'profile' || type(cfg) !== 'object' || type(cfg.outbounds) !== 'array') return;
	for (let ob in cfg.outbounds) {
		if (type(ob) !== 'object') continue;
		if (core === 'sing-box') {
			if (type(ob.tls) === 'object' && type(ob.tls.reality) === 'object' && ob.tls.reality.enabled) {
				if (type(ob.tls.utls) !== 'object') ob.tls.utls = {};
				ob.tls.utls.enabled = true;
				ob.tls.utls.fingerprint = fp;
			}
		} else {
			if (type(ob.streamSettings) === 'object' && ob.streamSettings.security === 'reality' && type(ob.streamSettings.realitySettings) === 'object') {
				ob.streamSettings.realitySettings.fingerprint = fp;
			}
		}
	}
}

function generate_runtime_config(cfgOverride) {
	let s = cfgOverride ?? get_uci_settings();
	let cat = load_catalog();
	let prof = null;
	for (let p in cat.profiles) {
		if (p.id === s.active_profile) { prof = p; break; }
	}
	if (!prof) return { ok: false, error: 'Сначала выбери сервер в разделе «Профили».' };

	let ruleRes = parse_v2crack_rules(s.routing_rules);
	if (!ruleRes.ok) return ruleRes;
	let userRules = ruleRes.rules;

	if (prof.is_json) {
		let cfg = null;
		try { cfg = json(prof.source); } catch (e) { cfg = null; }
		if (type(cfg) !== 'object' || type(cfg.outbounds) !== 'array')
			return { ok: false, error: 'Не удалось прочитать JSON-конфиг профиля.' };
		apply_json_fingerprint(cfg, s.core, s.fingerprint);
		if (s.core === 'sing-box') {
			for (let ob in cfg.outbounds) {
				if (type(ob) === 'object' && ob.type !== 'block' && ob.type !== 'dns')
					ob.routing_mark = 255;
			}
			cfg.inbounds = [
				{ type: 'http', tag: 'http-in', listen: '127.0.0.1', listen_port: s.http_port },
				(s.mode === 'tun')
					? { type: 'tun', tag: 'tun-in', interface_name: s.tun_name, address: ['172.22.79.1/30'], auto_route: false, sniff: true }
					: { type: 'tproxy', tag: 'tproxy-in', listen: '::', listen_port: s.tproxy_port, sniff: true }
			];
		} else {
			for (let ob in cfg.outbounds) {
				if (type(ob) === 'object' && ob.protocol !== 'blackhole') {
					if (type(ob.streamSettings) !== 'object') ob.streamSettings = {};
					if (type(ob.streamSettings.sockopt) !== 'object') ob.streamSettings.sockopt = {};
					ob.streamSettings.sockopt.mark = 255;
				}
			}
			cfg.inbounds = [
				{ tag: 'http-in', protocol: 'http', listen: '127.0.0.1', port: s.http_port },
				{ tag: 'socks-in', protocol: 'socks', listen: '127.0.0.1', port: s.socks_port, settings: { udp: true } },
				(s.mode === 'tun')
					? { tag: 'tun-in', protocol: 'tun', settings: { name: s.tun_name, gateway: ['172.22.78.1/30'] }, sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'], routeOnly: true } }
					: { tag: 'tproxy-in', protocol: 'dokodemo-door', listen: '::', port: s.tproxy_port, settings: { network: 'tcp,udp', followRedirect: true }, streamSettings: { sockopt: { tproxy: 'tproxy' } }, sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'], routeOnly: true } }
			];

			// Apply user routing rules from LuCI Routing tab on top of JSON profile
			let directTag = null, blockTag = null, proxyTag = null;
			for (let ob in cfg.outbounds) {
				if (type(ob) !== 'object') continue;
				if (!directTag && ob.protocol === 'freedom' && ob.tag) directTag = ob.tag;
				else if (!blockTag && ob.protocol === 'blackhole' && ob.tag) blockTag = ob.tag;
				else if (!proxyTag && ob.protocol !== 'freedom' && ob.protocol !== 'blackhole' && ob.tag) proxyTag = ob.tag;
			}
			if (!directTag) {
				directTag = 'v2c-direct';
				push(cfg.outbounds, { tag: directTag, protocol: 'freedom', settings: {}, streamSettings: { sockopt: { mark: 255 } } });
			}
			if (!blockTag) {
				blockTag = 'v2c-block';
				push(cfg.outbounds, { tag: blockTag, protocol: 'blackhole', settings: {} });
			}
			let balancerTag = (type(cfg.routing) === 'object' && type(cfg.routing.balancers) === 'array' && length(cfg.routing.balancers) > 0 && cfg.routing.balancers[0].tag)
				? cfg.routing.balancers[0].tag : null;

			if (length(userRules) > 0 || s.routing_local || (s.routing_strategy && s.routing_strategy !== 'profile')) {
				if (type(cfg.routing) !== 'object') cfg.routing = {};
				if (s.routing_strategy && s.routing_strategy !== 'profile') cfg.routing.domainStrategy = s.routing_strategy;
				if (type(cfg.routing.rules) !== 'array') cfg.routing.rules = [];
				let prepend = [];
				for (let r in userRules) {
					let entry = { type: 'field' };
					if (r.kind === 'domain') entry.domain = [r.value];
					else entry.ip = [r.value];
					if (r.action === 'direct') entry.outboundTag = directTag;
					else if (r.action === 'block') entry.outboundTag = blockTag;
					else if (balancerTag) entry.balancerTag = balancerTag;
					else if (proxyTag) entry.outboundTag = proxyTag;
					else continue;
					push(prepend, entry);
				}
				if (s.routing_local) {
					push(prepend, { type: 'field', ip: ['geoip:private'], outboundTag: directTag });
				}
				cfg.routing.rules = [...prepend, ...cfg.routing.rules];
			}
		}
		return { ok: true, config: cfg };
	}

	let node = parse_link(prof.source);
	if (!node) return { ok: false, error: 'Не удалось разобрать выбранный профиль.' };

	if (s.core === 'sing-box') {
		let proxyOut = build_singbox_outbound(node, s.fingerprint, 255);
		if (!proxyOut) return { ok: false, error: 'sing-box не поддерживает XHTTP или VLESS Encryption — выбери ядро Xray.' };

		let inbounds = [
			{ type: 'http', tag: 'http-in', listen: '127.0.0.1', listen_port: s.http_port }
		];
		if (s.mode === 'tun') {
			push(inbounds, {
				type: 'tun', tag: 'tun-in', interface_name: s.tun_name,
				address: ['172.22.79.1/30'], auto_route: false, sniff: true
			});
		} else {
			push(inbounds, {
				type: 'tproxy', tag: 'tproxy-in', listen: '::', listen_port: s.tproxy_port, sniff: true
			});
		}

		let rules = [];
		for (let r in userRules) {
			let outTag = (r.action === 'vpn') ? 'proxy' : r.action;
			if (r.kind === 'domain') {
				let v = r.value;
				if (substr(v, 0, 5) === 'full:') push(rules, { domain: [substr(v, 5)], outbound: outTag });
				else if (substr(v, 0, 8) === 'keyword:') push(rules, { domain_keyword: [substr(v, 8)], outbound: outTag });
				else if (substr(v, 0, 7) === 'regexp:') push(rules, { domain_regex: [substr(v, 7)], outbound: outTag });
				else if (substr(v, 0, 7) === 'domain:') push(rules, { domain_suffix: [substr(v, 7)], outbound: outTag });
				else if (index(v, ':') < 0) push(rules, { domain_suffix: [v], outbound: outTag });
			} else {
				if (index(r.value, ':') < 0 || match(r.value, /^[0-9a-fA-F:]+(\/\d+)?$/))
					push(rules, { ip_cidr: [index(r.value, '/') >= 0 ? r.value : (r.value + (index(r.value, ':') >= 0 ? '/128' : '/32'))], outbound: outTag });
			}
		}
		if (s.routing_local) push(rules, { ip_is_private: true, outbound: 'direct' });
		let finalOut = (s.routing_mode === 'direct') ? 'direct' : (s.routing_mode === 'block' ? 'block' : 'proxy');
		return {
			ok: true,
			config: {
				log: { level: s.debug_logs ? 'debug' : 'warn' },
				inbounds: inbounds,
				outbounds: [
					proxyOut,
					{ type: 'direct', tag: 'direct', routing_mark: 255 },
					{ type: 'block', tag: 'block' }
				],
				route: { rules: rules, final: finalOut, auto_detect_interface: true }
			}
		};
	}

	// Xray config
	let proxyOut = build_xray_outbound(node, s.fingerprint, 255);
	let inbounds = [
		{ tag: 'http-in', protocol: 'http', listen: '127.0.0.1', port: s.http_port },
		{ tag: 'socks-in', protocol: 'socks', listen: '127.0.0.1', port: s.socks_port, settings: { udp: true } }
	];
	if (s.mode === 'tun') {
		push(inbounds, {
			tag: 'tun-in', protocol: 'tun',
			settings: { name: s.tun_name, gateway: ['172.22.78.1/30'] },
			sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'], routeOnly: true }
		});
	} else {
		push(inbounds, {
			tag: 'tproxy-in', protocol: 'dokodemo-door', listen: '::', port: s.tproxy_port,
			settings: { network: 'tcp,udp', followRedirect: true },
			streamSettings: { sockopt: { tproxy: 'tproxy' } },
			sniffing: { enabled: true, destOverride: ['http', 'tls', 'quic'], routeOnly: true }
		});
	}

	let rules = [];
	for (let r in userRules) {
		let outTag = (r.action === 'vpn') ? 'proxy' : r.action;
		if (r.kind === 'domain') {
			let v = (index(r.value, ':') >= 0) ? r.value : ('domain:' + r.value);
			push(rules, { type: 'field', domain: [v], outboundTag: outTag });
		} else {
			push(rules, { type: 'field', ip: [r.value], outboundTag: outTag });
		}
	}
	if (s.routing_local) {
		push(rules, {
			type: 'field',
			ip: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16', '::1/128', 'fc00::/7', 'fe80::/10'],
			outboundTag: 'direct'
		});
	}
	if (s.routing_mode !== 'profile') {
		let defTag = (s.routing_mode === 'direct') ? 'direct' : (s.routing_mode === 'block' ? 'block' : 'proxy');
		push(rules, { type: 'field', network: 'tcp,udp', outboundTag: defTag });
	}

	let routing = { rules: rules };
	if (s.routing_strategy && s.routing_strategy !== 'profile')
		routing.domainStrategy = s.routing_strategy;

	return {
		ok: true,
		config: {
			log: { loglevel: s.debug_logs ? 'debug' : 'warning' },
			inbounds: inbounds,
			outbounds: [
				proxyOut,
				{ tag: 'direct', protocol: 'freedom', streamSettings: { sockopt: { mark: 255 } } },
				{ tag: 'block', protocol: 'blackhole' }
			],
			routing: routing
		}
	};
}

function extract_primary_json_outbound(cfg, core) {
	if (type(cfg) !== 'object' || type(cfg.outbounds) !== 'array') return null;
	for (let ob in cfg.outbounds) {
		if (type(ob) !== 'object') continue;
		let isX = exists(ob, 'protocol');
		if ((core === 'xray') !== isX) continue;
		let pr = lc('' + (isX ? (ob.protocol ?? '') : (ob.type ?? '')));
		if (pr === 'freedom' || pr === 'blackhole' || pr === 'direct' || pr === 'block' || pr === 'dns') continue;
		return ob;
	}
	return null;
}

function build_probe_config(prof, core, fp, port) {
	if (prof.is_json) {
		let cfg = null;
		try { cfg = json(prof.source); } catch (e) { return null; }
		if (type(cfg) !== 'object' || type(cfg.outbounds) !== 'array') return null;
		apply_json_fingerprint(cfg, core, fp);
		// Preserve full outbounds/routing/burstObservatory for balancer JSONs (like V2CrackPC);
		// only replace inbounds with a single local HTTP probe port.
		if (core === 'sing-box') {
			cfg.inbounds = [{ type: 'http', tag: 'probe-in', listen: '127.0.0.1', listen_port: port }];
			delete cfg.experimental;
		} else {
			cfg.inbounds = [{ tag: 'probe-in', protocol: 'http', listen: '127.0.0.1', port: port }];
			delete cfg.metrics;
		}
		return cfg;
	}
	let node = parse_link(prof.source);
	if (!node) return null;
	if (core === 'sing-box') {
		let ob = build_singbox_outbound(node, fp, 0);
		if (!ob) return null;
		return {
			log: { level: 'error' },
			inbounds: [{ type: 'http', tag: 'probe-in', listen: '127.0.0.1', listen_port: port }],
			outbounds: [ob]
		};
	}
	let ob = build_xray_outbound(node, fp, 0);
	return {
		log: { loglevel: 'none' },
		inbounds: [{ tag: 'probe-in', protocol: 'http', listen: '127.0.0.1', port: port }],
		outbounds: [ob]
	};
}

function redact_tree(val) {
	if (type(val) === 'object') {
		let out = {};
		for (let k in keys(val)) {
			let lk = lc(k);
			let v = val[k];
			if (type(v) === 'string' && length(v) > 0 && (
				lk === 'id' || lk === 'uuid' || lk === 'password' || lk === 'privatekey' ||
				lk === 'private_key' || lk === 'secretkey' || lk === 'publickey' || lk === 'public_key' ||
				lk === 'shortid' || lk === 'short_id' || lk === 'auth' || lk === 'presharedkey' ||
				(lk === 'encryption' && lc(v) !== 'none')
			)) {
				out[k] = '[redacted]';
			} else {
				out[k] = redact_tree(v);
			}
		}
		return out;
	}
	if (type(val) === 'array') return map(val, redact_tree);
	return val;
}

function is_running() {
	let r = run_cmd("pidof xray sing-box 2>/dev/null");
	if (length(trim(r.out)) === 0) return false;
	return !!fs.stat(RUN_CFG_PATH);
}

function parse_sec_to_ms(secStr) {
	let sec = trim('' + (secStr ?? ''));
	let m = match(sec, /^(\d+)\.(\d+)/);
	if (!m) return 0;
	let ms = int(m[1]) * 1000 + int(substr(m[2] + '000', 0, 3));
	return ms > 0 ? ms : 0;
}

function is_port_listening(port) {
	let hexPort = ':' + sprintf('%04X', port) + ' ';
	for (let path in ['/proc/net/tcp', '/proc/net/tcp6']) {
		let txt = fs.readfile(path);
		if (!txt) continue;
		for (let line in split(txt, '\n')) {
			if (index(line, hexPort) >= 0 && index(line, ' 0A ') >= 0) return true;
		}
	}
	return false;
}

function start_probe_process(bin, cfgPath) {
	let assetDir = fs.stat('/usr/share/xray/geoip.dat') ? '/usr/share/xray' : (fs.stat('/opt/v2crack/bin/geoip.dat') ? '/opt/v2crack/bin' : replace(bin, /\/[^\/]+$/, ''));
	let r = run_cmd('XRAY_LOCATION_ASSET=' + shell_quote(assetDir) + ' ' + shell_quote(bin) + ' run -c ' + shell_quote(cfgPath) + ' </dev/null >/dev/null 2>&1 & echo $!');
	let pid = int(trim(r.out));
	return pid > 0 ? pid : 0;
}

function stop_probe_process(pid) {
	if (pid > 0) run_cmd('kill -9 ' + pid + ' 2>/dev/null || true');
}

function run_proxy_curls(entries, method) {
	// entries = [{ id, port }]
	let outFile = '/tmp/v2crack-ping-' + time() + '-' + (clock()[1] % 100000) + '.txt';
	fs.writefile(outFile, '');
	let headFlag = (method === 'proxy-head') ? '-I ' : '';
	let cmds = [];
	for (let e in entries) {
		push(cmds, '(out=$(curl -s ' + headFlag + '--proxy "http://127.0.0.1:' + e.port + '" --connect-timeout 6 --max-time 7 -o /dev/null -w "%{exitcode} %{http_code} %{time_starttransfer}" "https://cp.cloudflare.com/generate_204" 2>/dev/null); ' +
			'rc=$(echo "$out" | awk "{print \\$1}"); hc=$(echo "$out" | awk "{print \\$2}"); tm=$(echo "$out" | awk "{print \\$3}"); ' +
			'if [ "$hc" = "204" ]; then st="ok"; elif [ "$rc" = "28" ]; then st="httpsTimeout"; elif [ "$rc" = "35" ] || [ "$rc" = "51" ] || [ "$rc" = "60" ]; then st="httpsTlsError"; elif [ "$hc" != "000" ] && [ -n "$hc" ]; then st="httpError"; else st="httpsError"; fi; ' +
			'echo ' + shell_quote(e.id) + ' "$st" "$tm" >> ' + shell_quote(outFile) + ') &');
	}
	if (length(cmds)) run_cmd(join(' ', cmds) + ' wait');
	let raw = fs.readfile(outFile) ?? '';
	fs.unlink(outFile);
	let byId = {};
	for (let line in split(raw, /\r?\n/)) {
		let parts = split(trim(line), /\s+/);
		if (length(parts) < 2) continue;
		let id = parts[0], st = parts[1], val = parts[2] ?? '0';
		if (st === 'ok') {
			let ms = parse_sec_to_ms(val);
			byId[id] = { id: id, status: 'ok', ms: ms > 0 ? ms : 1, method: method };
		} else {
			byId[id] = { id: id, status: st, ms: 0, method: method };
		}
	}
	return byId;
}

function ping_proxy_single(prof, method, core, fp, port) {
	let bin = find_core_bin(core);
	if (!bin) return { id: prof.id, status: 'coreMissing', ms: 0, method: method };
	let cfg = build_probe_config(prof, core, fp, port);
	if (!cfg) return { id: prof.id, status: 'unsupported', ms: 0, method: method };
	let cfgPath = '/tmp/v2crack-probe-' + prof.id + '-' + port + '.json';
	fs.writefile(cfgPath, sprintf('%J', cfg));
	let pid = start_probe_process(bin, cfgPath);
	if (!pid) {
		fs.unlink(cfgPath);
		return { id: prof.id, status: 'coreExited', ms: 0, method: method };
	}
	let ready = 0;
	for (let i = 0; i < 30; i++) {
		if (!fs.stat('/proc/' + pid)) { ready = -1; break; }
		if (is_port_listening(port)) { ready = 1; break; }
		sleep(100);
	}
	let res = { id: prof.id, status: ready === -1 ? 'coreExited' : 'coreTimeout', ms: 0, method: method };
	if (ready === 1) {
		let m = run_proxy_curls([{ id: prof.id, port: port }], method);
		res = m[prof.id] ?? { id: prof.id, status: 'httpsTimeout', ms: 0, method: method };
	}
	stop_probe_process(pid);
	fs.unlink(cfgPath);
	return res;
}

function ping_proxy_json_parallel(items, method, core, fp, basePort) {
	let byId = {};
	let bin = find_core_bin(core);
	if (!bin) {
		for (let p in items) byId[p.id] = { id: p.id, status: 'coreMissing', ms: 0, method: method };
		return byId;
	}
	let chunkSize = 3;
	for (let i = 0; i < length(items); i += chunkSize) {
		let active = [];
		for (let j = i; j < length(items) && j < i + chunkSize; j++) {
			let prof = items[j];
			let port = basePort + j;
			let cfg = build_probe_config(prof, core, fp, port);
			if (!cfg) {
				byId[prof.id] = { id: prof.id, status: 'unsupported', ms: 0, method: method };
				continue;
			}
			let cfgPath = '/tmp/v2crack-probe-' + prof.id + '-' + port + '.json';
			fs.writefile(cfgPath, sprintf('%J', cfg));
			let pid = start_probe_process(bin, cfgPath);
			if (!pid) {
				fs.unlink(cfgPath);
				byId[prof.id] = { id: prof.id, status: 'coreExited', ms: 0, method: method };
				continue;
			}
			push(active, { id: prof.id, port: port, pid: pid, cfgPath: cfgPath, ready: 0 });
		}
		if (!length(active)) continue;
		for (let tick = 0; tick < 40; tick++) {
			let pending = false;
			for (let item in active) {
				if (item.ready !== 0) continue;
				if (!fs.stat('/proc/' + item.pid)) {
					item.ready = -1;
				} else if (is_port_listening(item.port)) {
					item.ready = 1;
				} else {
					pending = true;
				}
			}
			if (!pending) break;
			sleep(100);
		}
		let readyList = [];
		for (let item in active) {
			if (item.ready === 1) push(readyList, { id: item.id, port: item.port });
		}
		let curlRes = length(readyList) ? run_proxy_curls(readyList, method) : {};
		for (let item in active) {
			stop_probe_process(item.pid);
			fs.unlink(item.cfgPath);
			if (item.ready === 1) {
				byId[item.id] = curlRes[item.id] ?? { id: item.id, status: 'httpsTimeout', ms: 0, method: method };
			} else {
				byId[item.id] = { id: item.id, status: item.ready === -1 ? 'coreExited' : 'coreTimeout', ms: 0, method: method };
			}
		}
	}
	return byId;
}

function ping_proxy_multi(list, method, core, fp) {
	let bin = find_core_bin(core);
	if (!bin) return map(list, p => ({ id: p.id, status: 'coreMissing', ms: 0, method: method }));

	let basePort = 22200 + ((time() * 17 + (clock()[1] % 997)) % 15000);
	for (let tries = 0; tries < 20 && is_port_listening(basePort); tries++) {
		basePort = 22200 + ((basePort - 22200 + 37) % 15000);
	}
	if (length(list) === 1) {
		return [ping_proxy_single(list[0], method, core, fp, basePort)];
	}
	let byId = {};
	let jsonItems = [];
	let linkEntries = [];
	let inbounds = [];
	let outbounds = [];
	let rules = [];

	let slot = 0;
	for (let p in list) {
		let ob = null;
		if (p.is_json) {
			let jcfg = null;
			try { jcfg = json(p.source); } catch (e) { jcfg = null; }
			let hasBal = (type(jcfg?.routing?.balancers) === 'array' && length(jcfg.routing.balancers) > 0);
			if (type(jcfg) === 'object' && type(jcfg.outbounds) === 'array' && !hasBal) {
				apply_json_fingerprint(jcfg, core, fp);
				ob = extract_primary_json_outbound(jcfg, core);
			}
			if (!ob) {
				push(jsonItems, p);
				continue;
			}
		} else {
			let node = parse_link(p.source);
			if (!node) {
				byId[p.id] = { id: p.id, status: 'unavailable', ms: 0, method: method };
				continue;
			}
			ob = (core === 'sing-box') ? build_singbox_outbound(node, fp, 0) : build_xray_outbound(node, fp, 0);
			if (!ob) {
				byId[p.id] = { id: p.id, status: 'unsupported', ms: 0, method: method };
				continue;
			}
		}
		let port = basePort + slot;
		let inTag = 'in-' + slot;
		let outTag = 'out-' + slot;
		ob.tag = outTag;
		push(outbounds, ob);
		if (core === 'sing-box') {
			push(inbounds, { type: 'http', tag: inTag, listen: '127.0.0.1', listen_port: port });
			push(rules, { inbound: [inTag], outbound: outTag });
		} else {
			push(inbounds, { tag: inTag, protocol: 'http', listen: '127.0.0.1', port: port });
			push(rules, { type: 'field', inboundTag: [inTag], outboundTag: outTag });
		}
		push(linkEntries, { id: p.id, port: port, prof: p });
		slot++;
	}

	if (length(linkEntries) > 0) {
		let multiCfg = (core === 'sing-box')
			? { log: { level: 'error' }, inbounds: inbounds, outbounds: outbounds, route: { rules: rules } }
			: { log: { loglevel: 'none' }, inbounds: inbounds, outbounds: outbounds, routing: { rules: rules } };
		let cfgPath = '/tmp/v2crack-probe-batch-' + basePort + '.json';
		fs.writefile(cfgPath, sprintf('%J', multiCfg));
		let pid = start_probe_process(bin, cfgPath);
		let ready = 0;
		if (pid) {
			let lastPort = linkEntries[length(linkEntries) - 1].port;
			for (let i = 0; i < 35; i++) {
				if (!fs.stat('/proc/' + pid)) { ready = -1; break; }
				if (is_port_listening(linkEntries[0].port) && is_port_listening(lastPort)) { ready = 1; break; }
				sleep(100);
			}
		}
		if (ready === 1) {
			let resMap = run_proxy_curls(linkEntries, method);
			for (let e in linkEntries) {
				byId[e.id] = resMap[e.id] ?? { id: e.id, status: 'httpsTimeout', ms: 0, method: method };
			}
			stop_probe_process(pid);
			fs.unlink(cfgPath);
		} else {
			stop_probe_process(pid);
			fs.unlink(cfgPath);
			let fb = ping_proxy_json_parallel(map(linkEntries, e => e.prof), method, core, fp, basePort + 200);
			for (let e in linkEntries) byId[e.id] = fb[e.id];
		}
	}

	if (length(jsonItems) > 0) {
		let jres = ping_proxy_json_parallel(jsonItems, method, core, fp, basePort + 400);
		for (let jp in jsonItems) byId[jp.id] = jres[jp.id];
	}

	return map(list, p => byId[p.id] ?? { id: p.id, status: 'timeout', ms: 0, method: method });
}

function ping_nodes_batch(list, method, core, fp) {
	if (!length(list)) return [];
	let m = (method === 'icmp' || method === 'tcp' || method === 'proxy-get' || method === 'proxy-head') ? method : 'tcp';
	if (m === 'proxy-get' || m === 'proxy-head') {
		return ping_proxy_multi(list, m, core, fp);
	}

	let outFile = '/tmp/v2crack-ping-' + time() + '-' + (clock()[1] % 100000) + '.txt';
	fs.writefile(outFile, '');
	let batchSize = 10;

	for (let i = 0; i < length(list); i += batchSize) {
		let cmds = [];
		for (let j = i; j < length(list) && j < i + batchSize; j++) {
			let p = list[j];
			if (m === 'icmp') {
				if (!length(p.host ?? '')) {
					push(cmds, 'echo ' + shell_quote(p.id) + ' unavailable 0 >> ' + shell_quote(outFile) + ' &');
				} else {
					push(cmds, '(t=$(ping -c 1 -W 2 ' + shell_quote(p.host) + ' 2>/dev/null | sed -n "s/.*time=\\([0-9.]*\\).*/\\1/p" | head -n 1); if [ -n "$t" ]; then echo ' + shell_quote(p.id) + ' ok_ms "$t" >> ' + shell_quote(outFile) + '; else echo ' + shell_quote(p.id) + ' timeout 0 >> ' + shell_quote(outFile) + '; fi) &');
				}
			} else {
				if (p.protocol === 'hysteria2' || p.protocol === 'wireguard' || p.transport === 'kcp') {
					push(cmds, 'echo ' + shell_quote(p.id) + ' unavailable 0 >> ' + shell_quote(outFile) + ' &');
				} else if (!length(p.host ?? '') || int(p.port ?? 0) < 1) {
					push(cmds, 'echo ' + shell_quote(p.id) + ' unavailable 0 >> ' + shell_quote(outFile) + ' &');
				} else {
					let target = (index(p.host, ':') >= 0 ? ('[' + p.host + ']') : p.host) + ':' + int(p.port);
					push(cmds, '(t=$(curl -s --connect-timeout 2 --max-time 2 -o /dev/null -w "%{time_connect}" ' + shell_quote('http://' + target) + ' 2>/dev/null); echo ' + shell_quote(p.id) + ' tcp "$t" >> ' + shell_quote(outFile) + ') &');
				}
			}
		}
		if (length(cmds)) run_cmd(join(' ', cmds) + ' wait');
	}

	let raw = fs.readfile(outFile) ?? '';
	fs.unlink(outFile);
	let byId = {};
	for (let line in split(raw, /\r?\n/)) {
		let parts = split(trim(line), /\s+/);
		if (length(parts) < 2) continue;
		let id = parts[0], st = parts[1], val = parts[2] ?? '0';
		if (st === 'ok_ms') {
			let mv = match(val, /^(\d+)/);
			let ms = mv ? (int(mv[1]) > 0 ? int(mv[1]) : 1) : 0;
			byId[id] = ms > 0 ? { id: id, status: 'ok', ms: ms, method: m } : { id: id, status: 'timeout', ms: 0, method: m };
		} else if (st === 'tcp') {
			let ms = parse_sec_to_ms(val);
			byId[id] = ms > 0 ? { id: id, status: 'ok', ms: ms, method: m } : { id: id, status: 'timeout', ms: 0, method: m };
		} else {
			byId[id] = { id: id, status: st, ms: 0, method: m };
		}
	}
	return map(list, p => byId[p.id] ?? { id: p.id, status: 'timeout', ms: 0, method: m });
}

function check_external_ip() {
	let s = get_uci_settings();
	let running = is_running();
	let proxyFlag = running ? ('-x http://127.0.0.1:' + s.http_port + ' ') : '';
	let r = run_cmd('curl -fsSL --max-time 7 ' + proxyFlag + 'https://cloudflare.com/cdn-cgi/trace 2>/dev/null');
	if (r.code !== 0 || !length(r.out))
		return { ok: false, error: 'Не удалось определить внешний IP.' };
	let ip = '', loc = '';
	for (let line in split(r.out, /\r?\n/)) {
		if (substr(line, 0, 3) === 'ip=') ip = trim(substr(line, 3));
		else if (substr(line, 0, 4) === 'loc=') loc = trim(substr(line, 4));
	}
	if (!length(ip)) return { ok: false, error: 'Пустой ответ от проверки IP.' };
	return { ok: true, ip: ip, country: loc, via: running ? 'vpn' : 'direct' };
}

function sync_cron_schedule(autoUpdate) {
	let cur = fs.readfile(CRON_FILE) ?? '';
	let kept = [];
	for (let line in split(cur, /\r?\n/)) {
		if (index(line, CRON_TAG) >= 0) continue;
		if (length(trim(line)) > 0) push(kept, line);
	}
	let expr = null;
	if (autoUpdate === '6') expr = '0 */6 * * *';
	else if (autoUpdate === '24') expr = '0 4 * * *';
	else if (autoUpdate === 'provider') expr = '0 * * * *';
	if (expr) {
		push(kept, expr + ' /usr/bin/ucode /usr/lib/v2crack/core.uc auto_update >/dev/null 2>&1 ' + CRON_TAG);
	}
	fs.mkdir('/etc/crontabs');
	fs.writefile(CRON_FILE, length(kept) ? (join('\n', kept) + '\n') : '');
	run_cmd('/etc/init.d/cron reload >/dev/null 2>&1 || /etc/init.d/cron restart >/dev/null 2>&1 || true');
}

function run_auto_update() {
	let s = get_uci_settings();
	if (s.auto_update === 'off') return;
	let cat = load_catalog();
	let now = time();
	for (let g in cat.groups) {
		if (!g.url) continue;
		let intervalHrs = (s.auto_update === 'provider') ? (g.update_interval_hours || 24) : int(s.auto_update);
		if (intervalHrs < 1) intervalHrs = 24;
		let last = g.last_updated || 0;
		if (now - last >= intervalHrs * 3600) {
			append_log('Auto-update subscription: ' + g.name);
			import_input(g.url, g.name);
		}
	}
}

function get_core_info() {
	let xbin = find_core_bin('xray');
	let sbin = find_core_bin('sing-box');
	let xver = xbin ? trim(split(run_cmd(shell_quote(xbin) + ' version 2>/dev/null').out, '\n')[0] ?? '') : '';
	let sver = sbin ? trim(split(run_cmd(shell_quote(sbin) + ' version 2>/dev/null').out, '\n')[0] ?? '') : '';
	return {
		version: APP_VERSION,
		xray_installed: !!xbin,
		xray_path: xbin ?? '',
		xray_version: xver,
		singbox_installed: !!sbin,
		singbox_path: sbin ?? '',
		singbox_version: sver
	};
}

function get_interfaces_info() {
	let s = get_uci_settings();
	let wanDev = trim(run_cmd("ip route show default 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i==\"dev\"){print $(i+1); exit}}'").out);
	let entries = fs.lsdir('/sys/class/net') ?? [];
	let groups = { wan: [], ethernet: [], wifi: [], other: [] };
	for (let name in sort(entries)) {
		if (name === 'lo' || substr(name, 0, 7) === 'v2crack' || substr(name, 0, 5) === 'clash' || substr(name, 0, 3) === 'ifb') continue;
		if (name === wanDev || match(name, /^wan/i) || match(name, /^pppoe-/i)) {
			push(groups.wan, name);
		} else if (fs.stat('/sys/class/net/' + name + '/wireless') || match(name, /^(phy\d+-ap|wlan|ath|ra\d|wifi)/i)) {
			push(groups.wifi, name);
		} else if (match(name, /^(br-|eth|lan|eno|enp|sw)/i)) {
			push(groups.ethernet, name);
		} else {
			push(groups.other, name);
		}
	}
	let dhcp = [];
	let seenIp = {};
	let leases = fs.readfile('/tmp/dhcp.leases') ?? '';
	for (let line in split(leases, /\r?\n/)) {
		let parts = split(trim(line), /\s+/);
		if (length(parts) < 4) continue;
		let mac = parts[1], ip = parts[2], host = parts[3];
		if (!match(ip, /^\d+\.\d+\.\d+\.\d+$/) || exists(seenIp, ip)) continue;
		seenIp[ip] = true;
		push(dhcp, { ip: ip, name: (host && host !== '*') ? host : ip, mac: mac });
	}
	return {
		ok: true,
		wan: wanDev,
		iface_mode: s.iface_mode,
		auto_detect_wan: s.auto_detect_wan,
		selected_ifaces: split_csv(replace(s.selected_ifaces, /\s+/g, ',')),
		bypass_clients: split_csv(replace(s.bypass_clients, /\s+/g, ',')),
		dhcp_clients: dhcp,
		block_quic: s.block_quic,
		send_hwid: s.send_hwid,
		groups: groups
	};
}

function get_system_info() {
	let board = {};
	try { board = json(run_cmd('ubus call system board 2>/dev/null').out) ?? {}; } catch (e) {}
	return {
		version: APP_VERSION,
		model: board.model ?? 'OpenWrt',
		target: board.release?.target ?? '',
		openwrt: board.release?.version ?? '',
		kernel: board.kernel ?? ''
	};
}

// CLI modes
if (ARGV[0] === 'generate') {
	let outPath = ARGV[1] || RUN_CFG_PATH;
	let gen = generate_runtime_config(null);
	if (!gen.ok) {
		warn(gen.error + '\n');
		exit(1);
	}
	fs.writefile(outPath, sprintf('%J', gen.config));
	exit(0);
}

if (ARGV[0] === 'auto_update') {
	run_auto_update();
	exit(0);
}

if (ARGV[0] === 'sync_cron') {
	let s = get_uci_settings();
	sync_cron_schedule(s.auto_update);
	exit(0);
}

// RPCD mode
if (ARGV[0] === 'rpc') {
	let action = ARGV[1];
	if (action === 'list') {
		print(sprintf('%J', {
			status: {},
			core_info: {},
			system_info: {},
			list_profiles: {},
			list_interfaces: {},
			import: { input: 'str', name: 'str' },
			refresh_group: { group: 'str' },
			manage_group: { action: 'str', group: 'str', name: 'str', profile: 'str', target: 'str' },
			select_profile: { id: 'str' },
			export_profile: { id: 'str' },
			ping_profile: { id: 'str', method: 'str' },
			ping_group: { group: 'str', ids: 'str', method: 'str' },
			set_option: { key: 'str', value: 'str' },
			sync_cron: {},
			start: {},
			stop: {},
			restart: {},
			check_ip: {},
			inspect_config: { reveal: 0 },
			get_logs: {},
			clear_logs: {}
		}), '\n');
		exit(0);
	}
	if (action === 'call') {
		let method = ARGV[2];
		let rawArgs = fs.stdin.read('all') ?? '{}';
		let args = {};
		try { args = json(rawArgs) ?? {}; } catch (e) { args = {}; }
		let res = { ok: false, error: 'Unknown method' };

		if (method === 'status') {
			let s = get_uci_settings();
			let cat = load_catalog();
			let active = null;
			for (let p in cat.profiles) {
				if (p.id === s.active_profile) { active = { id: p.id, name: p.name, protocol: p.protocol, security: p.security, transport: p.transport }; break; }
			}
			res = {
				ok: true,
				running: is_running(),
				enabled: s.enabled,
				core: s.core,
				mode: s.mode,
				ping_method: s.ping_method,
				fingerprint: s.fingerprint,
				debug_logs: s.debug_logs,
				active_profile: active,
				cores: get_core_info()
			};
		} else if (method === 'core_info') {
			res = get_core_info();
		} else if (method === 'system_info') {
			res = get_system_info();
		} else if (method === 'list_interfaces') {
			res = get_interfaces_info();
		} else if (method === 'list_profiles') {
			let cat = load_catalog();
			let s = get_uci_settings();
			let groups = [{ id: LOCAL_GROUP, name: 'Одиночные конфиги', kind: 'local', pinned: true, locked: true, domain: null }];
			for (let g in cat.groups) {
				push(groups, {
					id: g.id, name: g.name, kind: g.url ? 'subscription' : 'custom',
					pinned: !!g.pinned, locked: !!g.locked,
					domain: g.url ? host_of_url(g.url) : null,
					upload: g.upload, download: g.download, total: g.total, expire: g.expire,
					update_interval_hours: g.update_interval_hours,
					last_updated: g.last_updated
				});
			}
			let profs = map(cat.profiles, p => ({
				id: p.id, name: p.name, protocol: p.protocol, security: p.security,
				transport: p.transport, group: p.group, pinned: !!p.pinned,
				sub_order: p.sub_order, can_delete: !p.subscription, is_json: !!p.is_json
			}));
			res = { ok: true, active: s.active_profile, ping_method: s.ping_method, core: s.core, groups: groups, profiles: profs };
		} else if (method === 'import') {
			res = import_input(args.input, args.name);
		} else if (method === 'refresh_group') {
			let cat = load_catalog();
			let grp = null;
			for (let g in cat.groups) {
				if (g.id === args.group && g.url) { grp = g; break; }
			}
			if (!grp) res = { ok: false, error: 'Подписка не найдена.' };
			else res = import_input(grp.url, grp.name);
		} else if (method === 'export_profile') {
			let cat = load_catalog();
			let prof = null;
			for (let p in cat.profiles) if (p.id === args.id) { prof = p; break; }
			if (!prof) res = { ok: false, error: 'Конфиг не найден.' };
			else res = { ok: true, id: prof.id, name: prof.name, source: prof.source };
		} else if (method === 'manage_group') {
			let cat = load_catalog();
			let act = args.action;
			if (act === 'create_group') {
				let gname = trim('' + (args.name ?? ''));
				if (!length(gname) || length(gname) > 90) res = { ok: false, error: 'Введи название от 1 до 90 символов.' };
				else {
					let gid = 'grp-' + make_id('grp|' + gname + '|' + time());
					push(cat.groups, { id: gid, name: gname, url: null, pinned: false, locked: false });
					save_catalog(cat);
					res = { ok: true, group: gid };
				}
			} else if (act === 'rename_group') {
				let gname = trim('' + (args.name ?? ''));
				let nextUrl = trim('' + (args.target ?? ''));
				let target = null;
				for (let g in cat.groups) if (g.id === args.group && !g.locked) target = g;
				if (!target) res = { ok: false, error: 'Эту группу нельзя изменить.' };
				else if (!length(gname) || length(gname) > 90) res = { ok: false, error: 'Введи название от 1 до 90 символов.' };
				else if (length(nextUrl) && (!target.url || !match(nextUrl, /^https:\/\/[^\/\s@]+/i) || match(nextUrl, /^https:\/\/[^\/]*@/i))) {
					res = { ok: false, error: 'Нужна действительная HTTPS-ссылка без логина/пароля.' };
				} else {
					let urlChanged = false;
					if (length(nextUrl) && nextUrl !== target.url) {
						let dup = false;
						for (let g in cat.groups) if (g.id !== target.id && g.url === nextUrl) dup = true;
						if (dup || nextUrl === COMMUNITY_URL) {
							res = { ok: false, error: 'Подписка с таким URL уже существует.' };
							target = null;
						} else {
							let oldUrl = target.url;
							target.url = nextUrl;
							let mh = match(nextUrl, /^https:\/\/([^\/:?#]+)/i);
							target.domain = mh ? mh[1] : target.domain;
							for (let p in cat.profiles) {
								if (p.group === target.id || (oldUrl && p.subscription === oldUrl)) {
									p.subscription = nextUrl;
									p.group = target.id;
								}
							}
							urlChanged = true;
						}
					}
					if (target) {
						target.name = gname;
						save_catalog(cat);
						res = { ok: true, url_changed: urlChanged };
					}
				}
			} else if (act === 'pin_group') {
				let target = null;
				for (let g in cat.groups) if (g.id === args.group && !g.locked) target = g;
				if (!target) res = { ok: false, error: 'Эта группа закреплена постоянно.' };
				else {
					target.pinned = !target.pinned;
					save_catalog(cat);
					res = { ok: true };
				}
			} else if (act === 'move_profile') {
				let dest = '' + (args.target ?? '');
				let validDest = (dest === LOCAL_GROUP) || length(filter(cat.groups, g => g.id === dest)) > 0;
				let prof = null;
				for (let p in cat.profiles) if (p.id === args.profile) { prof = p; break; }
				if (!prof || !validDest) res = { ok: false, error: 'Профиль или целевая группа не найдены.' };
				else {
					prof.group = dest;
					save_catalog(cat);
					res = { ok: true };
				}
			} else if (act === 'delete_profile') {
				let s = get_uci_settings();
				cat.profiles = filter(cat.profiles, p => !(p.id === args.profile && !p.subscription));
				save_catalog(cat);
				if (s.active_profile === args.profile) {
					let u = cursor();
					u.load('v2crack');
					u.set('v2crack', 'main', 'active_profile', '');
					u.save('v2crack');
					u.commit('v2crack');
					if (is_running()) run_cmd('/etc/init.d/v2crack stop >/dev/null 2>&1');
				}
				res = { ok: true };
			} else if (act === 'pin_profile') {
				for (let p in cat.profiles) if (p.id === args.profile) p.pinned = !p.pinned;
				save_catalog(cat);
				res = { ok: true };
			} else if (act === 'delete_group') {
				let target = null;
				for (let g in cat.groups) if (g.id === args.group && !g.locked) target = g;
				if (!target) res = { ok: false, error: 'Эту группу нельзя удалить.' };
				else {
					if (target.url) {
						let s = get_uci_settings();
						let removedActive = false;
						cat.profiles = filter(cat.profiles, (p) => {
							let drop = (p.group === target.id || p.subscription === target.url);
							if (drop && p.id === s.active_profile) removedActive = true;
							return !drop;
						});
						if (removedActive) {
							let u = cursor();
							u.load('v2crack');
							u.set('v2crack', 'main', 'active_profile', '');
							u.save('v2crack');
							u.commit('v2crack');
							if (is_running()) run_cmd('/etc/init.d/v2crack stop >/dev/null 2>&1');
						}
					} else {
						for (let p in cat.profiles) {
							if (p.group === target.id) { p.group = LOCAL_GROUP; p.subscription = null; }
						}
					}
					cat.groups = filter(cat.groups, g => g.id !== target.id);
					save_catalog(cat);
					res = { ok: true, group: LOCAL_GROUP };
				}
			} else {
				res = { ok: false, error: 'Неподдерживаемое действие.' };
			}
		} else if (method === 'select_profile') {
			let u = cursor();
			u.load('v2crack');
			u.set('v2crack', 'main', 'active_profile', '' + (args.id ?? ''));
			u.save('v2crack');
			u.commit('v2crack');
			if (is_running()) run_cmd('/etc/init.d/v2crack restart >/dev/null 2>&1');
			res = { ok: true };
		} else if (method === 'set_option') {
			let k = '' + (args.key ?? '');
			let v = '' + (args.value ?? '');
			let allowed = { ping_method: true, debug_logs: true, core: true, mode: true, fingerprint: true, auto_update: true,
				iface_mode: true, auto_detect_wan: true, selected_ifaces: true, bypass_clients: true, block_quic: true, send_hwid: true, lang: true };
			if (!exists(allowed, k)) res = { ok: false, error: 'Недопустимый параметр.' };
			else {
				let u = cursor();
				u.load('v2crack');
				u.set('v2crack', 'main', k, v);
				u.save('v2crack');
				u.commit('v2crack');
				if (k === 'auto_update') sync_cron_schedule(v);
				res = { ok: true };
			}
		} else if (method === 'sync_cron') {
			let s = get_uci_settings();
			sync_cron_schedule(s.auto_update);
			res = { ok: true };
		} else if (method === 'ping_profile') {
			let s = get_uci_settings();
			let cat = load_catalog();
			let prof = null;
			for (let p in cat.profiles) if (p.id === args.id) { prof = p; break; }
			let m = length(args.method ?? '') ? args.method : s.ping_method;
			if (!prof) res = { ok: false, status: 'unavailable', ms: 0, method: m };
			else {
				let arr = ping_nodes_batch([prof], m, s.core, s.fingerprint);
				let pr = arr[0] ?? { id: prof.id, status: 'timeout', ms: 0, method: m };
				debug_log(s.debug_logs, 'Ping [' + substr(prof.id, 0, 8) + '] ' + m + ' (' + s.core + ') -> ' + pr.status + (pr.status === 'ok' ? (' · ' + pr.ms + ' ms') : ''));
				res = { ok: true, id: pr.id, status: pr.status, ms: pr.ms, method: pr.method };
			}
		} else if (method === 'ping_group') {
			let s = get_uci_settings();
			let cat = load_catalog();
			let m = length(args.method ?? '') ? args.method : s.ping_method;
			let grp = trim('' + (args.group ?? ''));
			let allGroups = (!length(grp) || grp === '*');
			let filterSet = null;
			if (length(trim('' + (args.ids ?? '')))) {
				filterSet = {};
				for (let id in split(trim('' + args.ids), ',')) filterSet[id] = true;
			}
			let targets = filter(cat.profiles, p => (allGroups || p.group === grp) && (!filterSet || exists(filterSet, p.id)));
			res = { ok: true, method: m, results: ping_nodes_batch(targets, m, s.core, s.fingerprint) };
		} else if (method === 'start') {
			let u = cursor();
			u.load('v2crack');
			u.set('v2crack', 'main', 'enabled', '1');
			u.save('v2crack');
			u.commit('v2crack');
			run_cmd('/etc/init.d/v2crack enable >/dev/null 2>&1');
			let r = run_cmd('/etc/init.d/v2crack restart 2>&1');
			res = { ok: r.code === 0, running: is_running(), output: r.out };
		} else if (method === 'stop') {
			let u = cursor();
			u.load('v2crack');
			u.set('v2crack', 'main', 'enabled', '0');
			u.save('v2crack');
			u.commit('v2crack');
			run_cmd('/etc/init.d/v2crack stop >/dev/null 2>&1');
			run_cmd('/etc/init.d/v2crack disable >/dev/null 2>&1');
			res = { ok: true, running: is_running() };
		} else if (method === 'restart') {
			let r = run_cmd('/etc/init.d/v2crack restart 2>&1');
			res = { ok: r.code === 0, running: is_running(), output: r.out };
		} else if (method === 'check_ip') {
			res = check_external_ip();
		} else if (method === 'inspect_config') {
			let gen = generate_runtime_config(null);
			if (!gen.ok) res = gen;
			else {
				let tree = args.reveal ? gen.config : redact_tree(gen.config);
				res = { ok: true, json: sprintf('%.2J', tree) };
			}
		} else if (method === 'get_logs') {
			let fileLog = fs.readfile(LOG_PATH) ?? '';
			let sysLog = run_cmd('logread -e v2crack -l 80 2>/dev/null').out;
			res = { ok: true, log: trim(fileLog + '\n' + sysLog) };
		} else if (method === 'clear_logs') {
			fs.writefile(LOG_PATH, '');
			res = { ok: true };
		}

		print(sprintf('%J', res), '\n');
		exit(0);
	}
}
