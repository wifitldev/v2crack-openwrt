'use strict';
'require baseclass';

/*
 * Ultra-lightweight circular SVG flag generator (~3 KB, zero network requests).
 * Caches one data:image/svg+xml URI per ISO-2 code so 250+ rows reuse the same decoded image.
 */
var CACHE = {};

// Compact definitions:
// h:c1,c2[,c3] = horizontal bands
// v:c1,c2,c3   = vertical bands
// n:bg,cross[,inner] = Nordic cross
// p:bg,c       = center circle
// Custom SVG inner fragments for iconic flags (US, GB, CH, CZ, TR, CA, IL, GR, BR, CN, HK, TW, SG, KR, EU, etc.)
var DEFS = {
	DE: 'h:#000,#d00,#fc0',
	NL: 'h:#ae1c28,#fff,#21468b',
	LU: 'h:#ed2939,#fff,#00a1de',
	RU: 'h:#fff,#0039a6,#d52b1e',
	UA: 'h:#0057b7,#ffd700',
	PL: 'h:#fff,#dc143c',
	AT: 'h:#ed2939,#fff,#ed2939',
	LT: 'h:#fdb913,#006a44,#c1272d',
	LV: 'h:#9e3039,#fff,#9e3039',
	EE: 'h:#0072ce,#000,#fff',
	BG: 'h:#fff,#00966e,#d62612',
	HU: 'h:#cd2a3e,#fff,#436f4d',
	HR: 'h:#ff0000,#fff,#171796',
	RS: 'h:#c6363c,#0c4076,#fff',
	SK: 'h:#fff,#0b4ea2,#ee1c25',
	SI: 'h:#fff,#005da4,#ed1c24',
	AM: 'h:#d90012,#0033a0,#f2a800',
	ES: 'h:#aa151b,#f1bf00,#aa151b',
	AR: 'h:#74acdf,#fff,#74acdf',
	IN: 'h:#ff9933,#fff,#138808',
	ID: 'h:#ce1126,#fff',
	TH: 'h:#a51931,#f4f5f8,#2d2a4a,#f4f5f8,#a51931',
	FR: 'v:#002395,#fff,#ed2939',
	IT: 'v:#009246,#fff,#ce2b37',
	IE: 'v:#169b62,#fff,#ff883e',
	BE: 'v:#000,#fae042,#ed2939',
	RO: 'v:#002b7f,#fcd116,#ce1126',
	MD: 'v:#0046ae,#ffd200,#cc092f',
	MX: 'v:#006847,#fff,#ce1126',
	PT: 'v:#006600,#ff0000',
	SE: 'n:#006aa7,#fecc00',
	FI: 'n:#fff,#003580',
	DK: 'n:#c60c30,#fff',
	NO: 'n:#ba0c2f,#fff,#00205b',
	IS: 'n:#02529c,#fff,#dc1e35',
	JP: 'p:#fff,#bc002d',
	BD: 'p:#006a4e,#f42a41',
	CH: 'r:<rect width="24" height="24" fill="#d52b1e"/><rect x="10" y="5" width="4" height="14" fill="#fff"/><rect x="5" y="10" width="14" height="4" fill="#fff"/>',
	US: 'r:<rect width="24" height="24" fill="#b22234"/><path d="M0 3h24M0 7h24M0 11h24M0 15h24M0 19h24M0 23h24" stroke="#fff" stroke-width="2"/><rect width="12" height="12" fill="#3c3b6e"/>',
	GB: 'r:<rect width="24" height="24" fill="#012169"/><path d="M0 0l24 24M24 0L0 24" stroke="#fff" stroke-width="4.5"/><path d="M0 0l24 24M24 0L0 24" stroke="#c8102e" stroke-width="2.2"/><path d="M12 0v24M0 12h24" stroke="#fff" stroke-width="6"/><path d="M12 0v24M0 12h24" stroke="#c8102e" stroke-width="3.6"/>',
	CZ: 'r:<rect width="24" height="12" fill="#fff"/><rect y="12" width="24" height="12" fill="#d7141a"/><polygon points="0,0 13,12 0,24" fill="#11457e"/>',
	TR: 'r:<rect width="24" height="24" fill="#e30a17"/><circle cx="11" cy="12" r="5.5" fill="#fff"/><circle cx="12.6" cy="12" r="4.4" fill="#e30a17"/><circle cx="16.5" cy="12" r="1.5" fill="#fff"/>',
	CA: 'r:<rect width="24" height="24" fill="#fff"/><rect width="6.5" height="24" fill="#d80621"/><rect x="17.5" width="6.5" height="24" fill="#d80621"/><polygon points="12,6 13.4,10.5 16,10 14,13 15.2,15 12.6,14.6 12.6,18 11.4,18 11.4,14.6 8.8,15 10,13 8,10 10.6,10.5" fill="#d80621"/>',
	IL: 'r:<rect width="24" height="24" fill="#fff"/><rect y="3" width="24" height="2.8" fill="#0038b8"/><rect y="18.2" width="24" height="2.8" fill="#0038b8"/><polygon points="12,7.5 15.5,14 8.5,14" fill="none" stroke="#0038b8" stroke-width="1.3"/><polygon points="12,16.5 15.5,10 8.5,10" fill="none" stroke="#0038b8" stroke-width="1.3"/>',
	GR: 'r:<rect width="24" height="24" fill="#0d5eaf"/><path d="M0 4h24M0 9.5h24M0 15h24M0 20.5h24" stroke="#fff" stroke-width="2.6"/><rect width="11" height="11" fill="#0d5eaf"/><path d="M5.5 0v11M0 5.5h11" stroke="#fff" stroke-width="2.4"/>',
	BR: 'r:<rect width="24" height="24" fill="#009c3b"/><polygon points="12,3 21,12 12,21 3,12" fill="#ffdf00"/><circle cx="12" cy="12" r="4" fill="#002776"/>',
	CN: 'r:<rect width="24" height="24" fill="#de2910"/><circle cx="7.5" cy="8.5" r="2.6" fill="#ffde00"/><circle cx="12" cy="5.5" r=".9" fill="#ffde00"/><circle cx="13.5" cy="8" r=".9" fill="#ffde00"/><circle cx="12.8" cy="10.8" r=".9" fill="#ffde00"/><circle cx="10.8" cy="12.5" r=".9" fill="#ffde00"/>',
	VN: 'r:<rect width="24" height="24" fill="#da251d"/><polygon points="12,5.5 13.7,10.5 19,10.5 14.7,13.6 16.3,18.5 12,15.5 7.7,18.5 9.3,13.6 5,10.5 10.3,10.5" fill="#ff0"/>',
	HK: 'r:<rect width="24" height="24" fill="#de2910"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="#fff" stroke-width="2.2" stroke-dasharray="2.8 2.8"/>',
	TW: 'r:<rect width="24" height="24" fill="#fe0000"/><rect width="12" height="12" fill="#000095"/><circle cx="6.5" cy="6.5" r="3" fill="#fff"/>',
	SG: 'r:<rect width="24" height="12" fill="#ef3340"/><rect y="12" width="24" height="12" fill="#fff"/><circle cx="8" cy="6.5" r="3.4" fill="#fff"/><circle cx="9.2" cy="6.5" r="2.9" fill="#ef3340"/>',
	KR: 'r:<rect width="24" height="24" fill="#fff"/><path d="M12 6a6 6 0 0 1 0 12a3 3 0 0 1 0-6a3 3 0 0 0 0-6z" fill="#cd2e3a"/><path d="M12 18a6 6 0 0 1 0-12a3 3 0 0 1 0 6a3 3 0 0 0 0 6z" fill="#0047a0"/>',
	KZ: 'r:<rect width="24" height="24" fill="#00afca"/><circle cx="12" cy="12" r="4.2" fill="#fec50c"/>',
	BY: 'r:<rect width="24" height="16" fill="#c8313e"/><rect y="16" width="24" height="8" fill="#4aa657"/><rect width="4" height="24" fill="#fff"/>',
	AE: 'r:<rect width="24" height="8" fill="#00732f"/><rect y="8" width="24" height="8" fill="#fff"/><rect y="16" width="24" height="8" fill="#000"/><rect width="6.5" height="24" fill="#ff0000"/>',
	GE: 'r:<rect width="24" height="24" fill="#fff"/><path d="M12 0v24M0 12h24" stroke="#ff0000" stroke-width="4.2"/>',
	CY: 'r:<rect width="24" height="24" fill="#fff"/><ellipse cx="12" cy="11.5" rx="6" ry="3.4" fill="#d57800"/>',
	AU: 'r:<rect width="24" height="24" fill="#00008b"/><rect width="12" height="11" fill="#012169"/><path d="M6 0v11M0 5.5h12" stroke="#fff" stroke-width="2.6"/><path d="M6 0v11M0 5.5h12" stroke="#c8102e" stroke-width="1.4"/><circle cx="17.5" cy="16.5" r="1.4" fill="#fff"/><circle cx="19" cy="9" r="1.1" fill="#fff"/>',
	MY: 'r:<rect width="24" height="24" fill="#cc0001"/><path d="M0 4h24M0 8h24M0 12h24M0 16h24M0 20h24" stroke="#fff" stroke-width="2"/><rect width="12" height="12" fill="#010066"/><circle cx="6.5" cy="6" r="3" fill="#ffcc00"/>',
	ZA: 'r:<rect width="24" height="12" fill="#e03c31"/><rect y="12" width="24" height="12" fill="#001489"/><polygon points="0,0 11,12 0,24" fill="#000"/><path d="M0 2l10 10L0 22M10 12h14" fill="none" stroke="#007749" stroke-width="4"/>',
	EU: 'r:<rect width="24" height="24" fill="#003399"/><circle cx="12" cy="12" r="6" fill="none" stroke="#ffcc00" stroke-width="2" stroke-dasharray="1.4 1.74"/>'
};

