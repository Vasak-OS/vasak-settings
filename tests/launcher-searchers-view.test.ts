/**
 * El editor de buscadores web del lanzador y su guardado desde `LauncherView`.
 * Misma base que `launcher-snippets-view.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from 'bun:test';
import * as plugin from '@vasakgroup/plugin-config-manager';
import { SelectField } from '@vasakgroup/vue-libvasak';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import LauncherSearchers from '../src/components/launcher/LauncherSearchers.vue';
import type { LauncherWeb as Model } from '../src/utils/config-values';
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

const buttonsLabeled = (wrapper: VueWrapper, key: string) => {
	const labels = textsOf(key);
	return wrapper.findAll('button').filter((button) => {
		const text = `${button.attributes('aria-label') ?? ''}|${button.attributes('title') ?? ''}|${button.text()}`;
		return labels.some((label) => text.includes(label));
	});
};
const buttonLabeled = (wrapper: VueWrapper, key: string) => {
	const found = buttonsLabeled(wrapper, key)[0];
	if (!found) throw new Error(`no hay botón ${key}`);
	return found;
};

const shows = (wrapper: VueWrapper, key: string) =>
	textsOf(key).some((text) => wrapper.text().includes(text));

const two: Model = {
	default: 'a',
	searchers: [
		{ bang: 'a', name: 'Uno', url: 'https://uno.test/?q=%s' },
		{ bang: 'b', name: 'Dos', url: 'https://dos.test/?q=%s' },
	],
};

/** Los campos de texto de una fila: bang, nombre, url. */
const fieldsOf = (wrapper: VueWrapper, row: number) =>
	wrapper.findAll('input').slice(row * 3, row * 3 + 3);

const type = async (input: ReturnType<VueWrapper['find']>, value: string) => {
	(input.element as HTMLInputElement).value = value;
	await input.trigger('input');
};

describe('LauncherSearchers: el editor de la lista', () => {
	test('sin buscadores muestra el texto de estado vacío', () => {
		const wrapper = mount(LauncherSearchers, {
			props: { modelValue: { default: '', searchers: [] } },
		});
		expect(shows(wrapper, 'views.launcher.searchers.empty')).toBe(true);
	});

	test('agregar suma una fila vacía al final y conserva el default', async () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		await buttonLabeled(wrapper, 'views.launcher.searchers.add').trigger('click');
		expect(lastModel(wrapper)).toEqual({
			default: 'a',
			searchers: [...two.searchers, { bang: '', name: '', url: '' }],
		});
	});

	test('editar el bang, el nombre o la url cambia sólo esa fila', async () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		const [bang, name, url] = fieldsOf(wrapper, 1);
		await type(bang, 'nb');
		expect(lastModel(wrapper).searchers[1]).toEqual({ ...two.searchers[1], bang: 'nb' });
		await type(name, 'Nombre');
		expect(lastModel(wrapper).searchers[1]).toEqual({ ...two.searchers[1], name: 'Nombre' });
		await type(url, 'https://n.test/%s');
		expect(lastModel(wrapper).searchers[1]).toEqual({
			...two.searchers[1],
			url: 'https://n.test/%s',
		});
		expect(lastModel(wrapper).searchers[0]).toEqual(two.searchers[0]);
		expect(two.searchers[1].bang).toBe('b');
	});

	test('quitar saca esa fila y deja las demás', async () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		await buttonsLabeled(wrapper, 'views.launcher.searchers.remove')[0].trigger('click');
		expect(lastModel(wrapper)).toEqual({ default: 'a', searchers: [two.searchers[1]] });
	});

	test('una fila válida muestra la vista previa con la consulta de muestra codificada', () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		expect(wrapper.text()).toContain('https://uno.test/?q=vasak%20os');
		expect(wrapper.find('.text-status-error').exists()).toBe(false);
	});

	test('una url sin marcador muestra el error en línea y no la vista previa', () => {
		const wrapper = mount(LauncherSearchers, {
			props: {
				modelValue: { default: 'a', searchers: [{ bang: 'a', name: 'A', url: 'https://x.test/' }] },
			},
		});
		const errors = wrapper.findAll('.text-status-error').map((e) => e.text());
		expect(errors).toHaveLength(1);
		expect(textsOf('views.launcher.searchers.errors.marker')).toContain(errors[0]);
		expect(wrapper.text()).not.toContain('vasak%20os');
	});

	test('un bang repetido y uno con espacio muestran su error', () => {
		const wrapper = mount(LauncherSearchers, {
			props: {
				modelValue: {
					default: 'a',
					searchers: [
						{ bang: 'a', name: 'A', url: 'https://x.test/%s' },
						{ bang: 'A', name: 'B', url: 'https://x.test/%s' },
						{ bang: 'c d', name: 'C', url: 'https://x.test/%s' },
					],
				},
			},
		});
		const errors = wrapper.findAll('.text-status-error').map((e) => e.text());
		expect(errors).toHaveLength(2);
		expect(textsOf('views.launcher.searchers.errors.duplicate')).toContain(errors[0]);
		expect(textsOf('views.launcher.searchers.errors.whitespace')).toContain(errors[1]);
	});

	test('elegir otro default emite el bang y conserva la lista', async () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		wrapper.findComponent(SelectField).vm.$emit('update:modelValue', 'b');
		await flushPromises();
		expect(lastModel(wrapper)).toEqual({ default: 'b', searchers: two.searchers });
	});

	test('el selector del default ofrece sólo los bangs sin problema', () => {
		const wrapper = mount(LauncherSearchers, {
			props: {
				modelValue: {
					default: 'a',
					searchers: [
						{ bang: 'a', name: 'A', url: 'https://x.test/%s' },
						{ bang: 'a', name: 'Repetido', url: 'https://x.test/%s' },
						{ bang: '', name: 'Vacío', url: 'https://x.test/%s' },
					],
				},
			},
		});
		const select = wrapper.findComponent(SelectField);
		expect(select.props('options')).toEqual([{ value: 'a', label: 'A (!a)' }]);
		expect(select.props('modelValue')).toBe('a');
	});
});

