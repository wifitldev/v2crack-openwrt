'use strict';
'require view';
'require rpc';
'require ui';
'require poll';
'require view.v2crack.i18n as i18n';

var t = function(ru, en) { return i18n.t(ru, en); };

var callLogs = rpc.declare({ object: 'v2crack', method: 'get_logs', expect: {} });
var callClearLogs = rpc.declare({ object: 'v2crack', method: 'clear_logs', expect: {} });
var callInspect = rpc.declare({ object: 'v2crack', method: 'inspect_config', params: [ 'reveal' ], expect: {} });
var callStatus = rpc.declare({ object: 'v2crack', method: 'status', expect: {} });
var callSysInfo = rpc.declare({ object: 'v2crack', method: 'system_info', expect: {} });
var callSetOption = rpc.declare({ object: 'v2crack', method: 'set_option', params: [ 'key', 'value' ], expect: {} });

function copyText(text) {
	if (navigator.clipboard && navigator.clipboard.writeText) {
		return navigator.clipboard.writeText(text).then(function() { return true; }).catch(function() { return false; });
	}
	var ta = document.createElement('textarea');
	ta.value = text;
	ta.style.position = 'fixed';
	ta.style.opacity = '0';
	document.body.appendChild(ta);
	ta.select();
	var ok = false;
	try { ok = document.execCommand('copy'); } catch (e) {}
	document.body.removeChild(ta);
	return Promise.resolve(ok);
}

function parseLogLine(raw) {
	var line = String(raw || '');
	var dotColor = '#2b7de9'; // blue default ([v2crack] / [INFO])
	var m = line.match(/^\[(\d{2}:\d{2}:\d{2})\]\s+\[([^\]]+)\]\s+\[([^\]]+)\]\s*(.*)$/);
	if (m) {
		var ts = m[1], comp = m[2].toLowerCase(), lvl = m[3].toUpperCase(), msg = m[4];
		if (lvl === 'ERROR' || /error|fail|ошибк/i.test(msg)) dotColor = '#e74c3c';
		else if (lvl === 'WARN') dotColor = '#f5b041';
		else if (comp === 'firewall' || /-> ok|finished|applied|cleaned up/i.test(msg)) dotColor = '#2ecc71';
		else if (lvl === 'DEBUG') dotColor = '#2b7de9';
		return { ts: '[' + ts + ']', rest: '[' + m[2] + '] [' + lvl + '] ' + msg, color: dotColor };
	}
	// Legacy format fallback: "HH:MM:SS  message"
	var m2 = line.match(/^(\d{2}:\d{2}:\d{2})\s+(.*)$/);
	if (m2) {
		var body = m2[2];
		if (/error|fail|ошибк/i.test(body)) dotColor = '#e74c3c';
		else if (/-> ok|finished|added=/i.test(body)) dotColor = '#2ecc71';
		else if (/\[debug\]/i.test(body)) dotColor = '#f5b041';
		return { ts: '[' + m2[1] + ']', rest: '[v2crack] [INFO] ' + body, color: dotColor };
	}
	if (/error|fail/i.test(line)) dotColor = '#e74c3c';
	else if (/firewall|nftables/i.test(line)) dotColor = '#2ecc71';
	return { ts: '', rest: line, color: dotColor };
}

