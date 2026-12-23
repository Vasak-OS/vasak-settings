/**
 * El interruptor del mini-mapa de la galería (vasak-gallery#98): la lectura y la
 * escritura de `gallery.embed_map`, el estado del composable y el bloque en
 * «Privacidad y seguridad».
 *
 * El contrato es el mismo en los tres repos: sección `gallery`, clave
 * `embed_map`, apagado por omisión.
 */

import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import type { VSKConfig } from '@vasakgroup/plugin-config-manager';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import GalleryMapPrivacyControls from '../src/components/gallery/GalleryMapPrivacyControls.vue';
import { useGalleryMapSettings } from '../src/composables/useGalleryMapSettings';
import { readGalleryEmbedMap, writeGalleryEmbedMap } from '../src/utils/config-values';
import PrivacySecurityView from '../src/views/PrivacySecurityView.vue';
import { type FakeBackend, fakeBackend, WRITE_CONFIG } from './screen-time-backend';

function config(extra: Record<string, unknown> = {}): VSKConfig {
	return { style: { darkmode: false, radius: 8 }, ...extra } as VSKConfig;
}

describe('readGalleryEmbedMap', () => {
	test('la clave ausente significa apagado', () => {
		expect(readGalleryEmbedMap(null)).toBe(false);
		expect(readGalleryEmbedMap({})).toBe(false);
		expect(readGalleryEmbedMap({ gallery: {} })).toBe(false);
	});

	test('toma el booleano cuando está', () => {
		expect(readGalleryEmbedMap({ gallery: { embed_map: true } })).toBe(true);
		expect(readGalleryEmbedMap({ gallery: { embed_map: false } })).toBe(false);
	});

	test('un valor que no es booleano cae en apagado', () => {
		expect(readGalleryEmbedMap({ gallery: { embed_map: 'true' } })).toBe(false);
		expect(readGalleryEmbedMap({ gallery: { embed_map: 1 } })).toBe(false);
		expect(readGalleryEmbedMap({ gallery: 'on' })).toBe(false);
	});
});

describe('writeGalleryEmbedMap', () => {
	test('deja el interruptor puesto en la sección gallery', () => {
		const target: Record<string, unknown> = {};
		writeGalleryEmbedMap(target, true);
		expect(target.gallery).toEqual({ embed_map: true });
	});

	test('conserva las otras claves de la sección', () => {
		const target: Record<string, unknown> = { gallery: { otra: 1, embed_map: false } };
		writeGalleryEmbedMap(target, true);
		expect(target.gallery).toEqual({ otra: 1, embed_map: true });
	});
});

describe('useGalleryMapSettings', () => {
	test('antes de leer está apagado y sin cargar', () => {
		const s = useGalleryMapSettings({ read: async () => config() });
		expect(s.enabled.value).toBe(false);
		expect(s.loaded.value).toBe(false);
	});

	test('al abrir carga el valor guardado', async () => {
		const s = useGalleryMapSettings({
			read: async () => config({ gallery: { embed_map: true } }),
			write: mock(async () => {}),
		});
		await s.load();
		expect(s.enabled.value).toBe(true);
		expect(s.loaded.value).toBe(true);
		expect(s.error.value).toBe('');
	});

	test('si la lectura falla avisa y queda cargado igual', async () => {
		const s = useGalleryMapSettings({
			read: async () => {
				throw new Error('sin archivo');
			},
		});
		await s.load();
		expect(s.error.value).toContain('sin archivo');
		expect(s.loaded.value).toBe(true);
		expect(s.enabled.value).toBe(false);
	});

	test('encender relee y escribe sin pisar otras claves ni secciones', async () => {
		const read = mock(async () =>
			config({ gallery: { otra: 1 }, weather: { temperature: 'fahrenheit' } })
		);
		const write = mock(async (_c: VSKConfig) => {});
		const s = useGalleryMapSettings({ read, write });
		await s.toggle(true);
		expect(read).toHaveBeenCalledTimes(1);
		expect(write).toHaveBeenCalledTimes(1);
		const written = write.mock.calls[0][0] as unknown as Record<string, unknown>;
		expect(written.gallery).toEqual({ otra: 1, embed_map: true });
		expect(written.weather).toEqual({ temperature: 'fahrenheit' });
		expect(s.enabled.value).toBe(true);
		expect(s.saving.value).toBe(false);
	});

	test('si falla al escribir vuelve al valor previo y avisa', async () => {
		const s = useGalleryMapSettings({
			read: async () => config(),
			write: async () => {
				throw new Error('disco lleno');
			},
		});
		await s.toggle(true);
		expect(s.enabled.value).toBe(false);
		expect(s.error.value).toContain('disco lleno');
		expect(s.saving.value).toBe(false);
	});

	test('si falla al releer vuelve al valor previo y no escribe', async () => {
		const write = mock(async (_c: VSKConfig) => {});
		const s = useGalleryMapSettings({
			read: async () => {
				throw new Error('sin lectura');
			},
			write,
		});
		await s.toggle(true);
		expect(s.enabled.value).toBe(false);
		expect(s.error.value).toContain('sin lectura');
		expect(write).not.toHaveBeenCalled();
	});
});