function buildSvgDataUri(cc) {
	if (cc === 'UK') cc = 'GB';
	if (CACHE[cc]) return CACHE[cc];
	var def = DEFS[cc];
	var body = '';
	if (!def) {
		body = '<rect width="24" height="24" fill="#475569"/>' +
			'<text x="12" y="15.5" text-anchor="middle" fill="#fff" font-family="sans-serif" font-size="10" font-weight="700">' + cc + '</text>';
	} else if (def.indexOf('r:') === 0) {
		body = def.slice(2);
	} else if (def.indexOf('h:') === 0) {
		var hc = def.slice(2).split(',');
		var hh = 24 / hc.length;
		for (var i = 0; i < hc.length; i++) {
			body += '<rect y="' + (i * hh).toFixed(2) + '" width="24" height="' + (hh + 0.3).toFixed(2) + '" fill="' + hc[i] + '"/>';
		}
	} else if (def.indexOf('v:') === 0) {
		var vc = def.slice(2).split(',');
		var vw = 24 / vc.length;
		for (var j = 0; j < vc.length; j++) {
			body += '<rect x="' + (j * vw).toFixed(2) + '" width="' + (vw + 0.3).toFixed(2) + '" height="24" fill="' + vc[j] + '"/>';
		}
	} else if (def.indexOf('n:') === 0) {
		var nc = def.slice(2).split(',');
		body = '<rect width="24" height="24" fill="' + nc[0] + '"/>' +
			'<rect x="7" width="4.4" height="24" fill="' + nc[1] + '"/>' +
			'<rect y="9.8" width="24" height="4.4" fill="' + nc[1] + '"/>';
		if (nc[2]) {
			body += '<rect x="8.1" width="2.2" height="24" fill="' + nc[2] + '"/>' +
				'<rect y="10.9" width="24" height="2.2" fill="' + nc[2] + '"/>';
		}
	} else if (def.indexOf('p:') === 0) {
		var pc = def.slice(2).split(',');
		body = '<rect width="24" height="24" fill="' + pc[0] + '"/><circle cx="12" cy="12" r="5.5" fill="' + pc[1] + '"/>';
	}
	var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">' + body + '</svg>';
	CACHE[cc] = 'data:image/svg+xml,' + encodeURIComponent(svg);
	return CACHE[cc];
}

