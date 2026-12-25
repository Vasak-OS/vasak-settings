/**
 * La persistencia del historial del portapapeles en `vasak.conf`
 * (vasak-desktop#344): leer con el mismo criterio tolerante que el escritorio
 * (`clipboard/settings.rs`) y escribir sin pisar lo demás.
 */

import { describe, expect, test } from 'bun:test';
import {
	CLIPBOARD_SECTION,
	clampRetentionCount,
	clampRetentionDays,
	DEFAULT_CLIPBOARD_SETTINGS,
	MAX_RETENTION_COUNT,
	readClipboardSettings,
	writeClipboardSettings,
} from '../src/utils/clipboard-settings';

const clip = (section: Record<string, unknown>) => ({ clipboard: section });

describe('leer los ajustes del portapapeles', () => {
	test('sin configuración o sin sección valen los de fábrica: efímero, 25 y 30 días', () => {
		const defaults = { persist: false, retentionCount: 25, retentionDays: 30 };
		expect(DEFAULT_CLIPBOARD_SETTINGS).toEqual(defaults);
		expect(readClipboardSettings(null)).toEqual(defaults);
		expect(readClipboardSettings(undefined)).toEqual(defaults);
		expect(readClipboardSettings({})).toEqual(defaults);
		expect(readClipboardSettings({ clipboard: null })).toEqual(defaults);
		expect(readClipboardSettings({ clipboard: 'sí' })).toEqual(defaults);
		expect(CLIPBOARD_SECTION).toBe('clipboard');
	});

	test('respeta los valores válidos', () => {
		expect(
			readClipboardSettings(clip({ persist: true, retentionCount: 100, retentionDays: 7 }))
		).toEqual({ persist: true, retentionCount: 100, retentionDays: 7 });
	});

	test('una clave ausente cae al valor de fábrica sólo en esa clave', () => {
		expect(readClipboardSettings(clip({ persist: true }))).toEqual({
			persist: true,
			retentionCount: 25,
			retentionDays: 30,
		});
		expect(readClipboardSettings(clip({ retentionDays: 5 }))).toEqual({
			persist: false,
			retentionCount: 25,
			retentionDays: 5,
		});
	});

	test('persist que no es booleano cae a false', () => {
		for (const bad of ['true', 1, null, {}, []]) {
			expect(readClipboardSettings(clip({ persist: bad })).persist).toBe(false);
		}
	});

	test('retentionCount fuera de rango se acota a [1, 10000]', () => {
		expect(readClipboardSettings(clip({ retentionCount: 0 })).retentionCount).toBe(1);
		expect(readClipboardSettings(clip({ retentionCount: 1 })).retentionCount).toBe(1);
		expect(readClipboardSettings(clip({ retentionCount: 10_000 })).retentionCount).toBe(10_000);
		expect(readClipboardSettings(clip({ retentionCount: 20_000 })).retentionCount).toBe(10_000);
	});

	test('retentionCount negativo, fraccionario o que no es número cae a 25', () => {
		for (const bad of [-5, 3.5, '10', null, true, {}]) {
			expect(readClipboardSettings(clip({ retentionCount: bad })).retentionCount).toBe(25);
		}
	});

	test('retentionDays admite 0 (sin límite) y cualquier entero positivo', () => {
		expect(readClipboardSettings(clip({ retentionDays: 0 })).retentionDays).toBe(0);
		expect(readClipboardSettings(clip({ retentionDays: 365 })).retentionDays).toBe(365);
	});

	test('retentionDays negativo, fraccionario o que no es número cae a 30', () => {
		for (const bad of [-1, 2.5, '7', null, false]) {
			expect(readClipboardSettings(clip({ retentionDays: bad })).retentionDays).toBe(30);
		}
	});
});

describe('el tope de un u64', () => {
	test('retentionCount y retentionDays de 2^64 o más caen al default, como as_u64', () => {
		expect(readClipboardSettings(clip({ retentionCount: 2 ** 64 })).retentionCount).toBe(25);
		expect(readClipboardSettings(clip({ retentionDays: 2 ** 64 })).retentionDays).toBe(30);
		expect(readClipboardSettings(clip({ retentionCount: 2 ** 70 })).retentionCount).toBe(25);
		expect(
			readClipboardSettings(clip({ retentionDays: Number.POSITIVE_INFINITY })).retentionDays
		).toBe(30);
	});

	test('un entero por debajo de 2^64 sigue valiendo (los días no tienen tope)', () => {
		expect(readClipboardSettings(clip({ retentionDays: 2 ** 53 })).retentionDays).toBe(2 ** 53);
	});
});

