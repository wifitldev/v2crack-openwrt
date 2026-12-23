'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';
'require view.v2crack.i18n as i18n';

var t = function(ru, en) { return i18n.t(ru, en); };

var callIfaces = rpc.declare({ object: 'v2crack', method: 'list_interfaces', expect: {} });
var callSetOption = rpc.declare({ object: 'v2crack', method: 'set_option', params: [ 'key', 'value' ], expect: {} });
var callRestart = rpc.declare({ object: 'v2crack', method: 'restart', expect: {} });
var callStatus = rpc.declare({ object: 'v2crack', method: 'status', expect: {} });

var COUNTRIES = [
	['RU', 'Россия (RU)', 'Russia (RU)'], ['BY', 'Беларусь (BY)', 'Belarus (BY)'],
	['KZ', 'Казахстан (KZ)', 'Kazakhstan (KZ)'], ['UA', 'Украина (UA)', 'Ukraine (UA)'],
	['CN', 'Китай (CN)', 'China (CN)'], ['IR', 'Иран (IR)', 'Iran (IR)'],
	['DE', 'Германия (DE)', 'Germany (DE)'], ['NL', 'Нидерланды (NL)', 'Netherlands (NL)'],
	['FI', 'Финляндия (FI)', 'Finland (FI)'], ['PL', 'Польша (PL)', 'Poland (PL)'],
	['GB', 'Великобритания (GB)', 'United Kingdom (GB)'], ['US', 'США (US)', 'United States (US)'],
	['TR', 'Турция (TR)', 'Turkey (TR)'], ['FR', 'Франция (FR)', 'France (FR)'],
	['JP', 'Япония (JP)', 'Japan (JP)']
];

function isValidIpv4OrCidr(val) {
	var parts = String(val || '').trim().split('/');
	if (parts.length > 2 || !parts[0]) return false;
	var addr = parts[0], maxPrefix = 0;
	if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(addr)) {
		if (addr.split('.').some(function(n) { return Number(n) > 255; })) return false;
		maxPrefix = 32;
	} else if (addr.indexOf(':') >= 0 && /^[0-9a-f:.]+$/i.test(addr)) {
		maxPrefix = 128;
	} else return false;
	if (parts.length === 1) return true;
	return /^\d+$/.test(parts[1]) && Number(parts[1]) >= 0 && Number(parts[1]) <= maxPrefix;
}

function isValidIp(val) {
	if (/^(?:geoip:!?[a-z0-9][a-z0-9_-]*|ext:geoip-countries\.dat:[a-z]{2})$/i.test(val)) return true;
	var parts = val.split('/');
	if (parts.length > 2 || !parts[0]) return false;
	var addr = parts[0], maxPrefix = 0;
	if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(addr)) {
		if (addr.split('.').some(function(n) { return Number(n) > 255; })) return false;
		maxPrefix = 32;
	} else if (addr.indexOf(':') >= 0 && /^[0-9a-f:.]+$/i.test(addr)) {
		maxPrefix = 128;
	} else return false;
	if (parts.length === 1) return true;
	return /^\d+$/.test(parts[1]) && Number(parts[1]) >= 0 && Number(parts[1]) <= maxPrefix;
}

function isValidDomain(val) {
	if (!val || /\s/.test(val) || val.indexOf('://') >= 0) return false;
	var colon = val.indexOf(':');
	if (colon < 0) return true;
	var prefix = val.slice(0, colon);
	var target = val.slice(colon + 1);
	return Boolean(target) && ['domain','full','keyword','regexp','geosite','ext'].indexOf(prefix) >= 0;
}

