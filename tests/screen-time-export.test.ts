/**
 * Exportar el tiempo de pantalla (vasak-settings, health#15).
 *
 * El servicio es una línea sobre `invoke`; lo que importa de la vista es que
 * exporte el mismo rango que está mirando, que cancelar el diálogo no haga
 * nada, que el éxito y el error se vean, y que los botones se traben mientras
 * se exporta. El diálogo de guardar es `plugin:dialog|save`, que se contesta
 * en el `invoke` espiado de `screen-time-backend.ts` (sin `mock.module`).
 */

import {
	afterEach,
	beforeEach,
	describe,
	expect,
	type Mock,
	setSystemTime,
	spyOn,
	test,
} from 'bun:test';
import * as plugin from '@vasakgroup/plugin-config-manager';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { exportScreenTime } from '../src/services/health.service';
import ScreenTimeView from '../src/views/ScreenTimeView.vue';
import { deferred, type FakeBackend, fakeBackend, textsOf } from './screen-time-backend';

const SAVE = 'plugin:dialog|save';
const EXPORT = 'export_screen_time';

let backend: FakeBackend;
let storeSpy: Mock<typeof plugin.useConfigStore>;
let view: VueWrapper | null = null;

beforeEach(() => {
	backend = fakeBackend({ style: { radius: 8 }, screen_time: { enabled: true } });
	backend.handlers.screen_time = () => ({
		enabled: true,
		today: '2026-12-03',
		first_day: '2026-12-01',
		days: [],
	});
	storeSpy = spyOn(plugin, 'useConfigStore').mockImplementation(
		() => ({ loadConfig: async () => {} }) as unknown as ReturnType<typeof plugin.useConfigStore>
	);
});

afterEach(() => {
	setSystemTime();
	view?.unmount();
	view = null;
	backend.restore();
	storeSpy.mockRestore();
});

async function mountView() {
	view = mount(ScreenTimeView, { global: { stubs: { ThemeIcon: true, AppIcon: true } } });
	await flushPromises();
	return view;
}

const exportButton = (wrapper: VueWrapper, format: 'csv' | 'json') => {
	const found = wrapper
		.findAll('button')
		.find((candidate) =>
			textsOf(`views.screenTime.export.${format}`).includes(candidate.text().trim())
		);
	if (!found) throw new Error(`no está el botón de exportar ${format}`);
	return found;
};
/** Si la vista muestra el texto de la clave (cortado en `cut`, por el hueco del motivo), traducido o crudo. */
const showsText = (wrapper: VueWrapper, key: string, cut = '') =>
	textsOf(key).some((text) => wrapper.text().includes(cut ? text.split(cut)[0] : text));
const callsTo = (command: string) => backend.calls.filter((call) => call.command === command);
/** El rango que la vista consultó al cargar: el que se está mirando. */
const viewedRange = () => {
	const args = callsTo('screen_time').at(-1)?.args as { from: string; to: string };
	return { from: args.from, to: args.to };
};

describe('el servicio exportScreenTime', () => {
	test('invoca export_screen_time con el rango, el formato y la ruta tal cual', async () => {
		await exportScreenTime('2026-11-01', '2026-11-30', 'json', '/tmp/x.json');
		expect(backend.calls).toEqual([
			{
				command: EXPORT,
				args: { from: '2026-11-01', to: '2026-11-30', format: 'json', path: '/tmp/x.json' },
			},
		]);
	});
});

