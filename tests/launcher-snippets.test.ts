import { describe, expect, test } from 'bun:test';
import {
	DEFAULT_LAUNCHER_SNIPPETS,
	readLauncherSnippets,
	writeLauncherSnippets,
} from '@/utils/config-values';

describe('readLauncherSnippets', () => {
	test('sin launcher, sin snippets o con una config que no es objeto devuelve la lista vacía', () => {
		expect(DEFAULT_LAUNCHER_SNIPPETS).toEqual([]);
		expect(readLauncherSnippets({})).toEqual([]);
		expect(readLauncherSnippets({ launcher: {} })).toEqual([]);
		expect(readLauncherSnippets({ launcher: 'roto' })).toEqual([]);
		expect(readLauncherSnippets(null)).toEqual([]);
		expect(readLauncherSnippets(undefined)).toEqual([]);
		expect(readLauncherSnippets(42)).toEqual([]);
	});

	test('unos snippets que no son un objeto dan la lista vacía', () => {
		expect(readLauncherSnippets({ launcher: { snippets: 'texto' } })).toEqual([]);
		expect(readLauncherSnippets({ launcher: { snippets: 7 } })).toEqual([]);
	});

	test('una lista en lugar de un objeto no da disparadores «0», «1»', () => {
		expect(readLauncherSnippets({ launcher: { snippets: ['a', 'b'] } })).toEqual([]);
		expect(readLauncherSnippets(JSON.parse('{"launcher":{"snippets":["a","b"]}}'))).toEqual([]);
	});

	test('las entradas cuyo valor no es texto se saltean y las de texto se conservan', () => {
		const config = {
			launcher: {
				snippets: { ok: 'hola', num: 5, nulo: null, lista: ['a'], obj: { a: 1 }, otro: 'chau' },
			},
		};
		expect(readLauncherSnippets(config)).toEqual([
			{ trigger: 'ok', expansion: 'hola' },
			{ trigger: 'otro', expansion: 'chau' },
		]);
	});

	test('la lista sale ordenada por disparador', () => {
		const config = { launcher: { snippets: { zeta: '3', alfa: '1', medio: '2' } } };
		expect(readLauncherSnippets(config).map((s) => s.trigger)).toEqual(['alfa', 'medio', 'zeta']);
	});
});

describe('writeLauncherSnippets', () => {
	test('arma launcher.snippets como un objeto disparador a texto', () => {
		const config: Record<string, unknown> = {};
		writeLauncherSnippets(config, [
			{ trigger: 'sal', expansion: 'Saludos cordiales' },
			{ trigger: 'dir', expansion: 'Calle 1' },
		]);
		expect(config).toEqual({
			launcher: { snippets: { sal: 'Saludos cordiales', dir: 'Calle 1' } },
		});
	});

	test('saltea los disparadores vacíos o de sólo espacios', () => {
		const config: Record<string, unknown> = {};
		writeLauncherSnippets(config, [
			{ trigger: '', expansion: 'x' },
			{ trigger: '   ', expansion: 'y' },
			{ trigger: 'ok', expansion: 'z' },
		]);
		expect(config).toEqual({ launcher: { snippets: { ok: 'z' } } });
	});

	test('ante disparadores repetidos gana el último', () => {
		const config: Record<string, unknown> = {};
		writeLauncherSnippets(config, [
			{ trigger: 'a', expansion: 'primero' },
			{ trigger: 'a', expansion: 'segundo' },
		]);
		expect(config).toEqual({ launcher: { snippets: { a: 'segundo' } } });
	});

	test('conserva los prefijos y las demás claves de la config recién leída', () => {
		const config: Record<string, unknown> = {
			otra: 1,
			launcher: { prefixes: { shell: '$' }, extra: true, snippets: { viejo: 'x' } },
		};
		writeLauncherSnippets(config, [{ trigger: 'nuevo', expansion: 'y' }]);
		expect(config).toEqual({
			otra: 1,
			launcher: { prefixes: { shell: '$' }, extra: true, snippets: { nuevo: 'y' } },
		});
	});

	test('un disparador __proto__ se guarda como propiedad propia y no pierde los demás', () => {
		const config: Record<string, unknown> = {};
		writeLauncherSnippets(config, [
			{ trigger: 'dir', expansion: 'Calle 1' },
			{ trigger: '__proto__', expansion: 'raro' },
		]);
		const saved = (config.launcher as { snippets: Record<string, string> }).snippets;
		expect(Object.hasOwn(saved, '__proto__')).toBe(true);
		expect(Object.getOwnPropertyDescriptor(saved, '__proto__')?.value).toBe('raro');
		expect(saved.dir).toBe('Calle 1');

		// Pasa por JSON como en el guardado real y se recupera al leer.
		const reloaded = JSON.parse(JSON.stringify(config));
		expect(readLauncherSnippets(reloaded)).toEqual([
			{ trigger: '__proto__', expansion: 'raro' },
			{ trigger: 'dir', expansion: 'Calle 1' },
		]);
	});

	test('quitar todos deja un objeto vacío y no borra el resto de launcher', () => {
		const config: Record<string, unknown> = {
			launcher: { prefixes: { web: '/' }, snippets: { a: 'b' } },
		};
		writeLauncherSnippets(config, []);
		expect(config).toEqual({ launcher: { prefixes: { web: '/' }, snippets: {} } });
	});

	test('ida y vuelta: lo escrito se lee igual, ordenado', () => {
		const config: Record<string, unknown> = {};
		writeLauncherSnippets(config, [
			{ trigger: 'b', expansion: 'dos' },
			{ trigger: 'a', expansion: 'uno\ncon salto' },
		]);
		expect(readLauncherSnippets(config)).toEqual([
			{ trigger: 'a', expansion: 'uno\ncon salto' },
			{ trigger: 'b', expansion: 'dos' },
		]);
	});
});