function validateRulesText(text) {
	var lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
	for (var i = 0; i < lines.length; i++) {
		var trimmed = lines[i].trim();
		if (!trimmed || trimmed.charAt(0) === '#') continue;
		var m = trimmed.match(/^(\S+)\s+(\S+)\s+(.+)$/);
		if (!m || ['vpn','direct','block'].indexOf(m[1]) < 0 || ['domain','ip'].indexOf(m[2]) < 0 ||
			(m[2] === 'ip' && !isValidIp(m[3].trim())) ||
			(m[2] === 'domain' && !isValidDomain(m[3].trim()))) {
			return t(
				'Ошибка в строке ' + (i + 1) + ': ожидается действие (vpn/direct/block), тип (domain/ip) и корректный адрес.',
				'Error on line ' + (i + 1) + ': expected action (vpn/direct/block), type (domain/ip), and valid address.'
			);
		}
	}
	return '';
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('v2crack'),
			callIfaces()
		]);
	},

	buildInterfacePanel: function(info) {
		var state = {
			mode: (info && info.iface_mode) || 'exclude',
			autoWan: info ? (info.auto_detect_wan !== false) : true,
			selected: {},
			bypassClients: {},
			dhcpClients: (info && info.dhcp_clients) || [],
			blockQuic: Boolean(info && info.block_quic),
			sendHwid: info ? (info.send_hwid !== false) : true,
			wan: (info && info.wan) || '',
			groups: (info && info.groups) || { wan: [], ethernet: [], wifi: [], other: [] },
			dirty: false
		};
		((info && info.selected_ifaces) || []).forEach(function(n) { state.selected[n] = true; });
		((info && info.bypass_clients) || []).forEach(function(ip) { state.bypassClients[ip] = true; });

		var panel = E('div', { 'class': 'v2c-ifaces-root' });
		var css = E('style', {}, [
			'.v2c-ifaces-root{margin:24px 0 18px}',
			'.v2c-ifaces-root h3{margin:16px 0 6px;font-size:16px}',
			'.v2c-ifaces-desc{font-size:12.5px;opacity:.78;margin:0 0 10px}',
			'.v2c-radio-card{display:flex;align-items:flex-start;gap:10px;padding:12px 14px;margin-bottom:8px;border-radius:8px;border:1px solid rgba(128,128,128,.3);background:rgba(128,128,128,.06);cursor:pointer}',
			'.v2c-radio-card.active{border-color:#2b7de9;background:rgba(43,125,233,.14)}',
			'.v2c-radio-card input{margin-top:3px}',
			'.v2c-box{padding:12px 14px;margin-bottom:10px;border-radius:8px;border:1px solid rgba(128,128,128,.28);background:rgba(128,128,128,.05)}',
			'.v2c-box-title{font-weight:600;margin-bottom:8px;font-size:13px}',
			'.v2c-iface-grid{display:flex;flex-wrap:wrap;gap:8px}',
			'.v2c-iface-chip{display:inline-flex;align-items:center;gap:8px;min-width:140px;padding:8px 12px;border-radius:6px;border:1px solid rgba(128,128,128,.32);background:rgba(0,0,0,.15);cursor:pointer;font-size:13px}',
			'.v2c-iface-chip.checked{border-color:#2b7de9;background:rgba(43,125,233,.18)}',
			'.v2c-dev-meta{font-size:11.5px;opacity:.72;margin-left:2px}',
			'.v2c-manual-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}',
			'.v2c-extra-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:10px;margin-bottom:12px}',
			'.v2c-extra-card{display:flex;align-items:flex-start;gap:10px;padding:12px 14px;border-radius:8px;border:1px solid rgba(128,128,128,.28);background:rgba(128,128,128,.05);cursor:pointer}',
			'.v2c-banners{border-radius:8px;overflow:hidden;border:1px solid rgba(128,128,128,.25);margin-top:12px}',
			'.v2c-banner{padding:9px 14px;font-size:12.5px;line-height:1.45}',
			'.v2c-b-info{background:rgba(43,125,233,.16);color:#7cb8ff}',
			'.v2c-b-ok{background:rgba(46,157,91,.16);color:#7ee2a8}',
			'.v2c-b-warn{background:rgba(217,155,38,.18);color:#f5c563}'
		].join(''));

		var body = E('div', {});

		function selectedList() {
			return Object.keys(state.selected).filter(function(k) { return state.selected[k]; }).sort();
		}
		function bypassClientList() {
			return Object.keys(state.bypassClients).filter(function(k) { return state.bypassClients[k]; }).sort();
		}

		var saveIfaces = function(andRestart) {
			var updates = [
				['iface_mode', state.mode],
				['auto_detect_wan', state.autoWan ? '1' : '0'],
				['selected_ifaces', selectedList().join(',')],
				['bypass_clients', bypassClientList().join(',')],
				['block_quic', state.blockQuic ? '1' : '0'],
				['send_hwid', state.sendHwid ? '1' : '0']
			];
			return updates.reduce(function(chain, pair) {
				return chain.then(function() { return callSetOption(pair[0], pair[1]); });
			}, Promise.resolve()).then(function() {
				state.dirty = false;
				if (!andRestart) return;
				return callStatus().then(function(st) {
					if (st && st.running) return callRestart();
				});
			});
		};
		this._saveIfaces = saveIfaces;
		this._ifaceState = state;

		function renderBody() {
			body.innerHTML = '';

			// 1. Mode radio cards
			var modes = [
				['exclude',
					t('⭕ Режим исключения (универсальный)', '⭕ Exclusion Mode (Universal)'),
					t('Обрабатывать трафик со всех интерфейсов, кроме выбранных. Автоматически обнаруживает и исключает WAN. Рекомендуется для большинства пользователей.',
					  'Proxy traffic from all interfaces except selected ones. Automatically detects and excludes WAN. Recommended for most users.')],
				['include',
					t('🎯 Явный режим (точный контроль)', '🎯 Explicit Mode (Strict Control)'),
					t('Обрабатывать трафик только с выбранных интерфейсов. Более безопасно, но требует ручного выбора нужных LAN/Wi-Fi интерфейсов.',
					  'Proxy traffic only from selected interfaces. Safer, requires manually picking LAN/Wi-Fi interfaces.')]
			];
			body.appendChild(E('h3', {}, t('Режим обработки интерфейсов', 'Interface Handling Mode')));
			body.appendChild(E('p', { 'class': 'v2c-ifaces-desc' }, t('Выберите, как обрабатывать сетевые интерфейсы роутера для проксирования.', 'Choose how router network interfaces are handled for proxying.')));
			modes.forEach(function(item) {
				var val = item[0], title = item[1], desc = item[2];
				var rb = E('input', { type: 'radio', name: 'v2c_iface_mode', checked: state.mode === val ? 'checked' : null });
				var card = E('label', { 'class': 'v2c-radio-card' + (state.mode === val ? ' active' : '') }, [
					rb,
					E('div', {}, [
						E('div', { style: 'font-weight:600;margin-bottom:2px' }, title),
						E('div', { style: 'font-size:12px;opacity:.8' }, desc)
					])
				]);
				card.addEventListener('click', function() { state.mode = val; state.dirty = true; renderBody(); });
				body.appendChild(card);
			});

			// 2. Auto WAN checkbox
			var wanChk = E('input', { type: 'checkbox', checked: state.autoWan ? 'checked' : null });
			wanChk.addEventListener('change', function() { state.autoWan = wanChk.checked; state.dirty = true; renderBody(); });
			body.appendChild(E('h3', {}, t('Автоматическое определение интерфейсов', 'Automatic Interface Detection')));
			body.appendChild(E('label', { 'class': 'v2c-box', style: 'display:flex;align-items:center;gap:10px;cursor:pointer' }, [
				wanChk, E('span', {}, t('🔍 Автоматически определять WAN-интерфейс', '🔍 Automatically detect WAN interface') + (state.wan ? (' (' + state.wan + ')') : ''))
			]));

			// 3. Interface categories
			var sectionTitle = state.mode === 'exclude'
				? t('Выберите интерфейсы для исключения', 'Select Interfaces to Exclude')
				: t('Выберите интерфейсы для проксирования', 'Select Interfaces to Proxy');
			var sectionDesc = state.mode === 'exclude'
				? t('Трафик с отмеченных интерфейсов будет идти в обход VPN (напрямую).', 'Traffic from checked interfaces will bypass VPN (direct).')
				: t('Трафик пойдёт через VPN только с отмеченных интерфейсов.', 'Only traffic from checked interfaces will go through VPN.');
			body.appendChild(E('h3', {}, sectionTitle));
			body.appendChild(E('p', { 'class': 'v2c-ifaces-desc' }, sectionDesc));

			var cats = [
				['wan', t('WAN-интерфейсы', 'WAN Interfaces'), '🌐'],
				['ethernet', t('Ethernet-интерфейсы', 'Ethernet Interfaces'), '🔌'],
				['wifi', t('Wi-Fi интерфейсы', 'Wi-Fi Interfaces'), '📶'],
				['other', t('Другие интерфейсы', 'Other Interfaces'), '🔗']
			];
			cats.forEach(function(cat) {
				var list = state.groups[cat[0]] || [];
				if (!list.length) return;
				var chips = list.map(function(name) {
					var isChk = Boolean(state.selected[name]);
					var cb = E('input', { type: 'checkbox', checked: isChk ? 'checked' : null });
					var chip = E('label', { 'class': 'v2c-iface-chip' + (isChk ? ' checked' : '') }, [
						cb, E('span', {}, cat[2] + ' ' + name)
					]);
					cb.addEventListener('change', function() {
						state.selected[name] = cb.checked;
						state.dirty = true;
						renderBody();
					});
					return chip;
				});
				body.appendChild(E('div', { 'class': 'v2c-box' }, [
					E('div', { 'class': 'v2c-box-title' }, cat[1]),
					E('div', { 'class': 'v2c-iface-grid' }, chips)
				]));
			});

			// 4. Device bypass by local IP (DHCP + manual)
			body.appendChild(E('h3', {}, t('Исключить устройства (по локальному IP)', 'Bypass Devices (by Local IP)')));
			body.appendChild(E('p', { 'class': 'v2c-ifaces-desc' }, t(
				'Отмеченные устройства всегда пойдут напрямую в обход VPN (даже если их Wi-Fi или LAN интерфейс проксируется).',
				'Checked devices always bypass VPN and connect directly (even when their Wi-Fi or LAN interface is proxied).'
			)));

			var dhcpByIp = {};
			var devChips = [];
			state.dhcpClients.forEach(function(cl) {
				dhcpByIp[cl.ip] = cl;
				var isChk = Boolean(state.bypassClients[cl.ip]);
				var cb = E('input', { type: 'checkbox', checked: isChk ? 'checked' : null });
				var labelText = (cl.name && cl.name !== cl.ip) ? cl.name : t('Устройство', 'Device');
				var chip = E('label', { 'class': 'v2c-iface-chip' + (isChk ? ' checked' : '') }, [
					cb,
					E('span', {}, [
						'📱 ' + labelText + ' ',
						E('span', { 'class': 'v2c-dev-meta' }, cl.ip)
					])
				]);
				cb.addEventListener('change', function() {
					state.bypassClients[cl.ip] = cb.checked;
					state.dirty = true;
					renderBody();
				});
				devChips.push(chip);
			});

			// Manual IPs not in DHCP list
			bypassClientList().forEach(function(ip) {
				if (dhcpByIp[ip]) return;
				var cb = E('input', { type: 'checkbox', checked: 'checked' });
				var chip = E('label', { 'class': 'v2c-iface-chip checked' }, [
					cb, E('span', {}, '🖥️ ' + ip)
				]);
				cb.addEventListener('change', function() {
					state.bypassClients[ip] = cb.checked;
					state.dirty = true;
					renderBody();
				});
				devChips.push(chip);
			});

			var manualInput = E('input', {
				type: 'text',
				'class': 'cbi-input-text',
				placeholder: t('192.168.1.50 или 192.168.1.0/24', '192.168.1.50 or 192.168.1.0/24'),
				style: 'min-width:220px'
			});
			var btnAddIp = E('button', {
				type: 'button',
				'class': 'cbi-button cbi-button-neutral',
				click: function() {
					var val = manualInput.value.trim();
					if (!isValidIpv4OrCidr(val)) {
						ui.addNotification(null, E('p', t('Введи корректный IPv4 или подсеть (например 192.168.1.50).', 'Enter a valid IPv4 address or CIDR (e.g. 192.168.1.50).')), 'warning');
						return;
					}
					state.bypassClients[val] = true;
					state.dirty = true;
					renderBody();
				}
			}, t('+ Добавить IP', '+ Add IP'));

			body.appendChild(E('div', { 'class': 'v2c-box' }, [
				E('div', { 'class': 'v2c-box-title' }, t('Подключённые устройства (DHCP) и ручные IP', 'Connected Devices (DHCP) & Manual IPs')),
				devChips.length
					? E('div', { 'class': 'v2c-iface-grid' }, devChips)
					: E('div', { style: 'font-size:12.5px;opacity:.7' }, t('DHCP-устройств пока не найдено — можно добавить IP вручную ниже.', 'No DHCP leases found yet — you can add an IP manually below.')),
				E('div', { 'class': 'v2c-manual-row' }, [ manualInput, btnAddIp ])
			]));

			// 5. Extra toggles
			body.appendChild(E('h3', {}, t('Дополнительные настройки', 'Additional Settings')));
			var quicChk = E('input', { type: 'checkbox', checked: state.blockQuic ? 'checked' : null });
			quicChk.addEventListener('change', function() { state.blockQuic = quicChk.checked; state.dirty = true; });
			var hwidChk = E('input', { type: 'checkbox', checked: state.sendHwid ? 'checked' : null });
			hwidChk.addEventListener('change', function() { state.sendHwid = hwidChk.checked; state.dirty = true; });

			body.appendChild(E('div', { 'class': 'v2c-extra-grid' }, [
				E('label', { 'class': 'v2c-extra-card' }, [
					quicChk,
					E('div', {}, [
						E('div', { style: 'font-weight:600;margin-bottom:3px' }, t('🚫 Блокировать трафик QUIC (UDP-порт 443)', '🚫 Block QUIC Traffic (UDP port 443)')),
						E('div', { style: 'font-size:12px;opacity:.78' }, t('Заставляет браузеры и YouTube идти через TCP, что улучшает стабильность прокси и снижает нагрузку на роутер.', 'Forces browsers and YouTube to fall back to TCP for better proxy stability and lower router CPU load.'))
					])
				]),
				E('label', { 'class': 'v2c-extra-card' }, [
					hwidChk,
					E('div', {}, [
						E('div', { style: 'font-weight:600;margin-bottom:3px' }, t('🔑 Добавлять HWID-заголовки к подпискам', '🔑 Send HWID Headers for Subscriptions')),
						E('div', { style: 'font-size:12px;opacity:.78' }, t('Отправляет x-hwid и x-device-model при скачивании подписок (совместимость с Remnawave и Happ).', 'Sends x-hwid and x-device-model when fetching subscriptions (Remnawave / Happ compatibility).'))
					])
				])
			]));

			// 6. Action buttons
			var actions = E('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin:14px 0' }, [
				E('button', {
					type: 'button',
					'class': 'cbi-button cbi-button-positive',
					click: ui.createHandlerFn(this, function() {
						return saveIfaces(true).then(function() {
							ui.addNotification(null, E('p', t('Настройки интерфейсов и устройств сохранены и применены.', 'Interface and device settings saved and applied.')), 'info');
						});
					})
				}, t('Сохранить и применить интерфейсы', 'Save & Apply Interfaces')),
				E('button', {
					type: 'button',
					'class': 'cbi-button cbi-button-neutral',
					click: function() { state.selected = {}; state.bypassClients = {}; state.dirty = true; renderBody(); }
				}, t('Очистить выбор', 'Clear Selection')),
				E('button', {
					type: 'button',
					'class': 'cbi-button cbi-button-action',
					click: ui.createHandlerFn(this, function() {
						return callRestart().then(function() {
							ui.addNotification(null, E('p', t('Служба перезапущена.', 'Service restarted.')), 'info');
						});
					})
				}, t('Перезапустить службу', 'Restart Service'))
			]);
			body.appendChild(actions);

			// 7. Status banners
			var sel = selectedList();
			var byp = bypassClientList();
			var modeSummary = state.mode === 'exclude'
				? t('Режим: Исключения (проксируются все, кроме выбранных', 'Mode: Exclusion (proxy all except selected') + (sel.length ? (': ' + sel.join(', ')) : '') + ')'
				: t('Режим: Явный (проксируются только: ', 'Mode: Explicit (proxy only: ') + (sel.length ? sel.join(', ') : t('ничего не выбрано', 'none selected')) + ')';
			body.appendChild(E('div', { 'class': 'v2c-banners' }, [
				E('div', { 'class': 'v2c-banner v2c-b-info' }, [
					E('div', {}, '📋 ' + modeSummary),
					E('div', {}, t('Авто-определение WAN: ', 'Auto WAN detection: ') + (state.autoWan ? ((state.wan || t('не найден', 'not found')) + ' ✓') : t('отключено', 'disabled'))),
					byp.length ? E('div', {}, t('Устройства в обходе (IP): ', 'Bypassed devices (IP): ') + byp.join(', ')) : ''
				]),
				state.wan ? E('div', { 'class': 'v2c-banner v2c-b-ok' }, t('💡 Обнаруженный WAN-интерфейс: ', '💡 Detected WAN interface: ') + state.wan) : '',
				E('div', { 'class': 'v2c-banner v2c-b-warn' }, t('⚠️ Перезапустите службу после сохранения изменений, если VPN уже запущен', '⚠️ Restart the service after saving changes if VPN is currently running'))
			]));
		}

		renderBody();
		panel.appendChild(css);
		panel.appendChild(body);
		return panel;
	},

	render: function(data) {
		var ifaceInfo = data[1] || {};
		var ifacePanel = this.buildInterfacePanel(ifaceInfo);

		var m = new form.Map('v2crack', t('Маршрутизация', 'Routing'));

		var s = m.section(form.NamedSection, 'main', 'main', t('Правила доменов и IP', 'Domain & IP Rules'));
		s.anonymous = true;

		var o = s.option(form.ListValue, 'routing_mode', t('Режим для остального трафика', 'Default Traffic Action'));
		o.value('profile', t('Из профиля', 'From profile'));
		o.value('vpn', t('Через VPN', 'Via VPN'));
		o.value('direct', t('Напрямую', 'Direct'));
		o.value('block', t('Блокировать', 'Block'));
		o.default = 'vpn';

		o = s.option(form.ListValue, 'routing_strategy', t('Доменная стратегия (Xray)', 'Domain Strategy (Xray)'));
		o.value('profile', t('Из профиля', 'From profile'));
		o.value('AsIs', 'AsIs');
		o.value('IPIfNonMatch', 'IPIfNonMatch');
		o.value('IPOnDemand', 'IPOnDemand');
		o.default = 'IPIfNonMatch';

		o = s.option(form.Flag, 'routing_local', t('Локальные сети IPv4 и IPv6 напрямую', 'Direct local IPv4 & IPv6 networks'));
		o.default = '1';

		var rulesOpt = s.option(form.TextValue, 'routing_rules', t('Правила сверху вниз', 'Rules (top to bottom)'),
			t('Пример: direct domain example.org · vpn ip 203.0.113.0/24 · block domain ads.example.com',
			  'Example: direct domain example.org · vpn ip 203.0.113.0/24 · block domain ads.example.com'));
		rulesOpt.rows = 8;
		rulesOpt.placeholder = 'direct domain ru\ndirect domain xn--p1ai\ndirect ip geoip:ru\nvpn domain youtube.com\nblock domain ads.example.com';
		rulesOpt.validate = function(section_id, value) {
			var err = validateRulesText(value);
			return err || true;
		};

		return m.render().then(function(mapEl) {
			var countrySel = E('select', { style: 'min-width:190px' }, COUNTRIES.map(function(c) {
				return E('option', { value: c[0] }, i18n.isRu() ? c[1] : c[2]);
			}));

			function addPreset(kind) {
				var ta = mapEl.querySelector('textarea');
				if (!ta) return;
				var code = countrySel.value.toLowerCase();
				var suffix = code === 'gb' ? 'uk' : code;
				var lines = (kind === 'domains')
					? (code === 'ru'
						? ['direct domain ru', 'direct domain su', 'direct domain xn--p1ai', 'direct domain geosite:category-ru']
						: ['direct domain ' + suffix])
					: ['direct ip geoip:' + code];
				var existing = {};
				ta.value.split('\n').forEach(function(l) { existing[l.trim()] = true; });
				var merged = [ta.value.trimEnd()].concat(lines.filter(function(l) { return !existing[l]; })).filter(Boolean).join('\n');
				ta.value = merged;
				ta.dispatchEvent(new Event('input', { bubbles: true }));
				ta.dispatchEvent(new Event('change', { bubbles: true }));
			}

			var presetBar = E('div', {
				style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:10px 0 14px;padding:10px 14px;border-radius:8px;border:1px solid rgba(128,128,128,.24);background:rgba(128,128,128,.06)'
			}, [
				E('strong', { style: 'margin-right:4px' }, t('Быстрые пресеты:', 'Quick Presets:')),
				countrySel,
				E('button', { type: 'button', 'class': 'cbi-button cbi-button-neutral', click: function() { addPreset('domains'); } }, t('+ Домены напрямую', '+ Direct Domains')),
				E('button', { type: 'button', 'class': 'cbi-button cbi-button-neutral', click: function() { addPreset('ip'); } }, t('+ IP напрямую', '+ Direct IP'))
			]);

			return E('div', { 'class': 'v2c-routing-wrap' }, [
				mapEl,
				presetBar,
				ifacePanel
			]);
		});
	},

	handleSave: function(ev) {
		var self = this;
		var hadIfaceChanges = Boolean(self._ifaceState && self._ifaceState.dirty);
		var saveIf = self._saveIfaces ? self._saveIfaces(false) : Promise.resolve();
		return saveIf.then(function() {
			return view.prototype.handleSave.call(self, ev).then(function() {
				if (hadIfaceChanges) {
					ui.addNotification(null, E('p', t('Настройки интерфейсов сохранены.', 'Interface settings saved.')), 'info');
				}
			});
		});
	},

	handleSaveApply: function(ev, mode) {
		var self = this;
		var hadIfaceChanges = Boolean(self._ifaceState && self._ifaceState.dirty);
		var saveIf = self._saveIfaces ? self._saveIfaces(true) : Promise.resolve();
		return saveIf.then(function() {
			return view.prototype.handleSave.call(self, ev).then(function() {
				return uci.changes().then(function(changes) {
					var hasUci = changes && Object.keys(changes).length > 0;
					if (hasUci) {
						return ui.changes.apply(mode == '0');
					}
					if (hadIfaceChanges) {
						ui.addNotification(null, E('p', t('Настройки интерфейсов сохранены и применены.', 'Interface settings saved and applied.')), 'info');
					}
				});
			});
		});
	}
});
