'use strict';
'require baseclass';

var STORAGE_KEY = 'v2crack-lang';

function detectRu() {
	try {
		var saved = localStorage.getItem(STORAGE_KEY);
		if (saved === 'ru') return true;
		if (saved === 'en') return false;
	} catch (e) {}
	var envLang = (typeof L !== 'undefined' && L.env && L.env.lang) ? String(L.env.lang).toLowerCase() : '';
	return envLang.indexOf('ru') === 0;
}

return baseclass.extend({
	isRu: function() {
		return detectRu();
	},

	getLang: function() {
		try {
			var saved = localStorage.getItem(STORAGE_KEY);
			if (saved === 'ru' || saved === 'en') return saved;
		} catch (e) {}
		return 'auto';
	},

	setLang: function(val) {
		try {
			if (val === 'ru' || val === 'en') localStorage.setItem(STORAGE_KEY, val);
			else localStorage.removeItem(STORAGE_KEY);
		} catch (e) {}
	},

	t: function(ru, en) {
		return detectRu() ? ru : en;
	}
});
