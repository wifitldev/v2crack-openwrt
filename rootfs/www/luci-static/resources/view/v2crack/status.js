'use strict';
'require view';
'require form';
'require rpc';
'require ui';
'require uci';
'require view.v2crack.i18n as i18n';
'require view.v2crack.flags as flags';

var t = function(ru, en) { return i18n.t(ru, en); };

var callStatus = rpc.declare({ object: 'v2crack', method: 'status', expect: {} });
var callStart = rpc.declare({ object: 'v2crack', method: 'start', expect: {} });
var callStop = rpc.declare({ object: 'v2crack', method: 'stop', expect: {} });
var callRestart = rpc.declare({ object: 'v2crack', method: 'restart', expect: {} });
var callCheckIp = rpc.declare({ object: 'v2crack', method: 'check_ip', expect: {} });
var callSyncCron = rpc.declare({ object: 'v2crack', method: 'sync_cron', expect: {} });

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('v2crack'),
			callStatus()
		]);
	},

	render: function(data) {
		var st = data[1] || {};
		var cores = st.cores || {};
		var active = st.active_profile;

		var style = E('style', {}, [
			'.v2c-hero{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:14px;padding:16px 20px;margin:10px 0 18px;border-radius:10px;border:1px solid rgba(128,128,128,.28);background:rgba(128,128,128,.08)}',
			'.v2c-title{display:flex;align-items:center;gap:10px;font-size:18px;font-weight:700;margin:0 0 6px}',
			'.v2c-pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;line-height:1.3;color:#fff}',
			'.v2c-pill-on{background:#2e9d5b}.v2c-pill-off{background:#64748b}',
			'.v2c-meta{font-size:13px;opacity:.88;margin:2px 0}',
			'.v2c-sub{font-size:12px;opacity:.7;margin-top:4px}',
			'.v2c-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}',
			'.v2c-ip{font-size:13px;opacity:.9;padding:0 4px}',
			'.v2c-lang-sel{min-width:auto!important;width:auto!important;padding:4px 8px}',
			'.v2c-flag{width:16px;height:16px;border-radius:50%;object-fit:cover;box-shadow:0 0 0 1px rgba(128,128,128,.32);vertical-align:-3px;margin-right:5px}',
			'.v2c-page .cbi-value-field select,.v2c-page .cbi-value-field input[type="text"]{min-width:250px;max-width:100%}'
		].join(''));

		var statusBadge = E('span', {
			'class': 'v2c-pill ' + (st.running ? 'v2c-pill-on' : 'v2c-pill-off')
		}, st.running ? t('● Подключён', '● Connected') : t('○ Отключён', '○ Disconnected'));

		var ipResult = E('span', { 'class': 'v2c-ip' }, '');

		var btnToggle = E('button', {
			'class': 'cbi-button ' + (st.running ? 'cbi-button-negative' : 'cbi-button-positive'),
			click: ui.createHandlerFn(this, function() {
				var fn = st.running ? callStop : callStart;
				return fn().then(function(res) {
					if (res && res.ok === false && res.output) {
						ui.addNotification(null, E('p', res.output), 'warning');
					}
					window.location.reload();
				});
			})
		}, st.running ? t('Отключить', 'Disconnect') : t('Подключить', 'Connect'));

		var btnRestart = E('button', {
			'class': 'cbi-button cbi-button-action',
			click: ui.createHandlerFn(this, function() {
				return callRestart().then(function() { window.location.reload(); });
			})
		}, t('Перезапустить', 'Restart'));

		var btnIp = E('button', {
			'class': 'cbi-button cbi-button-neutral',
			click: ui.createHandlerFn(this, function() {
				ipResult.textContent = t('Проверяем…', 'Checking…');
				return callCheckIp().then(function(r) {
					if (r && r.ok) {
						ipResult.textContent = r.ip + (r.country ? ' (' + r.country + ')' : '') +
							(r.via === 'vpn' ? t(' · через VPN', ' · via VPN') : t(' · напрямую', ' · direct'));
					} else {
						ipResult.textContent = (r && r.error) || t('Ошибка проверки IP', 'IP check failed');
					}
				});
			})
		}, t('Проверить IP', 'Check IP'));

		var curLang = i18n.getLang();
		var langSel = E('select', {
			'class': 'v2c-lang-sel',
			title: t('Язык интерфейса', 'Interface language'),
			change: function(ev) {
				i18n.setLang(ev.target.value);
				window.location.reload();
			}
		}, [
			E('option', { value: 'auto', selected: curLang === 'auto' ? 'selected' : null }, '🌐 Auto'),
			E('option', { value: 'ru', selected: curLang === 'ru' ? 'selected' : null }, 'RU'),
			E('option', { value: 'en', selected: curLang === 'en' ? 'selected' : null }, 'EN')
		]);

		var hero = E('div', { 'class': 'v2c-hero' }, [
			E('div', {}, [
				E('div', { 'class': 'v2c-title' }, [ E('span', {}, 'V2Crack'), statusBadge ]),
				E('div', { 'class': 'v2c-meta' }, [
					t('Сервер: ', 'Server: '),
					E('strong', {}, active ? flags.renderLabel(active.name).concat([' · ' + String(active.protocol || '').toUpperCase()]) : t('не выбран (открой вкладку «Профили»)', 'not selected (open Profiles tab)'))
				]),
				E('div', { 'class': 'v2c-sub' }, [
					'Xray: ' + (cores.xray_installed ? (cores.xray_version || t('установлен', 'installed')) : t('не установлен', 'not installed')),
					'  ·  ',
					'sing-box: ' + (cores.singbox_installed ? (cores.singbox_version || t('установлен', 'installed')) : t('не установлен', 'not installed'))
				])
			]),
			E('div', { 'class': 'v2c-actions' }, [ btnToggle, st.running ? btnRestart : '', btnIp, ipResult, langSel ])
		]);

		var m = new form.Map('v2crack', t('Настройки', 'Settings'));
		var s = m.section(form.NamedSection, 'main', 'main', t('Основные настройки', 'General Settings'));
		s.anonymous = true;

		var o = s.option(form.ListValue, 'core', t('Ядро', 'Core'),
			t('Оба ядра поддерживают VLESS, VMess, Trojan, Shadowsocks, WireGuard и Hysteria 2. Xray-core дополнительно поддерживает XHTTP (рекомендуется по умолчанию).',
			  'Both cores support VLESS, VMess, Trojan, Shadowsocks, WireGuard, and Hysteria 2. Xray-core also supports XHTTP (recommended default).'));
		o.value('xray', t('Xray-core (все протоколы + XHTTP)', 'Xray-core (all protocols + XHTTP)'));
		o.value('sing-box', t('sing-box (все протоколы, без XHTTP)', 'sing-box (all protocols, no XHTTP)'));
		o.default = 'xray';

		o = s.option(form.ListValue, 'mode', t('Режим подключения', 'Proxy Mode'),
			t('TProxy (nftables) работает быстрее на роутерах; TUN создаёт виртуальный интерфейс.',
			  'TProxy (nftables) is faster on routers; TUN creates a virtual network interface.'));
		o.value('tproxy', 'TProxy (nftables)');
		o.value('tun', t('TUN (интерфейс)', 'TUN (interface)'));
		o.default = 'tproxy';

		o = s.option(form.ListValue, 'ping_method', t('Тип пинга', 'Ping Method'),
			t('Прокси GET/HEAD запускает реальный HTTPS-тест через временный экземпляр выбранного ядра.',
			  'Proxy GET/HEAD runs a real HTTPS probe through a temporary instance of the selected core.'));
		o.value('icmp', 'ICMP');
		o.value('tcp', 'TCP');
		o.value('proxy-get', t('Через прокси · GET', 'Via Proxy · GET'));
		o.value('proxy-head', t('Через прокси · HEAD', 'Via Proxy · HEAD'));
		o.default = 'proxy-get';

		o = s.option(form.ListValue, 'fingerprint', t('Отпечаток REALITY', 'REALITY Fingerprint'),
			t('Применяется к REALITY-подключениям и при прокси-пинге.', 'Applied to REALITY connections and proxy probes.'));
		o.value('firefox', 'Firefox');
		o.value('chrome', 'Chrome');
		o.value('edge', 'Edge');
		o.value('safari', 'Safari');
		o.value('ios', 'iOS');
		o.value('android', 'Android');
		o.value('profile', t('Из профиля', 'From profile'));
		o.default = 'firefox';

		o = s.option(form.ListValue, 'auto_update', t('Автообновление подписок', 'Subscription Auto-Update'),
			t('Работает через системный планировщик cron на роутере.', 'Uses the router system cron scheduler.'));
		o.value('off', t('Отключено', 'Disabled'));
		o.value('6', t('Каждые 6 ч', 'Every 6h'));
		o.value('24', t('Каждые 24 ч', 'Every 24h'));
		o.value('provider', t('По заголовку подписки', 'By subscription header'));
		o.default = 'off';

		o = s.option(form.Value, 'tproxy_port', t('Порт TProxy', 'TProxy Port'));
		o.datatype = 'port';
		o.default = '12345';
		o.depends('mode', 'tproxy');

		o = s.option(form.Value, 'http_port', t('Локальный HTTP-порт', 'Local HTTP Port'),
			t('Для проверки внешнего IP и локального HTTP-прокси.', 'Used for external IP check and local HTTP proxy.'));
		o.datatype = 'port';
		o.default = '10809';

		o = s.option(form.Value, 'socks_port', t('Локальный SOCKS5-порт', 'Local SOCKS5 Port'));
		o.datatype = 'port';
		o.default = '10808';

		o = s.option(form.Value, 'tun_name', t('Имя интерфейса TUN', 'TUN Interface Name'));
		o.default = 'v2crack0';
		o.depends('mode', 'tun');

		o = s.option(form.Flag, 'debug_logs', t('Подробные логи ядра', 'Verbose Core Logs'),
			t('Включает debug-вывод Xray / sing-box.', 'Enables debug logging in Xray / sing-box.'));
		o.default = '0';

		var origSaveApply = this.handleSaveApply;
		this.handleSaveApply = function(ev, mode) {
			return origSaveApply.call(this, ev, mode).then(function() {
				return callSyncCron();
			});
		};

		return m.render().then(function(mapEl) {
			mapEl.classList.add('v2c-page');
			var firstSection = mapEl.querySelector('.cbi-section');
			if (firstSection) {
				mapEl.insertBefore(style, firstSection);
				mapEl.insertBefore(hero, firstSection);
			} else {
				mapEl.prepend(hero);
				mapEl.prepend(style);
			}
			return mapEl;
		});
	}
});
