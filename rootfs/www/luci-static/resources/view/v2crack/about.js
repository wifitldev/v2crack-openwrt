'use strict';
'require view';
'require rpc';
'require view.v2crack.i18n as i18n';

var t = function(ru, en) { return i18n.t(ru, en); };

var callStatus = rpc.declare({ object: 'v2crack', method: 'status', expect: {} });
var callSysInfo = rpc.declare({ object: 'v2crack', method: 'system_info', expect: {} });

return view.extend({
	load: function() {
		return Promise.all([ callStatus(), callSysInfo() ]);
	},

	render: function(data) {
		var st = data[0] || {};
		var sys = data[1] || {};
		var cores = st.cores || {};

		var style = E('style', {}, [
			'.v2c-about{max-width:780px}',
			'.v2c-about-card{padding:16px 20px;margin-bottom:14px;border-radius:10px;border:1px solid rgba(128,128,128,.28);background:rgba(128,128,128,.06)}',
			'.v2c-about-title{font-size:20px;font-weight:700;margin:0 0 6px}',
			'.v2c-about-sub{font-size:13px;opacity:.8;margin:0 0 12px}',
			'.v2c-about-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;margin-top:10px}',
			'.v2c-link-card{display:flex;flex-direction:column;gap:4px;padding:14px 16px;border-radius:8px;border:1px solid rgba(128,128,128,.3);background:rgba(128,128,128,.08);text-decoration:none;color:inherit;transition:border-color .15s,background .15s}',
			'.v2c-link-card:hover{border-color:#2b7de9;background:rgba(43,125,233,.14);text-decoration:none}',
			'.v2c-link-title{font-weight:700;font-size:14px}',
			'.v2c-link-desc{font-size:12.5px;opacity:.78}',
			'.v2c-link-url{font-size:12px;color:#58a6ff;margin-top:4px;word-break:break-all}',
			'.v2c-kv{display:grid;grid-template-columns:150px 1fr;gap:6px 12px;font-size:13px}',
			'.v2c-kv-k{opacity:.7}'
		].join(''));

		var links = [
			{
				title: t('Telegram-канал V2Crack', 'V2Crack Telegram Channel'),
				desc: t('Новости, обновления и обсуждение проекта', 'News, releases, and community updates'),
				url: 'https://t.me/v2crackNG'
			},
			{
				title: 'V2CrackNG (Android)',
				desc: t('Клиент для Android — APK и обновления в Telegram', 'Android client — APK builds & updates in Telegram'),
				url: 'https://t.me/v2crackNG'
			},
			{
				title: 'v2crackPC (Windows / Linux)',
				desc: t('Исходный код и релизы клиента для ПК на GitHub', 'Windows & Linux desktop client source code & releases on GitHub'),
				url: 'https://github.com/wifitldev/v2crackpc'
			},
			{
				title: 'V2Crack OpenWrt',
				desc: t('Репозиторий этого LuCI-клиента для роутеров OpenWrt', 'Source code & installer for this OpenWrt LuCI client'),
				url: 'https://github.com/wifitldev/v2crack-openwrt'
			}
		];

		var linkCards = links.map(function(item) {
			return E('a', {
				'class': 'v2c-link-card',
				href: item.url,
				target: '_blank',
				rel: 'noopener noreferrer'
			}, [
				E('span', { 'class': 'v2c-link-title' }, item.title),
				E('span', { 'class': 'v2c-link-desc' }, item.desc),
				E('span', { 'class': 'v2c-link-url' }, item.url)
			]);
		});

		return E('div', { 'class': 'cbi-map v2c-about' }, [
			style,
			E('div', { 'class': 'v2c-about-card' }, [
				E('div', { 'class': 'v2c-about-title' }, 'V2Crack OpenWrt'),
				E('div', { 'class': 'v2c-about-sub' }, t('Версия ', 'Version ') + (sys.version || '1.0.0')),
				E('div', { 'class': 'v2c-about-grid' }, linkCards)
			]),
			E('div', { 'class': 'v2c-about-card' }, [
				E('h3', { style: 'margin:0 0 10px;font-size:15px' }, t('Система и ядра', 'System & Cores')),
				E('div', { 'class': 'v2c-kv' }, [
					E('div', { 'class': 'v2c-kv-k' }, t('Устройство', 'Device')),
					E('div', {}, sys.model || 'OpenWrt'),
					E('div', { 'class': 'v2c-kv-k' }, t('Прошивка', 'Firmware')),
					E('div', {}, (sys.openwrt || '—') + (sys.target ? (' (' + sys.target + ')') : '')),
					E('div', { 'class': 'v2c-kv-k' }, 'Xray-core'),
					E('div', {}, cores.xray_installed ? (cores.xray_version || t('установлен', 'installed')) : t('не установлен', 'not installed')),
					E('div', { 'class': 'v2c-kv-k' }, 'sing-box'),
					E('div', {}, cores.singbox_installed ? (cores.singbox_version || t('установлен', 'installed')) : t('не установлен', 'not installed'))
				])
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
