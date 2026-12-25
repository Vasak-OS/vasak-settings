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
import { type FakeBackend, fakeBackend, textsOf, WRITE_CONFIG } from './screen-time-backend';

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
		await buttonsLabeled(wrapper, 'views.launcher.searchers.remove')[1].trigger('click');
		expect(lastModel(wrapper)).toEqual({ default: 'a', searchers: [two.searchers[0]] });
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

describe('LauncherSearchers: el default sigue al buscador', () => {
	test('renombrar el bang del buscador por defecto mueve el default al bang nuevo', async () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		await type(fieldsOf(wrapper, 0)[0], 'nuevo');
		expect(lastModel(wrapper).default).toBe('nuevo');
		expect(lastModel(wrapper).searchers[0].bang).toBe('nuevo');
	});

	test('renombrar otro buscador no toca el default', async () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		await type(fieldsOf(wrapper, 1)[0], 'otro');
		expect(lastModel(wrapper).default).toBe('a');
	});

	test('editar el nombre o la url del buscador por defecto no mueve el default', async () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		await type(fieldsOf(wrapper, 0)[1], 'Otro nombre');
		expect(lastModel(wrapper).default).toBe('a');
		await type(fieldsOf(wrapper, 0)[2], 'https://z.test/%s');
		expect(lastModel(wrapper).default).toBe('a');
	});

	test('quitar el buscador por defecto pasa el default al primer bang válido que queda', async () => {
		const model: Model = {
			default: 'a',
			searchers: [
				{ bang: 'a', name: 'A', url: 'https://a.test/%s' },
				{ bang: 'b c', name: 'Roto', url: 'https://r.test/%s' },
				{ bang: 'd', name: 'D', url: 'https://d.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		await buttonsLabeled(wrapper, 'views.launcher.searchers.remove')[0].trigger('click');
		expect(lastModel(wrapper).default).toBe('d');
		expect(lastModel(wrapper).searchers.map((s) => s.bang)).toEqual(['b c', 'd']);
	});

	test('quitar el default cuando sólo quedan rotos cae al primero, y sin ninguno a cadena vacía', async () => {
		const broken: Model = {
			default: 'a',
			searchers: [
				{ bang: 'a', name: 'A', url: 'https://a.test/%s' },
				{ bang: '', name: 'Vacío', url: 'https://r.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: broken } });
		await buttonsLabeled(wrapper, 'views.launcher.searchers.remove')[0].trigger('click');
		expect(lastModel(wrapper).default).toBe('');

		const spaced: Model = {
			default: 'a',
			searchers: [
				{ bang: 'a', name: 'A', url: 'https://a.test/%s' },
				{ bang: 'b c', name: 'Roto', url: 'https://r.test/%s' },
			],
		};
		const second = mount(LauncherSearchers, { props: { modelValue: spaced } });
		await buttonsLabeled(second, 'views.launcher.searchers.remove')[0].trigger('click');
		expect(lastModel(second).default).toBe('b c');

		const single = mount(LauncherSearchers, {
			props: { modelValue: { default: 'a', searchers: [two.searchers[0]] } },
		});
		await buttonsLabeled(single, 'views.launcher.searchers.remove')[0].trigger('click');
		expect(lastModel(single)).toEqual({ default: '', searchers: [] });
	});

	test('el selector del default no ofrece un buscador con el bang bueno y la url rota', () => {
		const wrapper = mount(LauncherSearchers, {
			props: {
				modelValue: {
					default: 'a',
					searchers: [
						{ bang: 'a', name: 'A', url: 'https://a.test/%s' },
						{ bang: 'sinmarca', name: 'S', url: 'https://s.test/' },
						{ bang: 'ftp', name: 'F', url: 'ftp://f.test/%s' },
						{ bang: 'vacia', name: 'V', url: '' },
						{ bang: 'b', name: 'B', url: 'https://b.test/%s' },
					],
				},
			},
		});
		expect(wrapper.findComponent(SelectField).props('options')).toEqual([
			{ value: 'a', label: 'A (!a)' },
			{ value: 'b', label: 'B (!b)' },
		]);
	});

	test('quitar el default salta las filas de url rota y elige la primera entera', async () => {
		const model: Model = {
			default: 'a',
			searchers: [
				{ bang: 'a', name: 'A', url: 'https://a.test/%s' },
				{ bang: 'roto', name: 'R', url: 'https://r.test/' },
				{ bang: 'ftp', name: 'F', url: 'ftp://f.test/%s' },
				{ bang: 'ok', name: 'OK', url: 'https://ok.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		await buttonsLabeled(wrapper, 'views.launcher.searchers.remove')[0].trigger('click');
		expect(lastModel(wrapper).default).toBe('ok');
	});

	test('quitar el default sin ninguna fila entera cae a la primera a secas', async () => {
		const model: Model = {
			default: 'a',
			searchers: [
				{ bang: 'a', name: 'A', url: 'https://a.test/%s' },
				{ bang: 'roto', name: 'R', url: 'https://r.test/' },
				{ bang: 'otro', name: 'O', url: 'nada' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		await buttonsLabeled(wrapper, 'views.launcher.searchers.remove')[0].trigger('click');
		expect(lastModel(wrapper).default).toBe('roto');
	});

	test('un renombre ambiguo no mueve el default: el bang viejo lo comparten dos filas', async () => {
		const model: Model = {
			default: 'g',
			searchers: [
				{ bang: 'g', name: 'A', url: 'https://a.test/%s' },
				{ bang: 'd', name: 'B', url: 'https://b.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		// A: g → d. El default sigue a `d`.
		await type(fieldsOf(wrapper, 0)[0], 'd');
		expect(lastModel(wrapper).default).toBe('d');
		// Ahora A=d y B=d: renombrar B d → e no mueve el default.
		await wrapper.setProps({ modelValue: lastModel(wrapper) });
		await type(fieldsOf(wrapper, 1)[0], 'e');
		expect(lastModel(wrapper).default).toBe('d');
		expect(lastModel(wrapper).searchers.map((x) => x.bang)).toEqual(['d', 'e']);
	});

	test('caso inverso: renombrar la fila del default cuando su bang está duplicado la sigue', async () => {
		const model: Model = {
			default: 'g',
			searchers: [
				{ bang: 'g', name: 'A', url: 'https://a.test/%s' },
				{ bang: 'd', name: 'B', url: 'https://b.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		// 1) A: g → d. El default sigue a A: A=d, B=d, default=d.
		await type(fieldsOf(wrapper, 0)[0], 'd');
		expect(lastModel(wrapper).default).toBe('d');
		await wrapper.setProps({ modelValue: lastModel(wrapper) });
		// 2) A: d → e. El default sigue a A (la primera fila con `d`), no se queda en `d`.
		await type(fieldsOf(wrapper, 0)[0], 'e');
		expect(lastModel(wrapper).default).toBe('e');
		expect(lastModel(wrapper).searchers.map((x) => x.bang)).toEqual(['e', 'd']);
	});

	test('la fila del default va DESPUÉS de la que choca: renombrarla la sigue', async () => {
		const model: Model = {
			default: 'g',
			searchers: [
				{ bang: 'd', name: 'B', url: 'https://b.test/%s' },
				{ bang: 'g', name: 'A', url: 'https://a.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		// 1) A (2ª fila): g → d. El default la sigue: filas [d, d], default d.
		await type(fieldsOf(wrapper, 1)[0], 'd');
		expect(lastModel(wrapper).default).toBe('d');
		expect(lastModel(wrapper).searchers.map((x) => x.bang)).toEqual(['d', 'd']);
		await wrapper.setProps({ modelValue: lastModel(wrapper) });
		// 2) A: d → e. Sigue a A (no se queda en `d`, que ahora sería B).
		await type(fieldsOf(wrapper, 1)[0], 'e');
		expect(lastModel(wrapper).default).toBe('e');
		expect(lastModel(wrapper).searchers.map((x) => x.bang)).toEqual(['d', 'e']);
	});

	test('B primero: renombrar la fila ajena B tras el choque no mueve el default', async () => {
		const model: Model = {
			default: 'g',
			searchers: [
				{ bang: 'd', name: 'B', url: 'https://b.test/%s' },
				{ bang: 'g', name: 'A', url: 'https://a.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		await type(fieldsOf(wrapper, 1)[0], 'd');
		await wrapper.setProps({ modelValue: lastModel(wrapper) });
		await type(fieldsOf(wrapper, 0)[0], 'e');
		expect(lastModel(wrapper).default).toBe('d');
		expect(lastModel(wrapper).searchers.map((x) => x.bang)).toEqual(['e', 'd']);
	});

	test('quitar una fila anterior a la del default mantiene el default en su fila', async () => {
		const model: Model = {
			default: 'c',
			searchers: [
				{ bang: 'a', name: 'A', url: 'https://a.test/%s' },
				{ bang: 'b', name: 'B', url: 'https://b.test/%s' },
				{ bang: 'c', name: 'C', url: 'https://c.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		await buttonsLabeled(wrapper, 'views.launcher.searchers.remove')[0].trigger('click');
		expect(lastModel(wrapper).default).toBe('c');
		await wrapper.setProps({ modelValue: lastModel(wrapper) });
		// El corrimiento de índice se respeta: renombrar `c` (ahora 2ª fila) sigue valiendo.
		await type(fieldsOf(wrapper, 1)[0], 'z');
		expect(lastModel(wrapper).default).toBe('z');
	});

	test('elegir otro default en el selector lo mueve de fila y los renombres lo siguen', async () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		wrapper.findComponent(SelectField).vm.$emit('update:modelValue', 'b');
		await flushPromises();
		expect(lastModel(wrapper).default).toBe('b');
		await wrapper.setProps({ modelValue: lastModel(wrapper) });
		await type(fieldsOf(wrapper, 1)[0], 'bb');
		expect(lastModel(wrapper).default).toBe('bb');
		await wrapper.setProps({ modelValue: lastModel(wrapper) });
		await type(fieldsOf(wrapper, 0)[0], 'aa');
		expect(lastModel(wrapper).default).toBe('bb');
	});

	test('una carga externa con otro default re-sincroniza la fila marcada', async () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		await wrapper.setProps({ modelValue: { ...two, default: 'b' } });
		await type(fieldsOf(wrapper, 1)[0], 'nb');
		expect(lastModel(wrapper).default).toBe('nb');
	});

	test('agregar una fila no mueve el default', async () => {
		const wrapper = mount(LauncherSearchers, { props: { modelValue: two } });
		await buttonLabeled(wrapper, 'views.launcher.searchers.add').trigger('click');
		expect(lastModel(wrapper).default).toBe('a');
	});

	test('el default se ubica en su fila sin distinguir mayúsculas', async () => {
		const model: Model = {
			default: 'g',
			searchers: [
				{ bang: 'x', name: 'X', url: 'https://x.test/%s' },
				{ bang: 'G', name: 'G', url: 'https://g.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		await type(fieldsOf(wrapper, 1)[0], 'h');
		expect(lastModel(wrapper).default).toBe('h');
	});

	test('un default que no coincide con ninguna fila no sigue ningún renombre', async () => {
		const model: Model = {
			default: 'nada',
			searchers: [{ bang: 'a', name: 'A', url: 'https://a.test/%s' }],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		await type(fieldsOf(wrapper, 0)[0], 'b');
		// No hay fila marcada: el default no sigue el renombre (ni se lo lleva la fila `b`).
		expect(lastModel(wrapper).default).toBe('');
	});

	test('quitar la segunda fila con el bang del default repetido no recalcula el default', async () => {
		const model: Model = {
			default: 'd',
			searchers: [
				{ bang: 'z', name: 'Z', url: 'https://z.test/%s' },
				{ bang: 'd', name: 'A', url: 'https://a.test/%s' },
				{ bang: 'd', name: 'B', url: 'https://b.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		await buttonsLabeled(wrapper, 'views.launcher.searchers.remove')[2].trigger('click');
		expect(lastModel(wrapper).default).toBe('d');
	});

	test('con el default vacío, renombrar otra fila no lo toma', async () => {
		const model: Model = {
			default: '',
			searchers: [
				{ bang: '', name: 'A', url: 'https://a.test/%s' },
				{ bang: 'b', name: 'B', url: 'https://b.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		await type(fieldsOf(wrapper, 0)[0], 'nuevo');
		expect(lastModel(wrapper).default).toBe('');
	});

	test('quitar otro buscador no toca el default, aunque no sea el primero', async () => {
		const model: Model = {
			default: 'b',
			searchers: [
				{ bang: 'a', name: 'A', url: 'https://a.test/%s' },
				{ bang: 'b', name: 'B', url: 'https://b.test/%s' },
				{ bang: 'c', name: 'C', url: 'https://c.test/%s' },
			],
		};
		const wrapper = mount(LauncherSearchers, { props: { modelValue: model } });
		await buttonsLabeled(wrapper, 'views.launcher.searchers.remove')[2].trigger('click');
		expect(lastModel(wrapper).default).toBe('b');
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

	const webWritten = () =>
		(backend.writes()[0]?.launcher as Record<string, unknown> | undefined)?.web;
	const editor = (wrapper: VueWrapper) => wrapper.findComponent(LauncherSearchers);
	const invalidMessage = (wrapper: VueWrapper) =>
		textsOf('views.launcher.searchers.invalidOnSave').some((text) => wrapper.text().includes(text));

	test('sin tocar la web, cambiar un prefijo y Aplicar deja launcher.web como estaba en el archivo', async () => {
		const wrapper = await mountView();
		const prefix = wrapper.findAll('input')[0];
		await type(prefix, '%');
		await apply(wrapper).trigger('click');
		await flushPromises();

		expect(backend.writes()).toHaveLength(1);
		// El objeto del archivo, no el normalizado del editor (que ordena y completa el nombre).
		expect(webWritten()).toEqual(SAVED);
	});

	test('una url guardada sin %s no bloquea Aplicar mientras no se toque la web', async () => {
		backend.restore();
		const stored = { default: 'x', searchers: { x: { name: 'X', url: 'https://x.test/?q=' } } };
		backend = fakeBackend({ launcher: { prefixes: PREFIXES, web: stored } });
		const wrapper = await mountView();
		expect(apply(wrapper).attributes('disabled')).toBeUndefined();

		await apply(wrapper).trigger('click');
		await flushPromises();
		expect(backend.writes()).toHaveLength(1);
		expect(webWritten()).toEqual(stored);
	});

	test('editar la web a algo inválido bloquea Aplicar, y volver a lo cargado lo libera', async () => {
		backend.restore();
		backend = fakeBackend({
			launcher: {
				prefixes: PREFIXES,
				web: { default: 'x', searchers: { x: { name: 'X', url: 'https://x.test/?q=' } } },
			},
		});
		const wrapper = await mountView();
		const url = editor(wrapper).findAll('input')[2];
		await type(url, 'ftp://x.test/%s');
		expect(apply(wrapper).attributes('disabled')).toBeDefined();
		await type(url, 'https://x.test/?q=');
		expect(apply(wrapper).attributes('disabled')).toBeUndefined();
	});

	test('editar la web con algo válido y Aplicar escribe el borrador', async () => {
		const wrapper = await mountView();
		await type(editor(wrapper).findAll('input')[2], 'https://nuevo.test/?q=%s');
		await apply(wrapper).trigger('click');
		await flushPromises();

		expect(webWritten()).toEqual({
			default: 'zz',
			searchers: {
				aa: { name: 'aa', url: 'https://nuevo.test/?q=%s' },
				zz: { name: 'Zeta', url: 'https://z.test/?q=%s' },
			},
		});
		expect(invalidMessage(wrapper)).toBe(false);
	});

	test('un segundo Aplicar sin volver a tocar la web no la reescribe', async () => {
		const wrapper = await mountView();
		await type(editor(wrapper).findAll('input')[2], 'https://nuevo.test/?q=%s');
		await apply(wrapper).trigger('click');
		await flushPromises();
		const first = structuredClone(webWritten());

		// Alguien (el lanzador, otra pantalla) cambia la sección en el archivo.
		const config = backend.config();
		(config.launcher as Record<string, unknown>).web = { default: 'ajeno', searchers: {} };
		await type(wrapper.findAll('input')[0], '%');
		await apply(wrapper).trigger('click');
		await flushPromises();

		expect(backend.writes()).toHaveLength(2);
		expect((backend.writes()[1].launcher as Record<string, unknown>).web).toEqual({
			default: 'ajeno',
			searchers: {},
		});
		expect(first).toBeDefined();
	});

	test('una edición durante la escritura no se guarda ni pasa a ser la base: queda pendiente', async () => {
		const wrapper = await mountView();
		const edited = (url: string) => ({
			default: 'zz',
			searchers: [
				{ bang: 'aa', name: 'aa', url },
				{ bang: 'zz', name: 'Zeta', url: 'https://z.test/?q=%s' },
			],
		});
		await type(editor(wrapper).findAll('input')[2], 'https://a1.test/%s');

		// Mientras se escribe, el usuario edita la web (borrador B).
		const originalWrite = backend.handlers[WRITE_CONFIG];
		let during = true;
		backend.handlers[WRITE_CONFIG] = (args) => {
			if (during) {
				during = false;
				editor(wrapper).vm.$emit('update:modelValue', edited('https://b1.test/%s'));
			}
			return originalWrite(args);
		};
		await apply(wrapper).trigger('click');
		await flushPromises();

		const first = (
			backend.writes()[0].launcher as { web: { searchers: Record<string, { url: string }> } }
		).web;
		expect(first.searchers.aa.url).toBe('https://a1.test/%s');

		// B quedó como cambio pendiente: un segundo Aplicar sin tocar nada la escribe.
		await apply(wrapper).trigger('click');
		await flushPromises();
		expect(backend.writes()).toHaveLength(2);
		const second = (
			backend.writes()[1].launcher as { web: { searchers: Record<string, { url: string }> } }
		).web;
		expect(second.searchers.aa.url).toBe('https://b1.test/%s');
	});

	test('la web inválida se revalida tras la relectura: no escribe y avisa', async () => {
		const wrapper = await mountView();
		await type(editor(wrapper).findAll('input')[2], 'https://nuevo.test/?q=%s');
		expect(apply(wrapper).attributes('disabled')).toBeUndefined();

		// Entre el `await readConfig()` y la escritura, la web pasa a inválida.
		const original = backend.handlers['plugin:config-manager|read_config'];
		backend.handlers['plugin:config-manager|read_config'] = (args) => {
			editor(wrapper).vm.$emit('update:modelValue', {
				default: 'zz',
				searchers: [{ bang: 'aa', name: 'aa', url: 'sin-esquema' }],
			});
			return original(args);
		};
		await apply(wrapper).trigger('click');
		await flushPromises();

		expect(backend.writes()).toHaveLength(0);
		expect(invalidMessage(wrapper)).toBe(true);
	});
});
