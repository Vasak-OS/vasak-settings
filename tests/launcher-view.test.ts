/**
 * La pantalla del lanzador y su editor de prefijos (vasak-settings#238).
 *
 * Lo que no se puede perder:
 * - el campo de un carácter se queda con el **último** tecleado, que es lo que
 *   muestra; si se quedara con el primero, lo guardado y lo visible se separan;
 * - si la carga inicial falla no hay editor ni Aplicar: guardar los de fábrica
 *   pisaría los seis prefijos reales;
 * - dos guardados seguidos no dejan que el reloj del primero borre el aviso del
 *   segundo.
 *
 * `vasak.conf` es el de `screen-time-backend.ts`; del plugin de configuración se
 * espía `useConfigStore`, como en las demás vistas.
 */

import { afterEach, beforeEach, describe, expect, jest, type Mock, spyOn, test } from 'bun:test';
import * as plugin from '@vasakgroup/plugin-config-manager';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { nextTick } from 'vue';
import LauncherPrefixes from '../src/components/launcher/LauncherPrefixes.vue';
import {
	DEFAULT_LAUNCHER_PREFIXES,
	type LauncherPrefixes as Model,
} from '../src/utils/config-values';
import LauncherView from '../src/views/LauncherView.vue';
import {
	type FakeBackend,
	fakeBackend,
	READ_CONFIG,
	textsOf,
	WRITE_CONFIG,
} from './screen-time-backend';

const SAVED = {
	shell: '$',
	web: '/',
	emoji: ';',
	kill: 'k',
	apps: 'x',
	files: 'y',
	windows: 'z',
};

let backend: FakeBackend;
let storeSpy: Mock<typeof plugin.useConfigStore>;
let view: VueWrapper | null = null;

beforeEach(() => {
	backend = fakeBackend({ launcher: { prefixes: SAVED } });
	storeSpy = spyOn(plugin, 'useConfigStore').mockImplementation(
		() => ({ loadConfig: async () => {} }) as unknown as ReturnType<typeof plugin.useConfigStore>
	);
});

afterEach(() => {
	view?.unmount();
	view = null;
	backend.restore();
	storeSpy.mockRestore();
	jest.useRealTimers();
});

async function mountView() {
	view = mount(LauncherView, { global: { stubs: { ThemeIcon: true, AppIcon: true } } });
	await flushPromises();
	return view;
}

const applyButton = (wrapper: VueWrapper) => {
	const labels = textsOf('views.launcher.applyChanges');
	const found = wrapper.findAll('button').find((button) => labels.includes(button.text().trim()));
	if (!found) throw new Error('no está el botón Aplicar');
	return found;
};
const showsSaved = (wrapper: VueWrapper) =>
	textsOf('views.launcher.saved').some((text) => wrapper.text().includes(text));

const lastModel = (wrapper: VueWrapper) => {
	const events = wrapper.emitted('update:modelValue') ?? [];
	const last = events[events.length - 1] ?? [];
	return last[0] as Model;
};
const lastShell = (wrapper: VueWrapper) => lastModel(wrapper).shell;

describe('el campo de un prefijo del lanzador', () => {
	const emitted = (typed: string, key: keyof Model = 'shell') => {
		const wrapper = mount(LauncherPrefixes, {
			props: { modelValue: { ...DEFAULT_LAUNCHER_PREFIXES } },
		});
		const input = wrapper.get(`#launcher-${key}`);
		(input.element as HTMLInputElement).value = typed;
		return { wrapper, input };
	};

	test('al teclear un carácter nuevo sobre el anterior se queda con el último', async () => {
		const { wrapper, input } = emitted('>$');
		await input.trigger('input');

		expect(lastShell(wrapper)).toBe('$');
		// El resto de los prefijos no se toca.
		expect(lastModel(wrapper).web).toBe(DEFAULT_LAUNCHER_PREFIXES.web);
	});

	test('un solo carácter se conserva y se puede borrar hasta dejarlo vacío', async () => {
		const { wrapper, input } = emitted('#');
		await input.trigger('input');
		expect(lastShell(wrapper)).toBe('#');

		(input.element as HTMLInputElement).value = '';
		await input.trigger('input');
		expect(lastShell(wrapper)).toBe('');
	});

	test('un carácter fuera del plano básico no se parte al quedarse con el último', async () => {
		const { wrapper, input } = emitted('>😀');
		await input.trigger('input');
		expect(lastShell(wrapper)).toBe('😀');
	});
});

describe('el campo del prefijo de procesos y puertos (kill)', () => {
	const catalogsOf = (key: string) => textsOf(key).filter((text) => text !== key);

	test('se muestra como campo #launcher-kill en el grupo de consulta entera, con su etiqueta', () => {
		const wrapper = mount(LauncherPrefixes, {
			props: { modelValue: { ...DEFAULT_LAUNCHER_PREFIXES } },
		});
		const input = wrapper.get('#launcher-kill');
		expect((input.element as HTMLInputElement).value).toBe('!');
		expect(catalogsOf('views.launcher.prefixes.kill')).not.toHaveLength(0);
		expect(textsOf('views.launcher.prefixes.kill')).toContain(input.attributes('aria-label') ?? '');

		// Grupo de consulta entera: la primera sección, junto a shell/web/emoji.
		const firstGroupIds = wrapper
			.findAll('input')
			.map((el) => el.attributes('id'))
			.slice(0, 4);
		expect(firstGroupIds).toEqual([
			'launcher-shell',
			'launcher-web',
			'launcher-emoji',
			'launcher-kill',
		]);
	});

	test('editarlo emite el modelo con el kill nuevo y no toca las otras claves', async () => {
		const wrapper = mount(LauncherPrefixes, {
			props: { modelValue: { ...DEFAULT_LAUNCHER_PREFIXES } },
		});
		const input = wrapper.get('#launcher-kill');
		(input.element as HTMLInputElement).value = '!k';
		await input.trigger('input');

		expect(lastModel(wrapper)).toEqual({ ...DEFAULT_LAUNCHER_PREFIXES, kill: 'k' });
	});

	test('la pantalla guarda el kill editado en vasak.conf', async () => {
		const wrapper = await mountView();
		const input = wrapper.get('#launcher-kill');
		expect((input.element as HTMLInputElement).value).toBe('k');
		(input.element as HTMLInputElement).value = 'kq';
		await input.trigger('input');
		await flushPromises();
		await applyButton(wrapper).trigger('click');
		await flushPromises();

		const written = backend.config() as { launcher: { prefixes: Record<string, string> } };
		expect(written.launcher.prefixes.kill).toBe('q');
		expect(written.launcher.prefixes.shell).toBe('$');
	});
});

