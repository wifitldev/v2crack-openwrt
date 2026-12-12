'use strict';
'require baseclass';

// Compact ISO/IEC 18004 Byte-mode QR encoder (Versions 1-20, ECC Level L, up to 858 bytes).
var TOTAL_CW = [0,26,44,70,100,134,172,196,242,292,346,404,466,532,581,655,733,815,901,991,1085];
var EC_PER_BLK = [0,7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28];
var NUM_BLKS = [0,1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8];
var ALIGN = [
	[],[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46],[6,28,50],
	[6,30,54],[6,32,58],[6,34,62],[6,26,46,66],[6,26,48,70],[6,26,50,74],[6,30,54,78],
	[6,30,56,82],[6,30,58,86],[6,34,62,90]
];

var GF_EXP = new Uint8Array(512);
var GF_LOG = new Uint8Array(256);
for (var gi = 0, gx = 1; gi < 255; gi++) {
	GF_EXP[gi] = gx;
	GF_LOG[gx] = gi;
	gx <<= 1;
	if (gx & 0x100) gx ^= 0x11D;
}
for (var gj = 255; gj < 512; gj++) GF_EXP[gj] = GF_EXP[gj - 255];

function gfMul(a, b) {
	return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree) {
	var poly = [1];
	for (var i = 0; i < degree; i++) {
		var next = new Array(poly.length + 1).fill(0);
		var factor = GF_EXP[i];
		for (var j = 0; j < poly.length; j++) {
			next[j] ^= poly[j];
			next[j + 1] ^= gfMul(poly[j], factor);
		}
		poly = next;
	}
	return poly;
}

