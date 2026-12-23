import { describe, expect, test } from 'bun:test';
import {
	DEFAULT_LAUNCHER_PREFIXES,
	LAUNCHER_PREFIX_KEYS,
	type LauncherPrefixes,
	readLauncherPrefixes,
	writeLauncherPrefixes,
} from '@/utils/config-values';

/*
 * Qué rompe cada prueba en una implementación ingenua:
 * - «varios caracteres»: si `read` devolviera la cadena entera, daría ">>".
 * - «multibyte»: si `read` usara `str[0]` en vez de iterar por caracteres,
 *   devolvería media sustituta en un carácter fuera del plano básico.
 * - «vacío / espacio / no cadena»: si `read` no cayera a fábrica, devolvería
 *   '' , ' ' o un número.
 * - «conserva otras claves»: si `write` reemplazara toda la sección `launcher`
 *   (o `prefixes`) en vez de fusionar con `...previous`, se perdería `otra`.
 */

const custom: LauncherPrefixes = {
	shell: '$',
	web: '/',
	emoji: ';',
	kill: 'k',
	apps: 'x',
	files: 'y',
	windows: 'z',
};

describe('readLauncherPrefixes', () => {
	test('sin launcher, sin prefixes o con un config que no es objeto devuelve los de fábrica', () => {
		expect(readLauncherPrefixes({})).toEqual(DEFAULT_LAUNCHER_PREFIXES);
		expect(readLauncherPrefixes({ launcher: {} })).toEqual(DEFAULT_LAUNCHER_PREFIXES);
		expect(readLauncherPrefixes({ launcher: 'roto' })).toEqual(DEFAULT_LAUNCHER_PREFIXES);
		expect(readLauncherPrefixes(null)).toEqual(DEFAULT_LAUNCHER_PREFIXES);
		expect(readLauncherPrefixes(undefined)).toEqual(DEFAULT_LAUNCHER_PREFIXES);
		expect(readLauncherPrefixes(42)).toEqual(DEFAULT_LAUNCHER_PREFIXES);
	});

	test('los de fábrica son los que espera el lanzador', () => {
		expect(DEFAULT_LAUNCHER_PREFIXES).toEqual({
			shell: '>',
			web: '?',
			emoji: ':',
			kill: '!',
			apps: 'a',
			files: 'f',
			windows: 'w',
		});
		expect([...LAUNCHER_PREFIX_KEYS].sort()).toEqual(Object.keys(DEFAULT_LAUNCHER_PREFIXES).sort());
	});

	test('un override completo válido se devuelve tal cual', () => {
		expect(readLauncherPrefixes({ launcher: { prefixes: custom } })).toEqual(custom);
	});

	test('un override parcial pisa sólo esa clave y el resto queda de fábrica', () => {
		expect(readLauncherPrefixes({ launcher: { prefixes: { shell: '$' } } })).toEqual({
			...DEFAULT_LAUNCHER_PREFIXES,
			shell: '$',
		});
	});

	test('un valor de varios caracteres se queda con el primero', () => {
		const result = readLauncherPrefixes({ launcher: { prefixes: { shell: '>>', web: 'ab' } } });
		expect(result.shell).toBe('>');
		expect(result.web).toBe('a');
	});

	test('una cadena vacía o un espacio caen al de fábrica de esa clave', () => {
		const result = readLauncherPrefixes({
			launcher: { prefixes: { shell: '', web: ' ', emoji: '\t', apps: 'q' } },
		});
		expect(result.shell).toBe(DEFAULT_LAUNCHER_PREFIXES.shell);
		expect(result.web).toBe(DEFAULT_LAUNCHER_PREFIXES.web);
		expect(result.emoji).toBe(DEFAULT_LAUNCHER_PREFIXES.emoji);
		expect(result.apps).toBe('q');
	});

	test('un valor que no es cadena cae al de fábrica', () => {
		const result = readLauncherPrefixes({
			launcher: { prefixes: { shell: 5, web: true, emoji: null, apps: ['a'], files: {} } },
		});
		expect(result).toEqual(DEFAULT_LAUNCHER_PREFIXES);
	});

	test('un carácter multibyte se devuelve entero', () => {
		const result = readLauncherPrefixes({
			launcher: { prefixes: { shell: '✶', web: '😀rest', emoji: 'ñ' } },
		});
		expect(result.shell).toBe('✶');
		expect(result.web).toBe('😀');
		expect(result.emoji).toBe('ñ');
	});
});

