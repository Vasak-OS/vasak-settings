/**
 * El editor de fragmentos de texto del lanzador y su guardado desde
 * `LauncherView`. Misma base que `launcher-view.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from 'bun:test';
import * as plugin from '@vasakgroup/plugin-config-manager';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import LauncherSnippets from '../src/components/launcher/LauncherSnippets.vue';
import type { LauncherSnippets as Model } from '../src/utils/config-values';
import LauncherView from '../src/views/LauncherView.vue';
import { type FakeBackend, fakeBackend, textsOf } from './screen-time-backend';

const PREFIXES = {
	shell: '$',
	web: '/',
	emoji: ';',
	kill: 'k',
	apps: 'x',
	files: 'y',
	windows: 'z',
};

const lastModel = (wrapper: VueWrapper) => {
	const events = wrapper.emitted('update:modelValue') ?? [];
	return (events[events.length - 1] ?? [])[0] as Model;
};

/** Un botón por su etiqueta accesible (cruda o traducida, como `textsOf`). */
const buttonLabeled = (wrapper: VueWrapper, key: string) => {
	const labels = textsOf(key);
	const found = wrapper.findAll('button').find((button) => {
		const text = `${button.attributes('aria-label') ?? ''}|${button.attributes('title') ?? ''}|${button.text()}`;
		return labels.some((label) => text.includes(label));
	});
	if (!found) throw new Error(`no hay botón ${key}`);
	return found;
};
const buttonsLabeled = (wrapper: VueWrapper, key: string) => {
	const labels = textsOf(key);
	return wrapper.findAll('button').filter((button) => {
		const text = `${button.attributes('aria-label') ?? ''}|${button.attributes('title') ?? ''}|${button.text()}`;
		return labels.some((label) => text.includes(label));
	});
};

describe('LauncherSnippets: el editor de la lista', () => {
	const two: Model = [
		{ trigger: 'a', expansion: 'uno' },
		{ trigger: 'b', expansion: 'dos' },
	];

	test('sin fragmentos muestra el texto de estado vacío', () => {
		const wrapper = mount(LauncherSnippets, { props: { modelValue: [] } });
		const shown = textsOf('views.launcher.snippets.empty').some((t) => wrapper.text().includes(t));
		expect(shown).toBe(true);
		expect(wrapper.findAll('textarea')).toHaveLength(0);
	});

	test('agregar suma una fila vacía al final sin tocar las que había', async () => {
		const wrapper = mount(LauncherSnippets, { props: { modelValue: two } });
		await buttonLabeled(wrapper, 'views.launcher.snippets.add').trigger('click');
		expect(lastModel(wrapper)).toEqual([...two, { trigger: '', expansion: '' }]);
	});

	test('editar el disparador cambia sólo esa fila', async () => {
		const wrapper = mount(LauncherSnippets, { props: { modelValue: two } });
		const input = wrapper.findAll('input')[1];
		(input.element as HTMLInputElement).value = 'nuevo';
		await input.trigger('input');
		expect(lastModel(wrapper)).toEqual([
			{ trigger: 'a', expansion: 'uno' },
			{ trigger: 'nuevo', expansion: 'dos' },
		]);
		// El modelo recibido no se muta.
		expect(two[1].trigger).toBe('b');
	});

	test('editar la expansión cambia sólo esa fila', async () => {
		const wrapper = mount(LauncherSnippets, { props: { modelValue: two } });
		const area = wrapper.findAll('textarea')[0];
		(area.element as HTMLTextAreaElement).value = 'texto\nlargo';
		await area.trigger('input');
		expect(lastModel(wrapper)).toEqual([
			{ trigger: 'a', expansion: 'texto\nlargo' },
			{ trigger: 'b', expansion: 'dos' },
		]);
	});

	test('quitar saca esa fila y deja las demás', async () => {
		const wrapper = mount(LauncherSnippets, { props: { modelValue: two } });
		await buttonsLabeled(wrapper, 'views.launcher.snippets.remove')[0].trigger('click');
		expect(lastModel(wrapper)).toEqual([{ trigger: 'b', expansion: 'dos' }]);
	});
});

describe('LauncherView: los fragmentos al cargar y al guardar', () => {
	let backend: FakeBackend;
	let storeSpy: Mock<typeof plugin.useConfigStore>;
	let view: VueWrapper | null = null;

	beforeEach(() => {
		backend = fakeBackend({
			launcher: { prefixes: PREFIXES, snippets: { sal: 'Saludos', dir: 'Calle 1', roto: 3 } },
		});
		storeSpy = spyOn(plugin, 'useConfigStore').mockImplementation(
			() => ({ loadConfig: async () => {} }) as unknown as ReturnType<typeof plugin.useConfigStore>
		);
	});
	afterEach(() => {
		view?.unmount();
		view = null;
		backend.restore();
		storeSpy.mockRestore();
	});

	const mountView = async () => {
		view = mount(LauncherView, { global: { stubs: { ThemeIcon: true, AppIcon: true } } });
		await flushPromises();
		return view;
	};
	const apply = (wrapper: VueWrapper) => buttonLabeled(wrapper, 'views.launcher.applyChanges');

	test('al cargar se muestran los fragmentos guardados, ordenados y sin los inválidos', async () => {
		const wrapper = await mountView();
		expect(wrapper.findComponent(LauncherSnippets).props('modelValue')).toEqual([
			{ trigger: 'dir', expansion: 'Calle 1' },
			{ trigger: 'sal', expansion: 'Saludos' },
		]);
	});

	test('al Aplicar se escriben los fragmentos y se conservan los prefijos', async () => {
		const wrapper = await mountView();
		const area = wrapper.findAll('textarea')[0];
		(area.element as HTMLTextAreaElement).value = 'Domicilio nuevo';
		await area.trigger('input');

		await apply(wrapper).trigger('click');
		await flushPromises();

		const written = backend.writes();
		expect(written).toHaveLength(1);
		const launcher = written[0].launcher as Record<string, unknown>;
		expect(launcher.snippets).toEqual({ dir: 'Domicilio nuevo', sal: 'Saludos' });
		expect(launcher.prefixes).toEqual(PREFIXES);
	});
});