describe('Privacidad y seguridad: el mini-mapa de la galería', () => {
	let backend: FakeBackend;
	let wrapper: VueWrapper | null = null;

	beforeEach(() => {
		backend = fakeBackend({ style: { darkmode: true, radius: 12 }, 'x-ajeno': { nota: 'queda' } });
		backend.handlers.list_permissions = () => [];
		backend.handlers.list_blocked = () => [];
		backend.handlers.screen_time_enabled = () => false;
	});

	afterEach(() => {
		wrapper?.unmount();
		wrapper = null;
		backend.restore();
	});

	function mountControls() {
		wrapper = mount(GalleryMapPrivacyControls, {
			global: { stubs: { ThemeIcon: true, AppIcon: true } },
		});
		return wrapper;
	}

	test('apagado por omisión, el interruptor se ve apagado', async () => {
		const w = mountControls();
		await flushPromises();
		expect(w.get('[role="switch"]').attributes('aria-checked')).toBe('false');
	});

	test('si el config lo trae encendido, el interruptor se ve encendido', async () => {
		backend.restore();
		backend = fakeBackend({ gallery: { embed_map: true } });
		const w = mountControls();
		await flushPromises();
		expect(w.get('[role="switch"]').attributes('aria-checked')).toBe('true');
	});

	test('tocar el interruptor guarda gallery.embed_map sin tocar lo demás', async () => {
		const w = mountControls();
		await flushPromises();
		backend.calls.length = 0;

		await w.get('[role="switch"]').trigger('click');
		await flushPromises();

		expect(backend.commands()).toContain(WRITE_CONFIG);
		expect(backend.config()).toEqual({
			style: { darkmode: true, radius: 12 },
			'x-ajeno': { nota: 'queda' },
			gallery: { embed_map: true },
		});
		expect(w.get('[role="switch"]').attributes('aria-checked')).toBe('true');
	});

	test('la pantalla muestra el bloque, y el tiempo de pantalla sigue al final', async () => {
		const router = createRouter({
			history: createMemoryHistory(),
			routes: [{ path: '/p', name: 'privacy-security', component: { render: () => null } }],
		});
		await router.push({ name: 'privacy-security' });
		const view = mount(PrivacySecurityView, {
			global: {
				plugins: [router],
				stubs: { ThemeIcon: true, AppIcon: true, FirewallPanel: true },
			},
		});
		wrapper = view;
		await flushPromises();

		expect(view.find('[data-gallery-map-privacy]').exists()).toBe(true);
		expect(view.element.lastElementChild).toBe(view.get('[data-screen-time-privacy]').element);
	});
});
