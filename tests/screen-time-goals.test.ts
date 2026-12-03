/**
 * El composable de metas de tiempo de pantalla y su lista en la vista
 * (vasak-settings, health#13). Las dependencias entran por parámetro, como en
 * `gamification-settings.test.ts`; la vista se monta con el backend de mentira.
 */

import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from 'bun:test';
import type { VSKConfig } from '@vasakgroup/plugin-config-manager';
import * as plugin from '@vasakgroup/plugin-config-manager';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { type GoalsDeps, useScreenTimeGoals } from '../src/composables/useScreenTimeGoals';
import { type Goal, goalKey } from '../src/utils/goals';
import ScreenTimeView from '../src/views/ScreenTimeView.vue';
import { type FakeBackend, fakeBackend, textsOf } from './screen-time-backend';

const errorSaving = (reason: string) => `no se guardó: ${reason}`;
const errorLoading = (reason: string) => `no se cargó: ${reason}`;
const messages = { saving: errorSaving, loading: errorLoading };

const app = (value: string, minutes: number, kind: 'limit' | 'target' = 'limit'): Goal => ({
	target: { kind: 'app', value },
	threshold: { kind, minutes },
});

function fake(initial: Record<string, unknown>, overrides: Partial<GoalsDeps> = {}) {
	let file = structuredClone(initial);
	const writes: Record<string, unknown>[] = [];
	const deps: GoalsDeps = {
		read: async () => structuredClone(file) as unknown as VSKConfig,
		write: async (config) => {
			file = structuredClone(config) as unknown as Record<string, unknown>;
			writes.push(structuredClone(file));
		},
		...overrides,
	};
	return { deps, writes, file: () => file };
}