describe('el campo de un prefijo con el modelo enlazado: lo que muestra es lo que se guarda', () => {
	/** Monta con un v-model real: lo emitido vuelve como prop, como en la pantalla. */
	const bound = () => {
		const wrapper: VueWrapper = mount(LauncherPrefixes, {
			props: {
				modelValue: { ...DEFAULT_LAUNCHER_PREFIXES },
				'onUpdate:modelValue': (value: Model) => wrapper.setProps({ modelValue: value }),
			},
		});
		return wrapper;
	};
	const field = (wrapper: VueWrapper) => wrapper.get('#launcher-shell').element as HTMLInputElement;
	const type = async (wrapper: VueWrapper, text: string) => {
		field(wrapper).value = text;
		await wrapper.get('#launcher-shell').trigger('input');
		await flushPromises();
	};
	const saved = (wrapper: VueWrapper) => (wrapper.props('modelValue') as Model).shell;

	test('con el cursor al principio (`$>` sobre `>`) se guarda `>` y el campo muestra `>`', async () => {
		const wrapper = bound();
		expect(field(wrapper).value).toBe('>');

		await type(wrapper, '$>');

		expect(saved(wrapper)).toBe('>');
		expect(field(wrapper).value).toBe('>');
	});

	test('con el carácter repetido (`>>` sobre `>`) se guarda `>` y el campo muestra `>`', async () => {
		const wrapper = bound();

		await type(wrapper, '>>');

		expect(saved(wrapper)).toBe('>');
		expect(field(wrapper).value).toBe('>');
	});

	test('un carácter nuevo después del anterior (`>$`) se guarda y se muestra `$`', async () => {
		const wrapper = bound();

		await type(wrapper, '>$');

		expect(saved(wrapper)).toBe('$');
		expect(field(wrapper).value).toBe('$');
	});

	test('al teclear `>>` o `$>` el campo que se ve sigue con el foco y muestra lo guardado', async () => {
		const wrapper = mount(LauncherPrefixes, {
			attachTo: document.body,
			props: {
				modelValue: { ...DEFAULT_LAUNCHER_PREFIXES },
				'onUpdate:modelValue': (value: Model) => wrapper.setProps({ modelValue: value }),
			},
		});
		try {
			field(wrapper).focus();
			expect(document.activeElement).toBe(field(wrapper));

			for (const typed of ['>>', '$>']) {
				await type(wrapper, typed);
				await nextTick();
				await flushPromises();

				// Se vuelve a buscar el campo: puede ser un nodo nuevo, pero tiene el foco.
				expect(document.activeElement).toBe(field(wrapper));
				expect(field(wrapper).value).toBe('>');
			}
		} finally {
			wrapper.unmount();
		}
	});

	test('borrar deja el campo vacío y lo guardado vacío', async () => {
		const wrapper = bound();

		await type(wrapper, '');

		expect(saved(wrapper)).toBe('');
		expect(field(wrapper).value).toBe('');
	});
});

describe('la pantalla del lanzador: la carga y el guardado', () => {
	test('si la carga falla no hay editor y Aplicar no se puede tocar, para no pisar los prefijos reales', async () => {
		backend.handlers[READ_CONFIG] = () => {
			throw new Error('sin vasak.conf');
		};
		const wrapper = await mountView();

		expect(wrapper.findComponent(LauncherPrefixes).exists()).toBe(false);
		expect(applyButton(wrapper).attributes('disabled')).toBeDefined();

		await applyButton(wrapper).trigger('click');
		await flushPromises();
		expect(backend.commands()).not.toContain(WRITE_CONFIG);
	});

	test('con la carga lograda se muestra el editor con lo guardado y Aplicar se habilita', async () => {
		const wrapper = await mountView();

		const editor = wrapper.findComponent(LauncherPrefixes);
		expect(editor.exists()).toBe(true);
		expect(editor.props('modelValue')).toEqual(SAVED);
		expect(applyButton(wrapper).attributes('disabled')).toBeUndefined();
	});

	test('dos guardados seguidos: el reloj del primero no borra el aviso del segundo', async () => {
		const wrapper = await mountView();
		jest.useFakeTimers();

		await applyButton(wrapper).trigger('click');
		await flushPromises();
		expect(showsSaved(wrapper)).toBe(true);

		jest.advanceTimersByTime(2000);
		await applyButton(wrapper).trigger('click');
		await flushPromises();
		expect(showsSaved(wrapper)).toBe(true);

		// El primero vencía a los 3 s: a los 4 s del inicio el aviso del segundo vive.
		jest.advanceTimersByTime(2000);
		await flushPromises();
		expect(showsSaved(wrapper)).toBe(true);

		// El segundo vence a los 3 s de su guardado.
		jest.advanceTimersByTime(1000);
		await flushPromises();
		expect(showsSaved(wrapper)).toBe(false);
	});
});
