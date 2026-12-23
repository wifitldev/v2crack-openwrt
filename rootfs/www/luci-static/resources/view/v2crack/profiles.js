'use strict';
'require view';
'require rpc';
'require ui';
'require view.v2crack.qr as qr';
'require view.v2crack.i18n as i18n';
'require view.v2crack.flags as flags';

var t = function(ru, en) { return i18n.t(ru, en); };

var callList = rpc.declare({ object: 'v2crack', method: 'list_profiles', expect: {} });
var callImport = rpc.declare({ object: 'v2crack', method: 'import', params: [ 'input', 'name' ], expect: {} });
var callRefresh = rpc.declare({ object: 'v2crack', method: 'refresh_group', params: [ 'group' ], expect: {} });
var callManage = rpc.declare({ object: 'v2crack', method: 'manage_group', params: [ 'action', 'group', 'name', 'profile', 'target' ], expect: {} });
var callSelect = rpc.declare({ object: 'v2crack', method: 'select_profile', params: [ 'id' ], expect: {} });
var callExport = rpc.declare({ object: 'v2crack', method: 'export_profile', params: [ 'id' ], expect: {} });
var callPing = rpc.declare({ object: 'v2crack', method: 'ping_profile', params: [ 'id', 'method' ], expect: {} });
var callPingGroup = rpc.declare({ object: 'v2crack', method: 'ping_group', params: [ 'group', 'ids', 'method' ], expect: {} });
var callSetOption = rpc.declare({ object: 'v2crack', method: 'set_option', params: [ 'key', 'value' ], expect: {} });

var PING_STORAGE_KEY = 'v2crack-pings-v1';

var PING_LABELS = {
	icmp: 'ICMP',
	tcp: 'TCP',
	'proxy-get': 'Прокси GET',
	'proxy-head': 'Прокси HEAD'
};

var STATUS_LABELS = {
	waiting: 'Проверка…',
	timeout: 'Тайм-аут',
	unavailable: 'Недоступно',
	unsupported: 'Не подд. ядром',
	coreMissing: 'Ядро не установлено',
	coreExited: 'Ядро завершилось',
	coreTimeout: 'Порт не открылся',
	httpsTimeout: 'HTTPS: тайм-аут',
	httpsTlsError: 'HTTPS: ошибка TLS',
	httpError: 'HTTP ошибка',
	httpsError: 'HTTPS ошибка'
};

function fmtBytes(b) {
	if (b == null) return '';
	if (b >= 1099511627776) return (b / 1099511627776).toFixed(2) + ' ТБ';
	if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' ГБ';
	if (b >= 1048576) return (b / 1048576).toFixed(1) + ' МБ';
	if (b >= 1024) return (b / 1024).toFixed(1) + ' КБ';
	return b + ' Б';
}

function fmtSubInfo(g) {
	if (!g || g.kind !== 'subscription') return '';
	var parts = [];
	if (g.domain && !g.locked) parts.push(g.domain);
	var used = (g.upload || 0) + (g.download || 0);
	if (g.total > 0) parts.push(fmtBytes(used) + ' / ' + fmtBytes(g.total));
	else if (g.upload != null || g.download != null) parts.push(fmtBytes(used));
	if (g.expire > 0) {
		var d = new Date(g.expire * 1000);
		if (!isNaN(d.getTime())) parts.push('до ' + d.toLocaleDateString('ru-RU'));
	}
	if (g.last_updated > 0) {
		var u = new Date(g.last_updated * 1000);
		if (!isNaN(u.getTime())) {
			var dd = String(u.getDate()).padStart(2, '0');
			var mm = String(u.getMonth() + 1).padStart(2, '0');
			var hh = String(u.getHours()).padStart(2, '0');
			var mi = String(u.getMinutes()).padStart(2, '0');
			parts.push(t('обн. ', 'upd. ') + dd + '.' + mm + ' ' + hh + ':' + mi);
		}
	}
	return parts.join(' · ');
}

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

