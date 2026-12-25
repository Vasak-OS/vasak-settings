import { describe, expect, test } from 'bun:test';
import {
	DEFAULT_LAUNCHER_SEARCHERS,
	DEFAULT_LAUNCHER_WEB,
	encodeSearchQuery,
	type LauncherWeb,
	launcherSearchersHaveErrors,
	launcherWebEquals,
	readLauncherDefault,
	readLauncherSearchers,
	readLauncherWeb,
	resolveSearchTemplate,
	SEARCH_MARKER,
	validateLauncherSearchers,
	writeLauncherWeb,
} from '@/utils/config-values';

const web = (searchers: unknown, extra: Record<string, unknown> = {}) => ({
	launcher: { web: { searchers, ...extra } },
});

describe('los buscadores de fábrica', () => {
	test('son doce, con ddg por defecto, ordenados por bang y con http(s) y %s', () => {
		expect(SEARCH_MARKER).toBe('%s');
		expect(DEFAULT_LAUNCHER_WEB.default).toBe('ddg');
		expect(DEFAULT_LAUNCHER_SEARCHERS).toHaveLength(12);
		const bangs = DEFAULT_LAUNCHER_SEARCHERS.map((s) => s.bang);
		expect(bangs).toEqual([...bangs].sort());
		expect(bangs).toContain('ddg');
		for (const s of DEFAULT_LAUNCHER_SEARCHERS) {
			expect(/^https?:\/\//.test(s.url)).toBe(true);
			expect(s.url).toContain('%s');
			expect(s.name.trim()).not.toBe('');
		}
		expect(DEFAULT_LAUNCHER_WEB.searchers).toBe(DEFAULT_LAUNCHER_SEARCHERS);
	});
});

describe('readLauncherSearchers', () => {
	test('cae a los de fábrica (copias nuevas) si la sección falta o no sirve', () => {
		const cases: unknown[] = [
			{},
			null,
			{ launcher: {} },
			{ launcher: 'roto' },
			{ launcher: { web: 'x' } },
			{ launcher: { web: {} } },
			web('texto'),
			web(['a', 'b']),
			web(null),
			web({}),
		];
		for (const config of cases) {
			const got = readLauncherWeb(config).searchers;
			expect(got).toEqual(DEFAULT_LAUNCHER_SEARCHERS);
			expect(got).not.toBe(DEFAULT_LAUNCHER_SEARCHERS);
			expect(got[0]).not.toBe(DEFAULT_LAUNCHER_SEARCHERS[0]);
		}
		expect(readLauncherSearchers(undefined)).toEqual(DEFAULT_LAUNCHER_SEARCHERS);
	});

	test('una lista de objetos en lugar de un objeto no da bangs «0», «1»', () => {
		const got = readLauncherWeb(web([{ url: 'https://a.test/%s' }, { url: 'https://b.test/%s' }]));
		expect(got.searchers).toEqual(DEFAULT_LAUNCHER_SEARCHERS);
	});

	test('mutar la copia no toca los de fábrica', () => {
		const got = readLauncherSearchers(undefined);
		got[0].name = 'otro';
		got.pop();
		expect(DEFAULT_LAUNCHER_SEARCHERS).toHaveLength(12);
		expect(DEFAULT_LAUNCHER_SEARCHERS[0].name).toBe('Arch Wiki');
	});

	test('saltea bang vacío, con espacio, valor roto y url inválida', () => {
		const got = readLauncherWeb(
			web({
				'  ': { url: 'https://a.test/?q=%s' },
				'dos palabras': { url: 'https://a.test/?q=%s' },
				num: 3,
				lista: ['x'],
				nulo: null,
				sinurl: { name: 'x' },
				urlnum: { url: 5 },
				urlvacia: { url: '   ' },
				ftp: { url: 'ftp://a.test/%s' },
				js: { url: 'javascript:alert(1)' },
				bueno: { name: 'Bueno', url: ' https://ok.test/?q=%s ' },
			})
		).searchers;
		expect(got).toEqual([{ bang: 'bueno', name: 'Bueno', url: 'https://ok.test/?q=%s' }]);
	});

	test('el esquema se compara sin distinguir mayúsculas', () => {
		const got = readLauncherSearchers({ searchers: { a: { url: 'HTTPS://a.test/%s' } } });
		expect(got).toHaveLength(1);
	});

	test('un bang que repite otro sin distinguir mayúsculas pierde: gana el primero', () => {
		const got = readLauncherSearchers({
			searchers: {
				G: { name: 'Primero', url: 'https://uno.test/%s' },
				g: { name: 'Segundo', url: 'https://dos.test/%s' },
			},
		});
		expect(got).toEqual([{ bang: 'G', name: 'Primero', url: 'https://uno.test/%s' }]);
	});

	test('sin nombre toma el bang; recorta el bang y el nombre', () => {
		const got = readLauncherSearchers({
			searchers: {
				' a ': { url: 'https://a.test/%s' },
				b: { name: '   ', url: 'https://b.test/%s' },
				c: { name: ' Cé ', url: 'https://c.test/%s' },
				d: { name: 7, url: 'https://d.test/%s' },
			},
		});
		expect(got.map((s) => [s.bang, s.name])).toEqual([
			['a', 'a'],
			['b', 'b'],
			['c', 'Cé'],
			['d', 'd'],
		]);
	});

	test('la lista válida reemplaza la de fábrica y no la completa', () => {
		const got = readLauncherSearchers({ searchers: { solo: { url: 'https://s.test/%s' } } });
		expect(got.map((s) => s.bang)).toEqual(['solo']);
	});

	test('ordena por código y no por locale: mayúsculas antes que minúsculas', () => {
		const got = readLauncherSearchers({
			searchers: {
				b: { url: 'https://b.test/%s' },
				Z: { url: 'https://z.test/%s' },
				a: { url: 'https://a.test/%s' },
				_: { url: 'https://u.test/%s' },
			},
		});
		expect(got.map((s) => s.bang)).toEqual(['Z', '_', 'a', 'b']);
	});
});

describe('readLauncherDefault', () => {
	const list = [
		{ bang: 'Ddg', name: 'D', url: 'https://d.test/%s' },
		{ bang: 'g', name: 'G', url: 'https://g.test/%s' },
	];
	const only = [
		{ bang: 'x', name: 'X', url: 'https://x.test/%s' },
		{ bang: 'y', name: 'Y', url: 'https://y.test/%s' },
	];

	test('un default que existe gana, sin distinguir mayúsculas, con el bang de la lista', () => {
		expect(readLauncherDefault({ default: 'G' }, list)).toBe('g');
		expect(readLauncherDefault({ default: ' ddg ' }, list)).toBe('Ddg');
	});

	test('si falta, no es texto o no existe, cae a ddg y si no está al primero', () => {
		expect(readLauncherDefault(undefined, list)).toBe('Ddg');
		expect(readLauncherDefault({ default: 5 }, list)).toBe('Ddg');
		expect(readLauncherDefault({ default: 'nada' }, list)).toBe('Ddg');
		expect(readLauncherDefault({ default: 'nada' }, only)).toBe('x');
		expect(readLauncherDefault({}, only)).toBe('x');
	});

	test('con la lista vacía devuelve ddg', () => {
		expect(readLauncherDefault({}, [])).toBe('ddg');
	});

	test('un default solo, sin searchers, cambia el default sobre la lista de fábrica', () => {
		const got = readLauncherWeb({ launcher: { web: { default: 'gh' } } });
		expect(got.default).toBe('gh');
		expect(got.searchers).toEqual(DEFAULT_LAUNCHER_SEARCHERS);
	});

	test('readLauncherWeb sin nada da la fábrica', () => {
		expect(readLauncherWeb({})).toEqual({
			default: 'ddg',
			searchers: DEFAULT_LAUNCHER_SEARCHERS,
		});
	});
});

describe('writeLauncherWeb', () => {
	const model: LauncherWeb = {
		default: ' g ',
		searchers: [
			{ bang: ' g ', name: ' Google ', url: ' https://g.test/?q=%s ' },
			{ bang: '', name: 'vacío', url: 'https://v.test/%s' },
			{ bang: '   ', name: 'blancos', url: 'https://v.test/%s' },
			{ bang: 'w', name: 'Wiki', url: 'https://w.test/%s' },
		],
	};

	test('arma el objeto bang → {name,url} recortado, saltea bangs vacíos y recorta el default', () => {
		const config: Record<string, unknown> = {};
		writeLauncherWeb(config, model);
		const launcher = config.launcher as { web: { default: string; searchers: object } };
		expect(launcher.web.default).toBe('g');
		expect(JSON.parse(JSON.stringify(launcher.web.searchers))).toEqual({
			g: { name: 'Google', url: 'https://g.test/?q=%s' },
			w: { name: 'Wiki', url: 'https://w.test/%s' },
		});
	});

	test('ante dos con el mismo bang gana el último', () => {
		const config: Record<string, unknown> = {};
		writeLauncherWeb(config, {
			default: 'a',
			searchers: [
				{ bang: 'a', name: 'Uno', url: 'https://1.test/%s' },
				{ bang: 'a', name: 'Dos', url: 'https://2.test/%s' },
			],
		});
		const s = (config.launcher as { web: { searchers: Record<string, unknown> } }).web.searchers;
		expect(Object.keys(s)).toEqual(['a']);
		expect(s.a).toEqual({ name: 'Dos', url: 'https://2.test/%s' });
	});

	test('conserva prefixes, snippets y cualquier otra clave de launcher', () => {
		const config: Record<string, unknown> = {
			otra: 1,
			launcher: { prefixes: { shell: '$' }, snippets: { a: 'b' }, rara: true, web: { viejo: 1 } },
		};
		writeLauncherWeb(config, model);
		const launcher = config.launcher as Record<string, unknown>;
		expect(launcher.prefixes).toEqual({ shell: '$' });
		expect(launcher.snippets).toEqual({ a: 'b' });
		expect(launcher.rara).toBe(true);
		expect(config.otra).toBe(1);
		expect((launcher.web as Record<string, unknown>).viejo).toBeUndefined();
	});

	test('un bang __proto__ se guarda como propiedad propia y no pisa el prototipo', () => {
		const config: Record<string, unknown> = {};
		writeLauncherWeb(config, {
			default: 'g',
			searchers: [
				{ bang: '__proto__', name: 'P', url: 'https://p.test/%s' },
				{ bang: 'g', name: 'G', url: 'https://g.test/%s' },
			],
		});
		const s = (config.launcher as { web: { searchers: object } }).web.searchers;
		expect(Object.hasOwn(s, '__proto__')).toBe(true);
		expect(Object.keys(s).sort()).toEqual(['__proto__', 'g']);
		expect(Object.getPrototypeOf({})).toBe(Object.prototype);
	});

	test('ida y vuelta read → write → read es estable, también con la fábrica', () => {
		for (const start of [
			readLauncherWeb({}),
			readLauncherWeb(
				web(
					{ b: { name: 'B', url: 'https://b.test/%s' }, a: { url: 'http://a.test/%s' } },
					{ default: 'b' }
				)
			),
		]) {
			const config: Record<string, unknown> = {};
			writeLauncherWeb(config, start);
			const reread = readLauncherWeb(JSON.parse(JSON.stringify(config)));
			expect(reread).toEqual(start);
		}
	});
});

describe('validateLauncherSearchers', () => {
	const ok = (bang: string, url = 'https://a.test/?q=%s') => ({ bang, name: bang, url });

	test('una lista sana no tiene problemas', () => {
		const issues = validateLauncherSearchers([ok('a'), ok('b')]);
		expect(issues).toEqual([{}, {}]);
		expect(launcherSearchersHaveErrors(issues)).toBe(false);
		expect(launcherSearchersHaveErrors([])).toBe(false);
	});

	test('bang: vacío, con espacio y repetido sin distinguir mayúsculas', () => {
		const issues = validateLauncherSearchers([ok('a'), ok('  '), ok('b c'), ok('A'), ok(' a ')]);
		expect(issues.map((i) => i.bang)).toEqual([
			undefined,
			'empty',
			'whitespace',
			'duplicate',
			'duplicate',
		]);
	});

	test('dos bangs vacíos no son duplicados entre sí', () => {
		const issues = validateLauncherSearchers([ok(''), ok('')]);
		expect(issues.map((i) => i.bang)).toEqual(['empty', 'empty']);
	});

	test('un bang con espacio no cuenta para duplicados posteriores', () => {
		const issues = validateLauncherSearchers([ok('a b'), ok('a b')]);
		expect(issues.map((i) => i.bang)).toEqual(['whitespace', 'whitespace']);
	});

	test('url: vacía, esquema que no es http(s) y sin marcador', () => {
		const issues = validateLauncherSearchers([
			ok('a', '  '),
			ok('b', 'ftp://x.test/%s'),
			ok('c', 'https://x.test/?q='),
			ok('d', 'HTTP://x.test/%s'),
		]);
		expect(issues.map((i) => i.url)).toEqual(['empty', 'scheme', 'marker', undefined]);
		expect(launcherSearchersHaveErrors(issues)).toBe(true);
	});

	test('el resultado es paralelo a la lista y marca bang y url a la vez', () => {
		const issues = validateLauncherSearchers([ok('', 'nada'), ok('b')]);
		expect(issues).toHaveLength(2);
		expect(issues[0]).toEqual({ bang: 'empty', url: 'scheme' });
		expect(launcherSearchersHaveErrors([{}, { url: 'marker' }])).toBe(true);
		expect(launcherSearchersHaveErrors([{ bang: 'empty' }])).toBe(true);
	});
});

describe('encodeSearchQuery (igual que `codificar` del lanzador)', () => {
	test('deja intactos los caracteres sin reservar', () => {
		expect(encodeSearchQuery('AZaz09-._~')).toBe('AZaz09-._~');
		expect(encodeSearchQuery('')).toBe('');
	});

	test('el espacio va como %20 y los reservados en hex mayúsculo', () => {
		expect(encodeSearchQuery('a & b')).toBe('a%20%26%20b');
		expect(encodeSearchQuery('a+b/c?d=e#f%')).toBe('a%2Bb%2Fc%3Fd%3De%23f%25');
		expect(encodeSearchQuery('\n\t')).toBe('%0A%09');
		expect(encodeSearchQuery('{|}')).toBe('%7B%7C%7D');
	});

	test('el UTF-8 se escapa por byte', () => {
		expect(encodeSearchQuery('ñ')).toBe('%C3%B1');
		expect(encodeSearchQuery('€')).toBe('%E2%82%AC');
		expect(encodeSearchQuery('😀')).toBe('%F0%9F%98%80');
	});

	test('nunca deja un + donde había un espacio', () => {
		expect(encodeSearchQuery('a b c')).not.toContain('+');
	});
});

describe('resolveSearchTemplate (igual que `armar_url` del lanzador)', () => {
	test('reemplaza el marcador en medio de la URL', () => {
		expect(resolveSearchTemplate('https://x.test/?q=%s&l=es', 'vasak os')).toBe(
			'https://x.test/?q=vasak%20os&l=es'
		);
	});

	test('reemplaza todas las apariciones', () => {
		expect(resolveSearchTemplate('https://x.test/%s/?q=%s', 'a b')).toBe(
			'https://x.test/a%20b/?q=a%20b'
		);
	});

	test('sin marcador pega la consulta al final', () => {
		expect(resolveSearchTemplate('https://x.test/?q=', 'ñ')).toBe('https://x.test/?q=%C3%B1');
	});

	test('una consulta que es %s no se vuelve a expandir', () => {
		expect(resolveSearchTemplate('https://x.test/?q=%s', '%s')).toBe('https://x.test/?q=%25s');
		expect(resolveSearchTemplate('https://x.test/%s/%s', '%s')).toBe('https://x.test/%25s/%25s');
	});
});

describe('launcherWebEquals', () => {
	const base = (): LauncherWeb => ({
		default: 'a',
		searchers: [
			{ bang: 'a', name: 'A', url: 'https://a.test/%s' },
			{ bang: 'b', name: 'B', url: 'https://b.test/%s' },
		],
	});

	test('dos configuraciones con el mismo contenido son iguales', () => {
		expect(launcherWebEquals(base(), base())).toBe(true);
		expect(launcherWebEquals({ default: '', searchers: [] }, { default: '', searchers: [] })).toBe(
			true
		);
	});

	test('un default distinto las separa', () => {
		expect(launcherWebEquals(base(), { ...base(), default: 'b' })).toBe(false);
	});

	test('una longitud distinta las separa, en los dos sentidos', () => {
		const shorter = base();
		shorter.searchers.pop();
		expect(launcherWebEquals(base(), shorter)).toBe(false);
		expect(launcherWebEquals(shorter, base())).toBe(false);
	});

	test('el mismo contenido en otro orden no es igual', () => {
		const swapped = base();
		swapped.searchers.reverse();
		expect(launcherWebEquals(base(), swapped)).toBe(false);
	});

	test('cambiar un solo campo (bang, nombre o url) las separa', () => {
		for (const field of ['bang', 'name', 'url'] as const) {
			const other = base();
			other.searchers[1][field] = `${other.searchers[1][field]}x`;
			expect(launcherWebEquals(base(), other)).toBe(false);
		}
	});
});