describe('useScreenTimeGoals', () => {
	test('load lee las metas válidas del archivo', async () => {
		const backend = fake({ goals: [{ app: 'a', limit_minutes: 10 }, { app: 'mala' }] });
		const store = useScreenTimeGoals(messages, backend.deps);

		await store.load();

		expect(store.goals.value).toEqual([app('a', 10)]);
	});

	test('load sin configuración (null) deja la lista vacía pero lista para agregar', async () => {
		const store = useScreenTimeGoals(messages, { read: async () => null });
		await store.load();
		expect(store.goals.value).toEqual([]);
		expect(store.ready.value).toBe(true);
	});

	test('una carga fallida deja ready en falso y muestra el error de carga', async () => {
		const store = useScreenTimeGoals(messages, {
			read: async () => {
				throw new Error('sin archivo');
			},
		});
		await store.load();
		expect(store.ready.value).toBe(false);
		expect(store.error.value).toStartWith('no se cargó:');
		expect(store.error.value).toContain('sin archivo');
	});

	test('tras una carga fallida upsert y remove no leen ni escriben', async () => {
		const backend = fake({ goals: [{ app: 'a', limit_minutes: 10 }] });
		let reads = 0;
		const store = useScreenTimeGoals(messages, {
			read: async () => {
				reads++;
				throw new Error('x');
			},
			write: backend.deps.write,
		});
		await store.load();
		const readsAfterLoad = reads;

		await store.upsert(app('b', 5));
		await store.remove(app('a', 10));

		expect(reads).toBe(readsAfterLoad);
		expect(backend.writes).toEqual([]);
		expect(backend.file().goals).toEqual([{ app: 'a', limit_minutes: 10 }]);
	});

	test('una carga buena después de una fallida desbloquea y limpia el error', async () => {
		let fail = true;
		const backend = fake({ goals: [{ app: 'a', limit_minutes: 10 }] });
		const store = useScreenTimeGoals(messages, {
			read: async () => {
				if (fail) throw new Error('x');
				return backend.deps.read();
			},
			write: backend.deps.write,
		});
		await store.load();
		expect(store.ready.value).toBe(false);

		fail = false;
		await store.load();
		expect(store.ready.value).toBe(true);
		expect(store.error.value).toBe('');

		await store.upsert(app('b', 5));
		expect(backend.file().goals).toEqual([
			{ app: 'a', limit_minutes: 10 },
			{ app: 'b', limit_minutes: 5 },
		]);
	});

	test('una carga vacía exitosa deja agregar la primera meta', async () => {
		const backend = fake({});
		const store = useScreenTimeGoals(messages, backend.deps);
		await store.load();
		expect(store.ready.value).toBe(true);

		await store.upsert(app('a', 5));
		expect(backend.file().goals).toEqual([{ app: 'a', limit_minutes: 5 }]);
	});

	test('sin load previo, ready es falso y no se escribe nada', async () => {
		const backend = fake({});
		const store = useScreenTimeGoals(messages, backend.deps);
		expect(store.ready.value).toBe(false);
		await store.upsert(app('a', 5));
		expect(backend.writes).toEqual([]);
	});

	test('editar cambiando el destino (A→B) borra A y deja sólo B en un solo write', async () => {
		const backend = fake({
			goals: [
				{ app: 'a', limit_minutes: 10 },
				{ app: 'b', limit_minutes: 20 },
				{ app: 'c', limit_minutes: 30 },
			],
		});
		const store = useScreenTimeGoals(messages, backend.deps);
		await store.load();

		await store.upsert(app('b', 99, 'target'), goalKey(app('a', 10)));

		expect(backend.writes).toHaveLength(1);
		expect(backend.file().goals).toEqual([
			{ app: 'c', limit_minutes: 30 },
			{ app: 'b', target_minutes: 99 },
		]);
		expect(store.goals.value).toEqual([app('c', 30), app('b', 99, 'target')]);
	});

	test('upsert con previousKey igual al destino reemplaza una sola vez', async () => {
		const backend = fake({ goals: [{ app: 'a', limit_minutes: 10 }] });
		const store = useScreenTimeGoals(messages, backend.deps);
		await store.load();
		await store.upsert(app('a', 15), goalKey(app('a', 10)));
		expect(backend.file().goals).toEqual([{ app: 'a', limit_minutes: 15 }]);
	});

	test('upsert agrega la meta, la persiste y no toca el resto del archivo', async () => {
		const backend = fake({ style: { radius: 8 } });
		const store = useScreenTimeGoals(messages, backend.deps);
		await store.load();

		await store.upsert(app('a', 30));

		expect(store.goals.value).toEqual([app('a', 30)]);
		expect(backend.file()).toEqual({
			style: { radius: 8 },
			goals: [{ app: 'a', limit_minutes: 30 }],
		});
		expect(store.error.value).toBe('');
		expect(store.busy.value).toBe(false);
	});

	test('upsert sobre el mismo destino reemplaza la meta, sin duplicados', async () => {
		const backend = fake({ goals: [{ app: 'a', limit_minutes: 10 }] });
		const store = useScreenTimeGoals(messages, backend.deps);
		await store.load();

		await store.upsert(app('a', 99, 'target'));

		expect(store.goals.value).toEqual([app('a', 99, 'target')]);
		expect(backend.file().goals).toEqual([{ app: 'a', target_minutes: 99 }]);
	});

	test('upsert de otro destino conserva las demás metas', async () => {
		const backend = fake({ goals: [{ app: 'a', limit_minutes: 10 }] });
		const store = useScreenTimeGoals(messages, backend.deps);
		await store.load();

		await store.upsert({
			target: { kind: 'category', value: 'Game' },
			threshold: { kind: 'limit', minutes: 5 },
		});

		expect(backend.file().goals).toEqual([
			{ app: 'a', limit_minutes: 10 },
			{ category: 'Game', limit_minutes: 5 },
		]);
	});

	test('remove borra sólo la meta de ese destino y la persiste', async () => {
		const backend = fake({
			goals: [
				{ app: 'a', limit_minutes: 10 },
				{ app: 'b', limit_minutes: 20 },
			],
		});
		const store = useScreenTimeGoals(messages, backend.deps);
		await store.load();

		await store.remove(app('a', 10));

		expect(store.goals.value).toEqual([app('b', 20)]);
		expect(backend.file().goals).toEqual([{ app: 'b', limit_minutes: 20 }]);
	});

	test('guarda sobre una configuración recién leída, no sobre la de la carga', async () => {
		let file: Record<string, unknown> = { goals: [] };
		const store = useScreenTimeGoals(messages, {
			read: async () => structuredClone(file) as unknown as VSKConfig,
			write: async (config) => {
				file = structuredClone(config) as unknown as Record<string, unknown>;
			},
		});
		await store.load();

		// Otro proceso cambia el archivo después de la carga.
		file = { goals: [], style: { radius: 12 } };
		await store.upsert(app('a', 1));

		expect(file.style).toEqual({ radius: 12 });
		expect(file.goals).toEqual([{ app: 'a', limit_minutes: 1 }]);
	});

	test('si write falla, vuelve la lista anterior y queda el error', async () => {
		const backend = fake(
			{ goals: [{ app: 'a', limit_minutes: 10 }] },
			{
				write: async () => {
					throw new Error('disco lleno');
				},
			}
		);
		const store = useScreenTimeGoals(messages, backend.deps);
		await store.load();

		await store.upsert(app('b', 5));

		expect(store.goals.value).toEqual([app('a', 10)]);
		expect(store.error.value).toContain('disco lleno');
		expect(store.error.value).toStartWith('no se guardó:');
		expect(store.busy.value).toBe(false);
	});

	test('si no se puede leer la configuración al guardar, revierte y avisa', async () => {
		const store = useScreenTimeGoals(messages, { read: async () => null });
		await store.load();
		await store.remove(app('a', 1));
		await store.upsert(app('a', 1));
		expect(store.goals.value).toEqual([]);
		expect(store.error.value).toStartWith('no se guardó:');
	});

	test('un guardado exitoso limpia el error anterior', async () => {
		let fail = true;
		const backend = fake(
			{},
			{
				write: async () => {
					if (fail) throw new Error('x');
				},
			}
		);
		const store = useScreenTimeGoals(messages, backend.deps);
		await store.load();
		await store.upsert(app('a', 1));
		expect(store.error.value).not.toBe('');

		fail = false;
		await store.upsert(app('a', 1));
		expect(store.error.value).toBe('');
	});
});