function emojiToIso(pair) {
	var a = pair.charCodeAt(1) - 0xDDE6;
	var b = pair.charCodeAt(3) - 0xDDE6;
	if (a < 0 || a > 25 || b < 0 || b > 25) return '';
	return String.fromCharCode(65 + a, 65 + b);
}

var FLAG_RE = /\uD83C[\uDDE6-\uDDFF]\uD83C[\uDDE6-\uDDFF]/;
var CODE_PREFIX_RE = /^\s*(?:\[([A-Z]{2})\]|\(([A-Z]{2})\)|([A-Z]{2})(?=[\s\-_|:·]|$))/;

return baseclass.extend({
	// Extracts { code, label } from a profile name:
	// replaces Regional Indicator emoji flags (which render as "DE"/"LT" on Windows) with a circular SVG flag.
	parseName: function(rawName) {
		var text = String(rawName || '');
		var m = text.match(FLAG_RE);
		if (m) {
			var iso = emojiToIso(m[0]);
			var cleaned = text.replace(FLAG_RE, '').replace(/^\s+/, '').replace(/\s{2,}/g, ' ');
			return { code: iso, label: cleaned || iso };
		}
		var cm = text.match(CODE_PREFIX_RE);
		if (cm) {
			var code = cm[1] || cm[2] || cm[3];
			if (code === 'UK') code = 'GB';
			if (code && DEFS[code]) {
				return { code: code, label: text.trim() };
			}
		}
		return { code: '', label: text };
	},

	flagImg: function(code) {
		if (!code) return null;
		return E('img', {
			'class': 'v2c-flag',
			src: buildSvgDataUri(code),
			width: 18,
			height: 18,
			alt: code,
			title: code,
			decoding: 'async'
		});
	},

	renderLabel: function(rawName, prefixText) {
		var parsed = this.parseName(rawName);
		var nodes = [];
		if (prefixText) nodes.push(prefixText);
		if (parsed.code) nodes.push(this.flagImg(parsed.code));
		nodes.push(parsed.label);
		return nodes;
	}
});