return view.extend({
	load: function() {
		return Promise.all([ callLogs(), callStatus(), callSysInfo() ]);
	},

	render: function(data) {
		var logData = data[0] || {};
		var st = data[1] || {};
		var sys = data[2] || {};
		var paused = false;
		var rawLogText = logData.log || '';

		var style = E('style', {}, [
			'.v2c-log-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}',
			'.v2c-log-status{margin-left:auto;font-size:11px;font-weight:700;padding:3px 8px;border-radius:4px;background:#2980b9;color:#fff;letter-spacing:.03em}',
			'.v2c-log-status.paused{background:#64748b}',
			'.v2c-console{height:calc(100vh - 210px);min-height:440px;overflow:auto;background:#000;color:#e6edf3;border:1px solid #2b2f36;border-radius:4px;font:12.5px/1.55 Consolas,"Cascadia Mono",Monaco,monospace}',
			'.v2c-log-row{display:flex;align-items:flex-start;padding:1px 10px 1px 0;white-space:pre-wrap;word-break:break-word}',
			'.v2c-log-row:last-child{background:#1b1f24}',
			'.v2c-log-num{flex:none;width:44px;padding-right:10px;text-align:right;color:#7d8590;background:#16181c;border-right:1px solid #262a31;user-select:none;margin-right:10px}',
			'.v2c-log-dot{flex:none;width:9px;height:9px;border-radius:50%;margin:5px 8px 0 6px;display:inline-block}',
			'.v2c-log-ts{flex:none;color:#c9d1d9}',
			'.v2c-log-msg{flex:1;color:#e6edf3}',
			'.v2c-log-empty{padding:16px;color:#7d8590}'
		].join(''));

		var consoleBox = E('div', { 'class': 'v2c-console', tabindex: '0' });
		var liveBadge = E('span', { 'class': 'v2c-log-status' }, t('ОБНОВЛЯЕТСЯ', 'LIVE'));

		function renderLines(text) {
			rawLogText = text || '';
			var atBottom = (consoleBox.scrollHeight - consoleBox.clientHeight - consoleBox.scrollTop) < 36;
			var lines = rawLogText.split(/\r?\n/).filter(function(l) { return l.trim().length > 0; });
			consoleBox.innerHTML = '';
			if (!lines.length) {
				consoleBox.appendChild(E('div', { 'class': 'v2c-log-empty' }, t('Журнал пока пуст.', 'Log is empty.')));
				return;
			}
			var frag = document.createDocumentFragment();
			for (var i = 0; i < lines.length; i++) {
				var parsed = parseLogLine(lines[i]);
				var row = E('div', { 'class': 'v2c-log-row' }, [
					E('span', { 'class': 'v2c-log-num' }, String(i + 1)),
					parsed.ts ? E('span', { 'class': 'v2c-log-ts' }, parsed.ts) : '',
					E('span', { 'class': 'v2c-log-dot', style: 'background:' + parsed.color }),
					E('span', { 'class': 'v2c-log-msg' }, parsed.rest)
				]);
				frag.appendChild(row);
			}
			consoleBox.appendChild(frag);
			if (atBottom) consoleBox.scrollTop = consoleBox.scrollHeight;
		}

		renderLines(rawLogText);
		setTimeout(function() { consoleBox.scrollTop = consoleBox.scrollHeight; }, 0);

		poll.add(function() {
			if (paused) return Promise.resolve();
			return callLogs().then(function(r) {
				if (r && r.ok !== false && (r.log || '') !== rawLogText) {
					renderLines(r.log || '');
				}
			}).catch(function() {});
		}, 2);

		var debugChk = E('input', {
			type: 'checkbox',
			checked: st.debug_logs ? 'checked' : null,
			change: function() {
				callSetOption('debug_logs', debugChk.checked ? '1' : '0').then(function() {
					ui.addNotification(null, E('p', t('Уровень логирования сохранён. Перезапусти сервис на вкладке «Статус», чтобы применить.', 'Log level saved. Restart the service on the Status tab to apply.')), 'info');
				});
			}
		});

		var btnPause = E('button', {
			'class': 'cbi-button cbi-button-neutral',
			click: function() {
				paused = !paused;
				btnPause.textContent = paused ? t('Продолжить', 'Resume') : t('Пауза', 'Pause');
				liveBadge.textContent = paused ? t('НА ПАУЗЕ', 'PAUSED') : t('ОБНОВЛЯЕТСЯ', 'LIVE');
				liveBadge.className = 'v2c-log-status' + (paused ? ' paused' : '');
			}
		}, t('Пауза', 'Pause'));

		var btnInspect = E('button', {
			'class': 'cbi-button cbi-button-neutral',
			click: ui.createHandlerFn(this, function() {
				var reveal = E('input', { type: 'checkbox' });
				var cfgPre = E('pre', {
					style: 'max-height:58vh;overflow:auto;padding:10px;background:#000;color:#e6edf3;border-radius:6px;font-size:12px'
				}, 'Загрузка…');
				var cfgNote = E('span', { style: 'font-size:12px;opacity:.8;margin-right:auto' }, 'Секреты скрыты');

				function loadCfg() {
					return callInspect(reveal.checked ? 1 : 0).then(function(r) {
						cfgPre.textContent = (r && r.ok) ? r.json : ((r && r.error) || 'Ошибка генерации конфига.');
						cfgNote.textContent = reveal.checked ? '' : 'Секреты скрыты';
					});
				}
				reveal.addEventListener('change', loadCfg);
				loadCfg();

				ui.showModal('Конфиг ядра (' + (st.core || 'xray') + ' · ' + (st.mode || 'tproxy') + ')', [
					E('label', { style: 'display:inline-flex;align-items:center;gap:6px;margin-bottom:8px' }, [
						reveal, ' Показать секреты'
					]),
					cfgPre,
					E('div', { style: 'display:flex;align-items:center;gap:8px;margin-top:10px' }, [
						cfgNote,
						E('button', {
							'class': 'cbi-button cbi-button-positive',
							click: function() {
								copyText(cfgPre.textContent).then(function(ok) {
									cfgNote.textContent = ok ? 'Скопировано' : 'Выдели и Ctrl+C';
								});
							}
						}, 'Скопировать'),
						E('button', { 'class': 'cbi-button', click: ui.hideModal }, 'Закрыть')
					])
				]);
			})
		}, t('Конфиг JSON', 'Config JSON'));

		var btnCopy = E('button', {
			'class': 'cbi-button cbi-button-neutral',
			click: function() {
				var header = '=== V2Crack OpenWrt ' + (sys.version || '0.2.0-beta.1') +
					' | ' + (sys.model || 'OpenWrt') + ' (' + (sys.openwrt || '') + ', ' + (sys.target || '') + ')' +
					' | ' + (st.core || 'xray') + ' (' + (st.mode || 'tproxy') + ') ===\n';
				copyText(header + rawLogText).then(function(ok) {
					ui.addNotification(null, E('p', ok ? t('Логи скопированы.', 'Logs copied.') : t('Не удалось скопировать.', 'Copy failed.')), 'info');
				});
			}
		}, t('Скопировать', 'Copy'));

		var btnClear = E('button', {
			'class': 'cbi-button cbi-button-neutral',
			click: ui.createHandlerFn(this, function() {
				return callClearLogs().then(function() { renderLines(''); });
			})
		}, t('Очистить', 'Clear'));

		return E('div', { 'class': 'cbi-map' }, [
			style,
			E('div', { 'class': 'v2c-log-bar' }, [
				E('label', { style: 'display:inline-flex;align-items:center;gap:6px;margin-right:4px' }, [ debugChk, t(' Подробные логи', ' Verbose logs') ]),
				btnPause, btnInspect, btnCopy, btnClear, liveBadge
			]),
			consoleBox
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