describe('writeLauncherPrefixes', () => {
	test('escribe las siete claves bajo launcher.prefixes', () => {
		const config: Record<string, unknown> = {};
		writeLauncherPrefixes(config, custom);
		expect((config.launcher as { prefixes: unknown }).prefixes).toEqual(custom);
	});

	test('sobre un config sin launcher lo crea', () => {
		const config: Record<string, unknown> = { style: { radius: 4 } };
		writeLauncherPrefixes(config, DEFAULT_LAUNCHER_PREFIXES);
		expect(config.launcher).toEqual({ prefixes: DEFAULT_LAUNCHER_PREFIXES });
	});

	test('conserva otras claves de launcher y de prefixes', () => {
		const config: Record<string, unknown> = {
			launcher: { otra: 'valor', prefixes: { extra: '!', shell: '#' } },
		};
		writeLauncherPrefixes(config, custom);
		expect(config.launcher).toEqual({ otra: 'valor', prefixes: { ...custom, extra: '!' } });
	});

	test('no toca otras secciones del config', () => {
		const style = { radius: 4 };
		const menu = { variant: 'x' };
		const config: Record<string, unknown> = { style, menu };
		writeLauncherPrefixes(config, custom);
		expect(config.style).toBe(style);
		expect(config.menu).toBe(menu);
		expect(style).toEqual({ radius: 4 });
		expect(menu).toEqual({ variant: 'x' });
	});
});

describe('el prefijo de procesos y puertos (kill)', () => {
	test('la lista de claves lo incluye y el de fábrica es `!`', () => {
		expect(LAUNCHER_PREFIX_KEYS).toContain('kill');
		expect(DEFAULT_LAUNCHER_PREFIXES.kill).toBe('!');
	});

	test('read lee launcher.prefixes.kill y no toca las demás', () => {
		const result = readLauncherPrefixes({ launcher: { prefixes: { kill: 'k' } } });
		expect(result.kill).toBe('k');
		expect(result).toEqual({ ...DEFAULT_LAUNCHER_PREFIXES, kill: 'k' });
	});

	test('si kill falta, está vacío o no es cadena cae a `!`', () => {
		expect(readLauncherPrefixes({ launcher: { prefixes: { shell: '$' } } }).kill).toBe('!');
		expect(readLauncherPrefixes({ launcher: { prefixes: { kill: '' } } }).kill).toBe('!');
		expect(readLauncherPrefixes({ launcher: { prefixes: { kill: ' ' } } }).kill).toBe('!');
		expect(readLauncherPrefixes({ launcher: { prefixes: { kill: 7 } } }).kill).toBe('!');
	});

	test('un valor de varios caracteres se queda con el primero', () => {
		expect(readLauncherPrefixes({ launcher: { prefixes: { kill: 'kx' } } }).kill).toBe('k');
	});

	test('write persiste kill bajo launcher.prefixes y conserva el resto', () => {
		const config: Record<string, unknown> = {
			launcher: { otra: 1, prefixes: { extra: '#' } },
		};
		writeLauncherPrefixes(config, { ...DEFAULT_LAUNCHER_PREFIXES, kill: 'k' });
		const launcher = config.launcher as { otra: number; prefixes: Record<string, string> };
		expect(launcher.prefixes.kill).toBe('k');
		expect(launcher.prefixes.extra).toBe('#');
		expect(launcher.otra).toBe(1);
	});

	test('ida y vuelta de kill', () => {
		const config: Record<string, unknown> = {};
		writeLauncherPrefixes(config, { ...DEFAULT_LAUNCHER_PREFIXES, kill: '✶' });
		expect(readLauncherPrefixes(config).kill).toBe('✶');
	});
});

describe('ida y vuelta de los prefijos del lanzador', () => {
	test('leer lo que dejó escribir devuelve lo mismo', () => {
		const config: Record<string, unknown> = {};
		writeLauncherPrefixes(config, custom);
		expect(readLauncherPrefixes(config)).toEqual(custom);
	});

	test('ida y vuelta con caracteres multibyte', () => {
		const prefixes: LauncherPrefixes = { ...custom, shell: '✶', web: '😀' };
		const config: Record<string, unknown> = { launcher: { otra: 1 } };
		writeLauncherPrefixes(config, prefixes);
		expect(readLauncherPrefixes(config)).toEqual(prefixes);
	});
});
