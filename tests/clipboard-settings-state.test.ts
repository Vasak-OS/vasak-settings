/**
 * El estado de «Portapapeles» (vasak-desktop#344). El composable recibe
 * `read`/`write` por parámetro: no hace falta doblar ningún módulo.
 */

import { describe, expect, mock, test } from 'bun:test';
import type { VSKConfig } from '@vasakgroup/plugin-config-manager';
import { useClipboardSettings } from '../src/composables/useClipboardSettings';

function config(extra: Record<string, unknown> = {}): VSKConfig {
	return { style: { darkmode: false, radius: 8 }, fonts: { title: '' }, ...extra } as VSKConfig;
}

const writtenOf = (write: { mock: { calls: unknown[][] } }, call = 0) =>
	write.mock.calls[call][0] as Record<string, unknown>;

describe('useClipboardSettings', () => {
	test('antes de leer muestra el historial efímero con los límites de fábrica', () => {
		const { settings, loaded } = useClipboardSettings({ read: async () => config() });
		expect(settings.value).toEqual({ persist: false, retentionCount: 25, retentionDays: 30 });
		expect(loaded.value).toBe(false);
	});

	test('al abrir carga lo guardado', async () => {
		const read = mock(async () =>
			config({ clipboard: { persist: true, retentionCount: 50, retentionDays: 0 } })
		);
		const s = useClipboardSettings({ read, write: mock(async () => {}) });
		await s.load();
		expect(s.settings.value).toEqual({ persist: true, retentionCount: 50, retentionDays: 0 });
		expect(s.loaded.value).toBe(true);
		expect(s.error.value).toBe('');
	});

	test('si falla la lectura inicial avisa, deja los de fábrica y marca cargado', async () => {
		const s = useClipboardSettings({
			read: async () => {
				throw new Error('sin acceso');
			},
		});
		await s.load();
		expect(s.error.value).toContain('sin acceso');
		expect(s.settings.value.persist).toBe(false);
		expect(s.loaded.value).toBe(true);
	});

	test('prender la persistencia relee y escribe sin pisar las otras secciones', async () => {
		// El archivo cambió desde que se abrió la sección: la relectura lo ve.
		const fresh = config({ style: { darkmode: true, radius: 12 } });
		const read = mock(async () => fresh);
		const write = mock(async (_c: VSKConfig) => {});
		const s = useClipboardSettings({ read, write });
		await s.setPersist(true);
		expect(read).toHaveBeenCalledTimes(1);
		expect(write).toHaveBeenCalledTimes(1);
		const written = writtenOf(write);
		expect(written.style).toEqual({ darkmode: true, radius: 12 });
		expect(written.fonts).toEqual({ title: '' });
		expect(written.clipboard).toEqual({ persist: true, retentionCount: 25, retentionDays: 30 });
		expect(s.settings.value.persist).toBe(true);
		expect(s.saving.value).toBe(false);
	});

	test('cambiar la cantidad conserva lo que otra ventana dejó en disco', async () => {
		// La página abrió con persist=false, pero otra ventana lo prendió y puso 7 días.
		const write = mock(async (_c: VSKConfig) => {});
		const s = useClipboardSettings({
			read: async () =>
				config({ clipboard: { persist: true, retentionCount: 25, retentionDays: 7, futura: 1 } }),
			write,
		});
		await s.setRetentionCount(100);
		expect(writtenOf(write).clipboard).toEqual({
			persist: true,
			retentionCount: 100,
			retentionDays: 7,
			futura: 1,
		});
		expect(s.settings.value).toEqual({ persist: true, retentionCount: 100, retentionDays: 7 });
	});

	test('cambiar los días no toca la persistencia ni la cantidad guardadas', async () => {
		const write = mock(async (_c: VSKConfig) => {});
		const s = useClipboardSettings({
			read: async () => config({ clipboard: { persist: true, retentionCount: 40 } }),
			write,
		});
		await s.setRetentionDays(0);
		expect(writtenOf(write).clipboard).toEqual({
			persist: true,
			retentionCount: 40,
			retentionDays: 0,
		});
	});

	test('una cantidad fuera de rango se acota al escribir y se muestra acotada', async () => {
		const write = mock(async (_c: VSKConfig) => {});
		const s = useClipboardSettings({ read: async () => config(), write });
		await s.setRetentionCount(50_000);
		expect((writtenOf(write).clipboard as Record<string, unknown>).retentionCount).toBe(10_000);
		expect(s.settings.value.retentionCount).toBe(10_000);
	});

	test('si falla al escribir vuelve al valor previo y avisa', async () => {
		const s = useClipboardSettings({
			read: async () => config(),
			write: async () => {
				throw new Error('disco lleno');
			},
		});
		await s.load();
		await s.setPersist(true);
		expect(s.settings.value.persist).toBe(false);
		expect(s.error.value).toContain('disco lleno');
		expect(s.saving.value).toBe(false);
	});

	test('si falla la relectura previa a escribir no escribe y revierte', async () => {
		const write = mock(async (_c: VSKConfig) => {});
		const s = useClipboardSettings({
			read: async () => {
				throw new Error('ilegible');
			},
			write,
		});
		await s.setPersist(true);
		expect(write).not.toHaveBeenCalled();
		expect(s.settings.value.persist).toBe(false);
		expect(s.error.value).toContain('ilegible');
	});

	test('si la configuración no se puede leer (null) no escribe y avisa', async () => {
		const write = mock(async (_c: VSKConfig) => {});
		const s = useClipboardSettings({ read: async () => null, write });
		await s.setRetentionDays(5);
		expect(write).not.toHaveBeenCalled();
		expect(s.settings.value.retentionDays).toBe(30);
		expect(s.error.value).not.toBe('');
	});
});