describe('acotar la retención', () => {
	test('la cantidad queda en [1, 10000] y se trunca a entero', () => {
		expect(clampRetentionCount(0)).toBe(1);
		expect(clampRetentionCount(-40)).toBe(1);
		expect(clampRetentionCount(50)).toBe(50);
		expect(clampRetentionCount(12.9)).toBe(12);
		expect(clampRetentionCount(99_999)).toBe(MAX_RETENTION_COUNT);
	});

	test('los días nunca son negativos y 0 se conserva', () => {
		expect(clampRetentionDays(-3)).toBe(0);
		expect(clampRetentionDays(0)).toBe(0);
		expect(clampRetentionDays(90)).toBe(90);
		expect(clampRetentionDays(4.7)).toBe(4);
	});
});

describe('valores no finitos', () => {
	test('acotar un valor no finito cae al default', () => {
		expect(clampRetentionDays(Number.POSITIVE_INFINITY)).toBe(30);
		expect(clampRetentionDays(Number.NaN)).toBe(30);
		expect(clampRetentionCount(Number.NaN)).toBe(25);
		expect(clampRetentionCount(Number.POSITIVE_INFINITY)).toBe(25);
	});

	test('no se escribe Infinity ni NaN en el archivo', () => {
		const config: Record<string, unknown> = {};
		writeClipboardSettings(config, {
			persist: true,
			retentionCount: Number.NaN,
			retentionDays: Number.POSITIVE_INFINITY,
		});
		expect(config.clipboard).toEqual({ persist: true, retentionCount: 25, retentionDays: 30 });
	});
});

describe('días finitos fuera del rango u64', () => {
	test('acotar un valor finito >= 2^64 cae al default; uno dentro del rango pasa', () => {
		expect(clampRetentionDays(1e20)).toBe(30);
		expect(clampRetentionDays(2 ** 64)).toBe(30);
		expect(clampRetentionDays(2 ** 63)).toBe(2 ** 63);
	});

	test('no se escribe un valor de días fuera del rango u64', () => {
		const config: Record<string, unknown> = {};
		writeClipboardSettings(config, { persist: true, retentionCount: 10, retentionDays: 1e20 });
		expect(config.clipboard).toEqual({ persist: true, retentionCount: 10, retentionDays: 30 });
	});

	test('lo que se escribe para 1e20 días se lee igual: escribir y leer coinciden', () => {
		const config: Record<string, unknown> = {};
		writeClipboardSettings(config, { persist: true, retentionCount: 10, retentionDays: 1e20 });
		expect(readClipboardSettings(config).retentionDays).toBe(30);
	});
});

describe('escribir los ajustes del portapapeles', () => {
	test('crea la sección si no existe', () => {
		const config: Record<string, unknown> = {};
		writeClipboardSettings(config, { persist: true, retentionCount: 40, retentionDays: 0 });
		expect(config.clipboard).toEqual({ persist: true, retentionCount: 40, retentionDays: 0 });
	});

	test('conserva las otras secciones del archivo', () => {
		const config: Record<string, unknown> = { style: { darkmode: true }, weather: { x: 1 } };
		writeClipboardSettings(config, { persist: true, retentionCount: 25, retentionDays: 30 });
		expect(config.style).toEqual({ darkmode: true });
		expect(config.weather).toEqual({ x: 1 });
	});

	test('conserva las claves desconocidas de la propia sección', () => {
		const config: Record<string, unknown> = {
			clipboard: { persist: false, retentionCount: 10, futura: 'valor' },
		};
		writeClipboardSettings(config, { persist: true, retentionCount: 20, retentionDays: 5 });
		expect(config.clipboard).toEqual({
			persist: true,
			retentionCount: 20,
			retentionDays: 5,
			futura: 'valor',
		});
	});

	test('acota los números al escribir', () => {
		const config: Record<string, unknown> = {};
		writeClipboardSettings(config, { persist: true, retentionCount: 0, retentionDays: -9 });
		expect(config.clipboard).toEqual({ persist: true, retentionCount: 1, retentionDays: 0 });
		writeClipboardSettings(config, { persist: true, retentionCount: 50_000, retentionDays: 3 });
		expect((config.clipboard as Record<string, unknown>).retentionCount).toBe(10_000);
	});

	test('lo escrito se lee igual', () => {
		const config: Record<string, unknown> = {};
		const settings = { persist: true, retentionCount: 77, retentionDays: 14 };
		writeClipboardSettings(config, settings);
		expect(readClipboardSettings(config)).toEqual(settings);
	});
});