describe('la lista de metas en la vista', () => {
	let backend: FakeBackend;
	let storeSpy: Mock<typeof plugin.useConfigStore>;
	let view: VueWrapper | null = null;

	beforeEach(() => {
		backend = fakeBackend({
			style: { radius: 8 },
			screen_time: { enabled: true },
			goals: [
				{ app: 'org.x.App', limit_minutes: 90 },
				{ category: 'Game', target_minutes: 120 },
				{ app: 'org.x.Corta', limit_minutes: 45 },
				{ app: 'org.x.Hora', limit_minutes: 120 },
			],
		});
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
		view?.unmount();
		view = null;
		backend.restore();
		storeSpy.mockRestore();
	});

	/** El texto de cada meta (sin los botones de editar y quitar), en el orden de la lista. */
	async function items() {
		view = mount(ScreenTimeView, { global: { stubs: { ThemeIcon: true, AppIcon: true } } });
		await flushPromises();
		return view.findAll('li p').map((p) => p.text());
	}

	// Con catálogo el texto trae la duración y el destino; sin catálogo (el doble
	// global de i18n devuelve la clave) queda la clave cruda. Se aceptan las dos
	// formas, y lo que distingue a un tope de un objetivo es la clave elegida.
	const forms = (key: string, minutes: number, name: string) => {
		const h = Math.floor(minutes / 60);
		const m = minutes % 60;
		const part = h && m ? 'hm' : h ? 'hoursOnly' : 'minutesOnly';
		const durations = textsOf(`views.screenTime.duration.${part}`).map((tpl) =>
			tpl.replace('{0}', String(h || m)).replace('{1}', String(m))
		);
		return textsOf(key).flatMap((tpl) =>
			durations.map((d) => tpl.replace('{0}', d).replace('{1}', name))
		);
	};

	test('un tope se lee «≤ duración/día en destino», con horas y minutos', async () => {
		const texts = await items();
		const limit = 'views.screenTime.goals.item.limit';
		expect(forms(limit, 90, 'org.x.App')).toContain(texts[0]);
		expect(forms(limit, 45, 'org.x.Corta')).toContain(texts[2]);
		expect(forms(limit, 120, 'org.x.Hora')).toContain(texts[3]);
	});

	test('un objetivo se lee con su propio texto, distinto al del tope', async () => {
		const texts = await items();
		const target = 'views.screenTime.goals.item.target';
		expect(forms(target, 120, 'Game').concat(textsOf(target))).toContain(texts[1]);
		expect(texts[1]).not.toBe(texts[0]);
		expect(texts[1]).not.toContain('/día');
	});
});

describe('el formulario de metas en la vista', () => {
	let backend: FakeBackend;
	let storeSpy: Mock<typeof plugin.useConfigStore>;
	let view: VueWrapper | null = null;

	const setup = async (config: Record<string, unknown>) => {
		backend = fakeBackend(config);
		backend.handlers.screen_time = () => ({
			enabled: true,
			today: '2026-12-03',
			first_day: '2026-12-01',
			days: [],
		});
		storeSpy = spyOn(plugin, 'useConfigStore').mockImplementation(
			() => ({ loadConfig: async () => {} }) as unknown as ReturnType<typeof plugin.useConfigStore>
		);
		view = mount(ScreenTimeView, { global: { stubs: { ThemeIcon: true, AppIcon: true } } });
		await flushPromises();
	};

	afterEach(() => {
		view?.unmount();
		view = null;
		backend.restore();
		storeSpy.mockRestore();
	});

	const root = () => view as VueWrapper;
	const form = () => root().find('form');
	const minutesInput = () => form().find('input[aria-label="views.screenTime.goals.minutes"]');
	const saveButton = () => form().find('button:not([role]):not([aria-haspopup])');
	/** El texto del selector de destino: la opción elegida o «elegí un destino». */
	const targetText = () => form().find('button[aria-haspopup="listbox"]').text();

	const editFirst = async () => {
		await root().findAll('li button')[0].trigger('click');
		await flushPromises();
	};

	test('los minutos decimales o vacíos no se aceptan y la notación 1e2 vale 100', async () => {
		await setup({ goals: [{ category: 'Game', limit_minutes: 90 }] });
		await editFirst();
		await flushPromises();
		const input = minutesInput();
		for (const invalid of ['1.5', '', '0', '-3']) {
			await input.setValue(invalid);
			expect(saveButton().attributes('disabled')).toBeDefined();
		}
		await input.setValue('1e2');
		expect(saveButton().attributes('disabled')).toBeUndefined();
	});

	test('editar una meta no borra su destino: «Guardar» queda habilitado', async () => {
		await setup({ goals: [{ category: 'Game', limit_minutes: 90 }] });
		await editFirst();
		expect((minutesInput().element as HTMLInputElement).value).toBe('90');
		expect(targetText()).not.toContain('chooseTarget');
		expect(saveButton().attributes('disabled')).toBeUndefined();
	});
});