function rsCompute(data, ecLen) {
	var gen = rsGenerator(ecLen);
	var rem = new Uint8Array(ecLen);
	for (var i = 0; i < data.length; i++) {
		var factor = data[i] ^ rem[0];
		for (var j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
		rem[ecLen - 1] = gfMul(gen[ecLen], factor);
	}
	return rem;
}

function encodeData(bytes) {
	var version = 0;
	for (var v = 1; v <= 20; v++) {
		var dataCw = TOTAL_CW[v] - EC_PER_BLK[v] * NUM_BLKS[v];
		var countBits = v <= 9 ? 8 : 16;
		var cap = Math.floor((dataCw * 8 - 4 - countBits) / 8);
		if (bytes.length <= cap) { version = v; break; }
	}
	if (!version) return null;

	var ecPerBlk = EC_PER_BLK[version];
	var numBlks = NUM_BLKS[version];
	var dataCwTotal = TOTAL_CW[version] - ecPerBlk * numBlks;
	var bits = [];
	function pushBits(val, len) { for (var k = len - 1; k >= 0; k--) bits.push((val >> k) & 1); }

	pushBits(4, 4);
	pushBits(bytes.length, version <= 9 ? 8 : 16);
	for (var bi = 0; bi < bytes.length; bi++) pushBits(bytes[bi], 8);
	var maxBits = dataCwTotal * 8;
	pushBits(0, Math.min(4, maxBits - bits.length));
	while (bits.length % 8) bits.push(0);
	var raw = new Uint8Array(dataCwTotal);
	for (var i = 0; i < bits.length; i += 8) {
		var val = 0;
		for (var j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
		raw[i >> 3] = val;
	}
	for (var pi = bits.length >> 3, pad = 0; pi < dataCwTotal; pi++, pad ^= 1) raw[pi] = pad ? 0x11 : 0xEC;

	var shortBlkLen = Math.floor(dataCwTotal / numBlks);
	var numLongBlks = dataCwTotal % numBlks;
	var numShortBlks = numBlks - numLongBlks;
	var blocks = [], ecs = [];
	for (var b = 0, pos = 0; b < numBlks; b++) {
		var len = shortBlkLen + (b >= numShortBlks ? 1 : 0);
		var slice = raw.subarray(pos, pos + len);
		blocks.push(slice);
		ecs.push(rsCompute(slice, ecPerBlk));
		pos += len;
	}

	var codewords = [];
	for (var ci = 0; ci < shortBlkLen + (numLongBlks > 0 ? 1 : 0); ci++)
		for (var cb = 0; cb < numBlks; cb++) if (ci < blocks[cb].length) codewords.push(blocks[cb][ci]);
	for (var ei = 0; ei < ecPerBlk; ei++)
		for (var eb = 0; eb < numBlks; eb++) codewords.push(ecs[eb][ei]);
	return { version: version, codewords: codewords };
}

function makeMatrix(version, codewords) {
	var size = version * 4 + 17;
	var mat = [], isFunc = [];
	for (var r0 = 0; r0 < size; r0++) {
		mat.push(new Uint8Array(size));
		isFunc.push(new Uint8Array(size));
	}
	function setFunc(r, c, dark) {
		if (r >= 0 && r < size && c >= 0 && c < size) {
			mat[r][c] = dark ? 1 : 0;
			isFunc[r][c] = 1;
		}
	}
	function drawFinder(fr, fc) {
		for (var dr = -1; dr <= 7; dr++)
			for (var dc = -1; dc <= 7; dc++) {
				var dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
				setFunc(fr + dr, fc + dc, dist !== 2 && dist !== 4);
			}
	}
	drawFinder(0, 0);
	drawFinder(0, size - 7);
	drawFinder(size - 7, 0);

	for (var ti = 8; ti < size - 8; ti++) {
		setFunc(6, ti, ti % 2 === 0);
		setFunc(ti, 6, ti % 2 === 0);
	}

	var pos = ALIGN[version];
	for (var ai = 0; ai < pos.length; ai++) {
		for (var aj = 0; aj < pos.length; aj++) {
			if ((ai === 0 && aj === 0) || (ai === 0 && aj === pos.length - 1) || (ai === pos.length - 1 && aj === 0)) continue;
			for (var adr = -2; adr <= 2; adr++)
				for (var adc = -2; adc <= 2; adc++)
					setFunc(pos[ai] + adr, pos[aj] + adc, Math.max(Math.abs(adr), Math.abs(adc)) !== 1);
		}
	}

	for (var fi = 0; fi <= 8; fi++) if (fi !== 6) { setFunc(8, fi, false); setFunc(fi, 8, false); }
	for (var fi2 = 0; fi2 < 8; fi2++) setFunc(8, size - 1 - fi2, false);
	for (var fi3 = 0; fi3 < 7; fi3++) setFunc(size - 1 - fi3, 8, false);
	setFunc(size - 8, 8, true);

	if (version >= 7) {
		var vrem = version;
		for (var vi = 0; vi < 12; vi++) vrem = (vrem << 1) ^ ((vrem >> 11) * 0x1F25);
		var vbits = (version << 12) | vrem;
		for (var vi2 = 0; vi2 < 18; vi2++) {
			var vdark = ((vbits >> vi2) & 1) === 1;
			var va = size - 11 + (vi2 % 3);
			var vb = Math.floor(vi2 / 3);
			setFunc(va, vb, vdark);
			setFunc(vb, va, vdark);
		}
	}

	var bitIdx = 0, totalBits = codewords.length * 8;
	for (var right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		for (var vert = 0; vert < size; vert++) {
			for (var j = 0; j < 2; j++) {
				var c = right - j;
				var upward = ((right + 1) & 2) === 0;
				var r = upward ? size - 1 - vert : vert;
				if (!isFunc[r][c] && bitIdx < totalBits) {
					mat[r][c] = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
					bitIdx++;
				}
			}
		}
	}

	var maskFn = [
		function(r, c) { return (r + c) % 2 === 0; },
		function(r, c) { return r % 2 === 0; },
		function(r, c) { return c % 3 === 0; },
		function(r, c) { return (r + c) % 3 === 0; },
		function(r, c) { return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; },
		function(r, c) { return ((r * c) % 2) + ((r * c) % 3) === 0; },
		function(r, c) { return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0; },
		function(r, c) { return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0; }
	];

	function applyFormat(grid, mask) {
		var data = (1 << 3) | mask;
		var rem = data;
		for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
		var bits = ((data << 10) | rem) ^ 0x5412;
		for (var i2 = 0; i2 <= 5; i2++) grid[8][i2] = (bits >> (14 - i2)) & 1;
		grid[8][7] = (bits >> 8) & 1;
		grid[8][8] = (bits >> 7) & 1;
		grid[7][8] = (bits >> 6) & 1;
		for (var i3 = 0; i3 <= 5; i3++) grid[5 - i3][8] = (bits >> (5 - i3)) & 1;
		for (var i4 = 0; i4 < 8; i4++) grid[8][size - 1 - i4] = (bits >> i4) & 1;
		for (var i5 = 0; i5 < 7; i5++) grid[size - 1 - i5][8] = (bits >> (14 - i5)) & 1;
	}

	function score(grid) {
		var pen = 0;
		for (var sr = 0; sr < size; sr++) {
			var runR = 1, runC = 1;
			for (var sc = 1; sc < size; sc++) {
				if (grid[sr][sc] === grid[sr][sc - 1]) { runR++; if (runR === 5) pen += 3; else if (runR > 5) pen++; }
				else runR = 1;
				if (grid[sc][sr] === grid[sc - 1][sr]) { runC++; if (runC === 5) pen += 3; else if (runC > 5) pen++; }
				else runC = 1;
			}
		}
		for (var br = 0; br < size - 1; br++)
			for (var bc = 0; bc < size - 1; bc++) {
				var bv = grid[br][bc];
				if (bv === grid[br][bc + 1] && bv === grid[br + 1][bc] && bv === grid[br + 1][bc + 1]) pen += 3;
			}
		return pen;
	}

	var bestGrid = null, bestScore = Infinity;
	for (var m = 0; m < 8; m++) {
		var cand = mat.map(function(row, mr) {
			var out = new Uint8Array(size);
			for (var mc = 0; mc < size; mc++) out[mc] = isFunc[mr][mc] ? row[mc] : (row[mc] ^ (maskFn[m](mr, mc) ? 1 : 0));
			return out;
		});
		applyFormat(cand, m);
		var s = score(cand);
		if (s < bestScore) { bestScore = s; bestGrid = cand; }
	}
	return bestGrid;
}

return baseclass.extend({
	renderSvg: function(text) {
		var bytes = new TextEncoder().encode(String(text || ''));
		var encoded = encodeData(bytes);
		if (!encoded) return null;
		var grid = makeMatrix(encoded.version, encoded.codewords);
		var size = grid.length;
		var quiet = 4, full = size + quiet * 2;
		var d = '';
		for (var r = 0; r < size; r++)
			for (var c = 0; c < size; c++)
				if (grid[r][c]) d += 'M' + (c + quiet) + ',' + (r + quiet) + 'h1v1h-1z';
		var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
		svg.setAttribute('viewBox', '0 0 ' + full + ' ' + full);
		svg.style.cssText = 'width:100%;max-width:260px;height:auto;display:block;margin:auto;border-radius:10px;background:#fff';
		var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
		path.setAttribute('d', d);
		path.setAttribute('fill', '#000');
		svg.appendChild(path);
		return svg;
	}
});