describe('LauncherView: los buscadores al cargar y al guardar', () => {
	let backend: FakeBackend;
	let storeSpy: Mock<typeof plugin.useConfigStore>;
	let view: VueWrapper | null = null;

	const SAVED = {
		default: 'zz',
		searchers: {
			zz: { name: 'Zeta', url: 'https://z.test/?q=%s' },
			aa: { url: 'https://a.test/%s' },
		},
	};

	beforeEach(() => {
		backend = fakeBackend({
			launcher: { prefixes: PREFIXES, snippets: { sal: 'Saludos' }, web: SAVED },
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

	test('al cargar se muestran los buscadores guardados y el default', async () => {
		const wrapper = await mountView();
		expect(wrapper.findComponent(LauncherSearchers).props('modelValue')).toEqual({
			default: 'zz',
			searchers: [
				{ bang: 'aa', name: 'aa', url: 'https://a.test/%s' },
				{ bang: 'zz', name: 'Zeta', url: 'https://z.test/?q=%s' },
			],
		});
	});

	test('con todo válido Aplicar está habilitado', async () => {
		const wrapper = await mountView();
		expect(apply(wrapper).attributes('disabled')).toBeUndefined();
	});

	test('con un buscador inválido Aplicar queda deshabilitado, y se habilita al corregirlo', async () => {
		const wrapper = await mountView();
		const editor = wrapper.findComponent(LauncherSearchers);
		const urlOfFirst = editor.findAll('input')[2];
		await type(urlOfFirst, 'https://sin-marcador.test/');
		expect(apply(wrapper).attributes('disabled')).toBeDefined();

		await apply(wrapper).trigger('click');
		await flushPromises();
		expect(backend.writes()).toHaveLength(0);

		await type(urlOfFirst, 'https://con-marcador.test/%s');
		expect(apply(wrapper).attributes('disabled')).toBeUndefined();
		expect(editor.exists()).toBe(true);
	});

	test('al Aplicar se escribe launcher.web y se conservan prefijos y fragmentos', async () => {
		const wrapper = await mountView();
		await type(wrapper.findComponent(LauncherSearchers).findAll('input')[1], 'Alfa');
		await apply(wrapper).trigger('click');
		await flushPromises();

		const written = backend.writes();
		expect(written).toHaveLength(1);
		const launcher = written[0].launcher as Record<string, unknown>;
		expect(launcher.web).toEqual({
			default: 'zz',
			searchers: {
				aa: { name: 'Alfa', url: 'https://a.test/%s' },
				zz: { name: 'Zeta', url: 'https://z.test/?q=%s' },
			},
		});
		expect(launcher.prefixes).toEqual(PREFIXES);
		expect(launcher.snippets).toEqual({ sal: 'Saludos' });
	});
});