function loadSavedPings() {
	try {
		var raw = localStorage.getItem(PING_STORAGE_KEY);
		var parsed = raw ? JSON.parse(raw) : null;
		return (parsed && typeof parsed === 'object') ? parsed : {};
	} catch (e) { return {}; }
}

function savePings(pings) {
	try { localStorage.setItem(PING_STORAGE_KEY, JSON.stringify(pings)); } catch (e) {}
}

return view.extend({
	state: {
		groups: [],
		profiles: [],
		active: '',
		core: 'xray',
		pingMethod: 'proxy-get',
		currentGroup: 'all',
		search: '',
		sortByPing: false,
		pinging: false,
		pingRunId: 0,
		pingDone: 0,
		pingTotal: 0,
		pings: {}
	},

	load: function() {
		this.state.pings = loadSavedPings();
		return callList();
	},

	render: function(data) {
		this.applyData(data);
		this.container = E('div', { 'class': 'cbi-map' });
		this.redraw();
		return this.container;
	},

	applyData: function(data) {
		this.state.groups = (data && data.groups) || [];
		this.state.profiles = (data && data.profiles) || [];
		this.state.active = (data && data.active) || '';
		if (data && data.ping_method) this.state.pingMethod = data.ping_method;
		if (data && data.core) this.state.core = data.core;
		if (this.state.currentGroup !== 'all' && !this.state.groups.some(function(g) { return g.id === this.state.currentGroup; }, this)) {
			this.state.currentGroup = 'all';
		}
	},

	reloadData: function() {
		var self = this;
		return callList().then(function(d) {
			self.applyData(d);
			self.redraw();
		});
	},

	pingKey: function(id) {
		var m = this.state.pingMethod;
		return m + (m.indexOf('proxy-') === 0 ? ':' + this.state.core : '') + ':' + id;
	},

	getPing: function(id) {
		return this.state.pings[this.pingKey(id)] || null;
	},

	formatPingCell: function(id) {
		var methodLabel = PING_LABELS[this.state.pingMethod] || 'TCP';
		var pr = this.getPing(id);
		return methodLabel + ' · ' + (pr
			? (pr.status === 'ok' ? (pr.ms + ' мс') : (STATUS_LABELS[pr.status] || pr.status))
			: '—');
	},

	updatePingCellInPlace: function(id) {
		if (!this.container) return;
		var cell = this.container.querySelector('[data-ping-cell="' + id + '"]');
		if (cell) cell.textContent = this.formatPingCell(id);
	},

	matchesSearch: function(p) {
		var q = (this.state.search || '').trim().toLowerCase();
		if (!q) return true;
		var grp = this.state.groups.find(function(g) { return g.id === p.group; });
		var hay = ((p.name || '') + ' ' + (grp ? grp.name : '') + ' ' + (p.protocol || '') + ' ' + (p.security || '') + ' ' + (p.transport || '')).toLowerCase();
		return hay.indexOf(q) >= 0;
	},

	visibleProfiles: function() {
		var self = this;
		var list = this.state.profiles.filter(function(p) {
			if (self.state.currentGroup !== 'all' && p.group !== self.state.currentGroup) return false;
			return self.matchesSearch(p);
		});
		list.sort(function(a, b) {
			if (Boolean(b.pinned) !== Boolean(a.pinned)) return b.pinned ? 1 : -1;
			if (self.state.sortByPing) {
				var pa = self.getPing(a.id);
				var pb = self.getPing(b.id);
				var ma = (pa && pa.status === 'ok' && pa.ms > 0) ? pa.ms : 999999;
				var mb = (pb && pb.status === 'ok' && pb.ms > 0) ? pb.ms : 999999;
				if (ma !== mb) return ma - mb;
			}
			return (a.sub_order || 0) - (b.sub_order || 0);
		});
		return list;
	},

	runUnifiedPingAll: function() {
		var self = this;
		if (this.state.pinging) return Promise.resolve();
		var targets = this.visibleProfiles();
		if (!targets.length) return Promise.resolve();

		var method = this.state.pingMethod;
		var concurrency = (method.indexOf('proxy-') === 0) ? 2 : 6;
		var runId = ++this.state.pingRunId;
		this.state.pinging = true;
		this.state.pingDone = 0;
		this.state.pingTotal = targets.length;
		targets.forEach(function(p) {
			self.state.pings[self.pingKey(p.id)] = { status: 'waiting', ms: 0 };
		});
		this.redraw();

		var cursorIdx = 0;
		function worker() {
			if (self.state.pingRunId !== runId || cursorIdx >= targets.length) return Promise.resolve();
			var prof = targets[cursorIdx++];
			return callPing(prof.id, method).then(function(r) {
				if (self.state.pingRunId !== runId) return;
				self.state.pings[self.pingKey(prof.id)] = r || { id: prof.id, status: 'timeout', ms: 0, method: method };
				self.updatePingCellInPlace(prof.id);
				self.state.pingDone++;
				var btn = self.container && self.container.querySelector('[data-ping-all-btn]');
				if (btn) btn.textContent = 'Проверяем ' + self.state.pingDone + ' / ' + self.state.pingTotal + '…';
				savePings(self.state.pings);
				return worker();
			}).catch(function() {
				if (self.state.pingRunId !== runId) return;
				self.state.pings[self.pingKey(prof.id)] = { id: prof.id, status: 'timeout', ms: 0, method: method };
				self.updatePingCellInPlace(prof.id);
				self.state.pingDone++;
				var btn = self.container && self.container.querySelector('[data-ping-all-btn]');
				if (btn) btn.textContent = 'Проверяем ' + self.state.pingDone + ' / ' + self.state.pingTotal + '…';
				savePings(self.state.pings);
				return worker();
			});
		}

		var workers = [];
		for (var w = 0; w < Math.min(concurrency, targets.length); w++) workers.push(worker());
		return Promise.all(workers).then(function() {
			if (self.state.pingRunId === runId) {
				self.state.pinging = false;
				savePings(self.state.pings);
				self.redraw();
			}
		});
	},

	stopUnifiedPing: function() {
		this.state.pingRunId++;
		this.state.pinging = false;
		var self = this;
		this.state.profiles.forEach(function(p) {
			var k = self.pingKey(p.id);
			if (self.state.pings[k] && self.state.pings[k].status === 'waiting') delete self.state.pings[k];
		});
		savePings(this.state.pings);
		this.redraw();
	},

	openAddModal: function() {
		var self = this;
		var kindSel = E('select', { style: 'width:100%;margin-bottom:8px' }, [
			E('option', { value: 'config' }, 'Одиночный конфиг (ссылка или JSON)'),
			E('option', { value: 'subscription' }, 'Подписка (HTTPS)'),
			E('option', { value: 'group' }, 'Пустая группа (папка)')
		]);
		var nameWrap = E('div', { style: 'margin-bottom:8px;display:none' });
		var nameEl = E('input', { type: 'text', style: 'width:100%', placeholder: 'Название группы или подписки' });
		nameWrap.appendChild(nameEl);

		var inputWrap = E('div', { style: 'margin-bottom:8px' });
		var inputEl = E('textarea', {
			rows: 5, style: 'width:100%;font-family:monospace',
			placeholder: 'vless://... / vmess://... / trojan://... / ss://... / hy2://... или JSON'
		});
		inputWrap.appendChild(inputEl);

		var fileWrap = E('div', { style: 'margin-bottom:8px' });
		var fileEl = E('input', { type: 'file', accept: '.json,application/json' });
		fileEl.addEventListener('change', function() {
			var f = fileEl.files && fileEl.files[0];
			if (!f) return;
			var reader = new FileReader();
			reader.onload = function() { inputEl.value = String(reader.result || ''); };
			reader.readAsText(f);
		});
		fileWrap.appendChild(E('label', { style: 'font-size:12px;opacity:.8;display:block;margin-bottom:4px' }, 'Или загрузить файл JSON:'));
		fileWrap.appendChild(fileEl);

		var msgEl = E('div', { style: 'margin-top:6px;font-size:13px' });

		function updateKind() {
			var k = kindSel.value;
			nameWrap.style.display = (k === 'subscription' || k === 'group') ? '' : 'none';
			inputWrap.style.display = (k === 'group') ? 'none' : '';
			fileWrap.style.display = (k === 'config') ? '' : 'none';
			inputEl.placeholder = (k === 'subscription')
				? 'https://example.com/sub/...'
				: 'vless://... / vmess://... / trojan://... / ss://... / hy2://... или JSON';
		}
		kindSel.addEventListener('change', updateKind);
		updateKind();

		ui.showModal('Добавить', [
			E('label', { style: 'display:block;margin-bottom:4px;font-weight:600' }, 'Что добавить'),
			kindSel,
			nameWrap,
			inputWrap,
			fileWrap,
			msgEl,
			E('div', { 'class': 'right', style: 'margin-top:12px' }, [
				E('button', { 'class': 'cbi-button', click: ui.hideModal }, 'Отмена'),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-positive',
					click: ui.createHandlerFn(self, function() {
						var k = kindSel.value;
						if (k === 'group') {
							return callManage('create_group', '', nameEl.value, '', '').then(function(r) {
								if (!r || !r.ok) { msgEl.style.color = '#e74c3c'; msgEl.textContent = (r && r.error) || 'Ошибка.'; return; }
								if (r.group) self.state.currentGroup = r.group;
								ui.hideModal();
								return self.reloadData();
							});
						}
						msgEl.style.color = '';
						msgEl.textContent = 'Импортируем…';
						return callImport(inputEl.value, nameEl.value).then(function(r) {
							if (!r || !r.ok) {
								msgEl.style.color = '#e74c3c';
								msgEl.textContent = (r && r.error) || 'Ошибка импорта.';
								return;
							}
							if (r.group) self.state.currentGroup = r.group;
							ui.hideModal();
							ui.addNotification(null, E('p', 'Добавлено: ' + r.added + ' · Уже в списке: ' + r.duplicate + ' · Пропущено: ' + r.skipped), 'info');
							return self.reloadData();
						});
					})
				}, 'Добавить')
			])
		]);
	},

	openRenameGroupModal: function(group) {
		var self = this;
		var nameEl = E('input', { type: 'text', value: group.name, style: 'width:100%' });
		var isSub = group.kind === 'subscription';
		var urlEl = isSub ? E('input', { type: 'url', placeholder: t('Новый HTTPS-URL подписки (необязательно)', 'New HTTPS subscription URL (optional)'), style: 'width:100%;margin-top:8px' }) : null;
		var msgEl = E('div', { style: 'margin-top:6px;color:#e74c3c;font-size:13px' });
		ui.showModal(t('Изменить профиль', 'Edit profile'), [
			nameEl, urlEl || '', msgEl,
			E('div', { 'class': 'right', style: 'margin-top:12px' }, [
				E('button', { 'class': 'cbi-button', click: ui.hideModal }, t('Отмена', 'Cancel')),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-positive',
					click: ui.createHandlerFn(self, function() {
						var nextUrl = urlEl ? urlEl.value.trim() : '';
						return callManage('rename_group', group.id, nameEl.value, '', nextUrl).then(function(r) {
							if (!r || !r.ok) { msgEl.textContent = (r && r.error) || t('Ошибка.', 'Error.'); return; }
							ui.hideModal();
							if (r.url_changed) return callRefresh(group.id).then(function() { return self.reloadData(); });
							return self.reloadData();
						});
					})
				}, t('Сохранить', 'Save'))
			])
		]);
	},

	openMoveModal: function(prof) {
		var self = this;
		var targets = this.state.groups.filter(function(g) { return g.id !== prof.group; });
		if (!targets.length) return;
		var sel = E('select', { style: 'width:100%' }, targets.map(function(g) {
			return E('option', { value: g.id }, g.name);
		}));
		ui.showModal('Переместить конфиг', [
			E('p', {}, 'Куда переместить «' + prof.name + '»?'),
			sel,
			E('div', { 'class': 'right', style: 'margin-top:12px' }, [
				E('button', { 'class': 'cbi-button', click: ui.hideModal }, 'Отмена'),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-positive',
					click: ui.createHandlerFn(self, function() {
						return callManage('move_profile', prof.group, '', prof.id, sel.value).then(function() {
							ui.hideModal();
							return self.reloadData();
						});
					})
				}, 'Переместить')
			])
		]);
	},

	openQrModal: function(prof) {
		callExport(prof.id).then(function(r) {
			if (!r || !r.ok) {
				ui.addNotification(null, E('p', (r && r.error) || 'Не удалось получить ссылку.'), 'warning');
				return;
			}
			var svg = qr.renderSvg(r.source);
			var note = E('div', { style: 'margin-top:8px;text-align:center;font-size:12px;opacity:.8' },
				svg ? 'Отсканируй в V2Crack Android / v2rayNG / Happ' : 'Конфиг слишком большой для QR-кода — используй «Копировать».');
			ui.showModal(r.name || 'QR-код', [
				E('div', { style: 'padding:8px 0;text-align:center' }, svg ? [ svg ] : []),
				note,
				E('div', { 'class': 'right', style: 'margin-top:12px' }, [
					E('button', {
						'class': 'cbi-button cbi-button-positive',
						click: function() {
							copyText(r.source).then(function(ok) {
								note.textContent = ok ? 'Ссылка скопирована в буфер обмена.' : 'Не удалось скопировать (нужен HTTPS или ручное копирование).';
							});
						}
					}, 'Скопировать ссылку'),
					' ',
					E('button', { 'class': 'cbi-button', click: ui.hideModal }, 'Закрыть')
				])
			]);
		});
	},

	redraw: function() {
		var self = this;
		var isAll = this.state.currentGroup === 'all';
		var curGroupObj = isAll ? null : this.state.groups.find(function(g) { return g.id === self.state.currentGroup; });
		var visible = this.visibleProfiles();
		var groupNameById = {};
		this.state.groups.forEach(function(g) { groupNameById[g.id] = g.name; });

		var orderedGroups = this.state.groups.slice().sort(function(a, b) {
			var pa = a.locked ? (a.kind === 'subscription' ? 3 : 2) : (a.pinned ? 1 : 0);
			var pb = b.locked ? (b.kind === 'subscription' ? 3 : 2) : (b.pinned ? 1 : 0);
			return pb - pa;
		});

		var tabs = E('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;align-items:center' }, [
			E('button', {
				'class': 'cbi-button cbi-button-positive',
				click: function() { self.openAddModal(); }
			}, t('+ Добавить', '+ Add')),
			E('button', {
				'class': 'cbi-button ' + (isAll ? 'cbi-button-action' : 'cbi-button-neutral'),
				click: function() {
					self.state.currentGroup = 'all';
					self.redraw();
				}
			}, t('Все серверы', 'All Servers') + ' (' + this.state.profiles.length + ')')
		].concat(orderedGroups.map(function(g) {
			var activeTab = g.id === self.state.currentGroup;
			return E('button', {
				'class': 'cbi-button ' + (activeTab ? 'cbi-button-action' : 'cbi-button-neutral'),
				click: function() {
					self.state.currentGroup = g.id;
					self.redraw();
				}
			}, (g.pinned ? '📌 ' : '') + g.name);
		})));

		var subMetaText = isAll
			? (t('Всего серверов во всех подписках и конфигах: ', 'Total servers across all subscriptions & configs: ') + this.state.profiles.length)
			: fmtSubInfo(curGroupObj);

		var groupBar = E('div', {
			style: 'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding:10px 14px;margin-bottom:10px;border-radius:8px;border:1px solid rgba(128,128,128,.24);background:rgba(128,128,128,.06)'
		}, [
			E('div', {}, [
				E('strong', {}, isAll ? t('Все серверы', 'All Servers') : (curGroupObj ? curGroupObj.name : '')),
				subMetaText ? E('div', { style: 'font-size:12px;opacity:.75;margin-top:2px' }, subMetaText) : ''
			]),
			E('div', { style: 'display:flex;gap:6px;flex-wrap:wrap' }, [
				isAll ? E('button', {
					'class': 'cbi-button cbi-button-action',
					click: ui.createHandlerFn(this, function() {
						var subs = self.state.groups.filter(function(g) { return g.kind === 'subscription'; });
						var totalAdded = 0, totalDup = 0;
						var chain = Promise.resolve();
						subs.forEach(function(g) {
							chain = chain.then(function() {
								return callRefresh(g.id).then(function(r) {
									if (r && r.ok) { totalAdded += (r.added || 0); totalDup += (r.duplicate || 0); }
								});
							});
						});
						return chain.then(function() {
							ui.addNotification(null, E('p', t('Обновлены все подписки (' + subs.length + '): +' + totalAdded + ', без изменений: ' + totalDup,
								'Refreshed all subscriptions (' + subs.length + '): +' + totalAdded + ', unchanged: ' + totalDup)), 'info');
							return self.reloadData();
						});
					})
				}, t('Обновить все подписки', 'Refresh All')) : '',
				curGroupObj && curGroupObj.kind === 'subscription' ? E('button', {
					'class': 'cbi-button cbi-button-action',
					click: ui.createHandlerFn(this, function() {
						return callRefresh(curGroupObj.id).then(function(r) {
							if (r && r.ok) ui.addNotification(null, E('p', t('Обновлено: +' + r.added + ' · Уже в списке: ' + r.duplicate + ' · Пропущено: ' + r.skipped,
								'Updated: +' + r.added + ' · Existing: ' + r.duplicate + ' · Skipped: ' + r.skipped)), 'info');
							else ui.addNotification(null, E('p', (r && r.error) || t('Ошибка обновления подписки.', 'Subscription refresh failed.')), 'warning');
							return self.reloadData();
						});
					})
				}, t('Обновить подписку', 'Refresh Subscription')) : '',
				curGroupObj && !curGroupObj.locked && curGroupObj.id !== 'local' ? E('button', {
					'class': 'cbi-button cbi-button-neutral',
					click: ui.createHandlerFn(this, function() {
						return callManage('pin_group', curGroupObj.id, '', '', '').then(function() { return self.reloadData(); });
					})
				}, curGroupObj.pinned ? t('Открепить', 'Unpin') : t('Закрепить', 'Pin')) : '',
				curGroupObj && !curGroupObj.locked && curGroupObj.id !== 'local' ? E('button', {
					'class': 'cbi-button cbi-button-neutral',
					click: function() { self.openRenameGroupModal(curGroupObj); }
				}, t('Переименовать', 'Rename')) : '',
				curGroupObj && !curGroupObj.locked && curGroupObj.id !== 'local' ? E('button', {
					'class': 'cbi-button cbi-button-negative',
					click: ui.createHandlerFn(this, function() {
						return callManage('delete_group', curGroupObj.id, '', '', '').then(function() { return self.reloadData(); });
					})
				}, t('Удалить группу', 'Delete Group')) : ''
			])
		]);

		var searchInput = E('input', {
			type: 'search',
			'data-v2c-search': '1',
			value: this.state.search,
			placeholder: t('Поиск серверов…', 'Search servers…'),
			style: 'min-width:170px;flex:1',
			input: function(ev) {
				var el = ev.target;
				self.state.search = el.value;
				var pos = el.selectionStart;
				clearTimeout(self._searchTimer);
				self._searchTimer = setTimeout(function() {
					self.redraw();
					var next = self.container && self.container.querySelector('[data-v2c-search]');
					if (next) {
						next.focus();
						try { next.setSelectionRange(pos, pos); } catch (e) {}
					}
				}, 120);
			}
		});

		var pingSel = E('select', {
			title: t('Единый тип пинга для всех подписок и конфигов', 'Ping method for all subscriptions & configs'),
			change: function(ev) {
				self.state.pingMethod = ev.target.value;
				callSetOption('ping_method', self.state.pingMethod);
				self.redraw();
			}
		}, [
			E('option', { value: 'icmp', selected: self.state.pingMethod === 'icmp' ? 'selected' : null }, t('Пинг: ICMP', 'Ping: ICMP')),
			E('option', { value: 'tcp', selected: self.state.pingMethod === 'tcp' ? 'selected' : null }, t('Пинг: TCP', 'Ping: TCP')),
			E('option', { value: 'proxy-get', selected: self.state.pingMethod === 'proxy-get' ? 'selected' : null }, t('Пинг: Прокси GET', 'Ping: Proxy GET')),
			E('option', { value: 'proxy-head', selected: self.state.pingMethod === 'proxy-head' ? 'selected' : null }, t('Пинг: Прокси HEAD', 'Ping: Proxy HEAD'))
		]);

		var toolbar = E('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px' }, [
			searchInput,
			pingSel,
			E('button', {
				'class': 'cbi-button ' + (this.state.sortByPing ? 'cbi-button-action' : 'cbi-button-neutral'),
				click: function() {
					self.state.sortByPing = !self.state.sortByPing;
					self.redraw();
				}
			}, t('По пингу', 'Sort by Ping')),
			E('button', {
				'class': 'cbi-button cbi-button-action',
				'data-ping-all-btn': '1',
				disabled: (this.state.profiles.length === 0 || self.state.pinging) ? true : null,
				title: t('Пропинговать серверы в текущей вкладке', 'Ping all servers in current tab'),
				click: function() { self.runUnifiedPingAll(); }
			}, self.state.pinging ? (t('Проверяем ', 'Testing ') + self.state.pingDone + ' / ' + self.state.pingTotal + '…') : t('Пинг всех', 'Ping All')),
			self.state.pinging ? E('button', {
				'class': 'cbi-button cbi-button-negative',
				click: function() { self.stopUnifiedPing(); }
			}, t('Стоп', 'Stop')) : '',
			E('button', {
				'class': 'cbi-button cbi-button-neutral',
				click: ui.createHandlerFn(this, function() {
					var pool = isAll ? visible : visible;
					var best = null;
					pool.forEach(function(p) {
						var pr = self.getPing(p.id);
						if (pr && pr.status === 'ok' && pr.ms > 0) {
							if (!best || pr.ms < best.ms) best = { id: p.id, ms: pr.ms, name: p.name };
						}
					});
					if (!best) {
						self.state.profiles.forEach(function(p) {
							var pr = self.getPing(p.id);
							if (pr && pr.status === 'ok' && pr.ms > 0) {
								if (!best || pr.ms < best.ms) best = { id: p.id, ms: pr.ms, name: p.name, group: p.group };
							}
						});
					}
					if (!best) {
						ui.addNotification(null, E('p', t('Нет результатов пинга. Нажми «Пинг всех».', 'No ping results yet. Click "Ping All".')), 'info');
						return;
					}
					if (best.group && !isAll) self.state.currentGroup = best.group;
					return callSelect(best.id).then(function() {
						ui.addNotification(null, E('p', t('Выбран самый быстрый: ', 'Selected fastest: ') + best.name + ' (' + best.ms + ' ms)'), 'info');
						return self.reloadData();
					});
				})
			}, t('Самый быстрый', 'Fastest'))
		]);

		var rows = visible.map(function(p) {
			var isSelected = p.id === self.state.active;
			var grpTag = isAll ? E('span', { style: 'opacity:.7;margin-right:6px' }, groupNameById[p.group] || p.group) : '';
			var protoBadge = String(p.protocol || '').toUpperCase() + ' · ' +
				String(p.security || 'none').toUpperCase() + ' · ' +
				String(p.transport || 'tcp').toUpperCase();
			return E('tr', {
				'class': 'tr',
				style: isSelected ? 'background:rgba(46,157,91,0.16);font-weight:600' : ''
			}, [
				E('td', { 'class': 'td' }, [
					E('div', { 'class': 'v2c-srv-name' }, flags.renderLabel(p.name, (p.pinned ? '📌 ' : '') + (isSelected ? '✓ ' : ''))),
					E('div', { 'class': 'v2c-meta-chips' }, [ grpTag, protoBadge ])
				]),
				E('td', { 'class': 'td', 'data-ping-cell': p.id, style: 'white-space:nowrap' }, self.formatPingCell(p.id)),
				E('td', { 'class': 'td right' }, E('div', { 'class': 'v2c-row-actions' }, [
					E('button', {
						'class': 'cbi-button ' + (isSelected ? 'cbi-button-positive' : 'cbi-button-action'),
						click: ui.createHandlerFn(self, function() {
							return callSelect(p.id).then(function() { return self.reloadData(); });
						})
					}, isSelected ? t('Выбран', 'Selected') : t('Выбрать', 'Select')),
					E('button', {
						'class': 'cbi-button cbi-button-neutral',
						click: ui.createHandlerFn(self, function() {
							self.state.pings[self.pingKey(p.id)] = { status: 'waiting', ms: 0 };
							self.updatePingCellInPlace(p.id);
							return callPing(p.id, self.state.pingMethod).then(function(r) {
								if (r) self.state.pings[self.pingKey(p.id)] = r;
								savePings(self.state.pings);
								if (self.state.sortByPing) self.redraw();
								else self.updatePingCellInPlace(p.id);
							});
						})
					}, t('Пинг', 'Ping')),
					E('button', {
						'class': 'cbi-button cbi-button-neutral',
						title: 'Переместить в другую группу',
						disabled: self.state.groups.length < 2 ? true : null,
						click: function() { self.openMoveModal(p); }
					}, '⇄'),
					E('button', {
						'class': 'cbi-button cbi-button-neutral',
						title: p.pinned ? 'Открепить' : 'Закрепить',
						click: ui.createHandlerFn(self, function() {
							return callManage('pin_profile', p.group, '', p.id, '').then(function() { return self.reloadData(); });
						})
					}, '📌'),
					p.can_delete ? E('button', {
						'class': 'cbi-button cbi-button-negative',
						title: 'Удалить конфиг',
						click: ui.createHandlerFn(self, function() {
							return callManage('delete_profile', p.group, '', p.id, '').then(function() { return self.reloadData(); });
						})
					}, '✕') : ''
				]))
			]);
		});

		var tableWrap = E('div', { 'class': 'v2c-table-wrap' }, [
			E('table', { 'class': 'table', style: 'width:100%;table-layout:auto' }, [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, t('Сервер', 'Server') + ' (' + visible.length + ')'),
					E('th', { 'class': 'th' }, t('Пинг', 'Ping')),
					E('th', { 'class': 'th right' }, t('Действия', 'Actions'))
				])
			].concat(rows.length ? rows : [
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td', colspan: 3, style: 'text-align:center;opacity:.7;padding:20px' },
						self.state.search.trim() ? t('Ничего не найдено по запросу.', 'No matching servers found.') : t('В этой группе пока нет серверов. Нажми «+ Добавить» или «Обновить подписку».', 'No servers in this group yet. Click "+ Add" or "Refresh Subscription".'))
				])
			]))
		]);

		var profStyle = E('style', {}, [
			'.v2c-table-wrap{overflow-x:auto;width:100%}',
			'.v2c-table-wrap tr.tr:not(.table-titles){content-visibility:auto;contain-intrinsic-size:auto 54px}',
			'.v2c-srv-name{word-break:break-word;display:flex;align-items:center;flex-wrap:wrap;gap:6px}',
			'.v2c-flag{width:18px;height:18px;border-radius:50%;object-fit:cover;flex:0 0 18px;box-shadow:0 0 0 1px rgba(128,128,128,.32);vertical-align:middle}',
			'.v2c-meta-chips{font-size:11px;opacity:.78;margin-top:2px}',
			'.v2c-row-actions{display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;align-items:center}',
			'.v2c-row-actions .cbi-button{padding:2px 8px;font-size:12px;line-height:1.3;min-height:26px}'
		].join(''));

		this.container.innerHTML = '';
		this.container.appendChild(profStyle);
		this.container.appendChild(E('h2', {}, t('Профили и подписки', 'Profiles & Subscriptions')));
		this.container.appendChild(tabs);
		this.container.appendChild(groupBar);
		this.container.appendChild(toolbar);
		this.container.appendChild(tableWrap);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