describe('el botón de exportar de la sección del tiempo de pantalla', () => {
	test('pide dónde guardar con el nombre y el filtro del formato y exporta el rango que se ve', async () => {
		backend.handlers[SAVE] = () => '/home/u/informe.csv';
		const wrapper = await mountView();
		const { from, to } = viewedRange();

		await exportButton(wrapper, 'csv').trigger('click');
		await flushPromises();

		const options = (
			callsTo(SAVE)[0].args as { options: { defaultPath: string; filters: unknown } }
		).options;
		expect(options.defaultPath).toMatch(new RegExp(`-${from}_${to}\\.csv$`));
		expect(options.filters).toEqual([{ name: 'CSV', extensions: ['csv'] }]);
		expect(callsTo(EXPORT).map((call) => call.args)).toEqual([
			{ from, to, format: 'csv', path: '/home/u/informe.csv' },
		]);
		expect(
			textsOf('views.screenTime.export.done').some((text) => wrapper.text().includes(text))
		).toBe(true);
	});

	test('el botón de JSON usa la extensión y el formato json', async () => {
		backend.handlers[SAVE] = () => '/home/u/informe.json';
		const wrapper = await mountView();

		await exportButton(wrapper, 'json').trigger('click');
		await flushPromises();

		const options = (
			callsTo(SAVE)[0].args as { options: { defaultPath: string; filters: unknown } }
		).options;
		expect(options.defaultPath).toEndWith('.json');
		expect(options.filters).toEqual([{ name: 'JSON', extensions: ['json'] }]);
		expect(callsTo(EXPORT)[0].args).toMatchObject({ format: 'json', path: '/home/u/informe.json' });
	});

	test('si se cancela el diálogo no se exporta nada ni se muestra mensaje', async () => {
		backend.handlers[SAVE] = () => null;
		const wrapper = await mountView();

		await exportButton(wrapper, 'csv').trigger('click');
		await flushPromises();

		expect(callsTo(SAVE)).toHaveLength(1);
		expect(callsTo(EXPORT)).toHaveLength(0);
		expect(
			textsOf('views.screenTime.export.done').some((text) => wrapper.text().includes(text))
		).toBe(false);
		// Ninguno de los botones de exportar queda trabado (el resto de la vista, como
		// «Agregar meta», puede estar deshabilitado con el formulario vacío).
		expect(exportButton(wrapper, 'csv').attributes('disabled')).toBeUndefined();
		expect(exportButton(wrapper, 'json').attributes('disabled')).toBeUndefined();
	});

	test('si el comando rechaza, el error aparece en la vista y no se avisa de éxito', async () => {
		backend.handlers[SAVE] = () => '/root/no.csv';
		backend.handlers[EXPORT] = () => Promise.reject('sin permiso de escritura');
		const wrapper = await mountView();
		expect(showsText(wrapper, 'views.screenTime.export.error', '{0}')).toBe(false);

		await exportButton(wrapper, 'csv').trigger('click');
		await flushPromises();

		// Con catálogo el texto trae el motivo; sin catálogo el i18n cae a la clave.
		expect(showsText(wrapper, 'views.screenTime.export.error', '{0}')).toBe(true);
		expect(
			textsOf('views.screenTime.export.done').some((text) => wrapper.text().includes(text))
		).toBe(false);
		// Y los botones vuelven a estar disponibles.
		expect(exportButton(wrapper, 'csv').attributes('disabled')).toBeUndefined();
	});

	test('mientras exporta los dos botones quedan deshabilitados', async () => {
		const pending = deferred<string>();
		backend.handlers[SAVE] = () => pending.promise;
		const wrapper = await mountView();

		await exportButton(wrapper, 'csv').trigger('click');
		await flushPromises();
		expect(exportButton(wrapper, 'csv').attributes('disabled')).toBeDefined();
		expect(exportButton(wrapper, 'json').attributes('disabled')).toBeDefined();

		pending.resolve('/home/u/a.csv');
		await flushPromises();
		expect(exportButton(wrapper, 'csv').attributes('disabled')).toBeUndefined();
		expect(exportButton(wrapper, 'json').attributes('disabled')).toBeUndefined();
	});

	test('exporta el rango del informe cargado aunque el día cambie después de cargarlo', async () => {
		setSystemTime(new Date(2026, 11, 3, 23, 59));
		backend.handlers[SAVE] = () => '/home/u/informe.csv';
		const wrapper = await mountView();
		const loaded = viewedRange();

		// Pasa la medianoche sin que la vista recargue: `range()` daría otro día.
		setSystemTime(new Date(2026, 11, 4, 0, 1));
		await exportButton(wrapper, 'csv').trigger('click');
		await flushPromises();

		expect(callsTo(EXPORT).map((call) => call.args)).toEqual([
			{ ...loaded, format: 'csv', path: '/home/u/informe.csv' },
		]);
		expect(loaded.to).toBe('2026-12-03');
	});

	test('un export que falla no deja el aviso de éxito del export anterior', async () => {
		backend.handlers[SAVE] = () => '/home/u/informe.csv';
		const wrapper = await mountView();
		const done = () =>
			textsOf('views.screenTime.export.done').some((text) => wrapper.text().includes(text));

		await exportButton(wrapper, 'csv').trigger('click');
		await flushPromises();
		expect(done()).toBe(true);

		backend.handlers[EXPORT] = () => Promise.reject('disco lleno');
		await exportButton(wrapper, 'csv').trigger('click');
		await flushPromises();

		expect(showsText(wrapper, 'views.screenTime.export.error', '{0}')).toBe(true);
		expect(done()).toBe(false);
	});

	test('si al cambiar de período la carga falla, no se exporta el rango del informe anterior', async () => {
		backend.handlers[SAVE] = () => '/home/u/informe.csv';
		const wrapper = await mountView();
		expect(exportButton(wrapper, 'csv').attributes('disabled')).toBeUndefined();

		backend.handlers.screen_time = () => Promise.reject('servicio caído');
		const today = wrapper
			.findAll('[role="radio"]')
			.find((radio) => textsOf('views.screenTime.period.today').includes(radio.text().trim()));
		if (!today) throw new Error('no está el período «hoy»');
		await today.trigger('click');
		await flushPromises();

		expect(exportButton(wrapper, 'csv').attributes('disabled')).toBeDefined();
		await exportButton(wrapper, 'csv').trigger('click');
		await flushPromises();
		expect(callsTo(SAVE)).toHaveLength(0);
		expect(callsTo(EXPORT)).toHaveLength(0);
	});
});
