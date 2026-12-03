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
import type { Goal } from '../src/utils/goals';
import ScreenTimeView from '../src/views/ScreenTimeView.vue';
import { type FakeBackend, fakeBackend, textsOf } from './screen-time-backend';

const errorSaving = (reason: string) => `no se guardó: ${reason}`;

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
		const store = useScreenTimeGoals(errorSaving, backend.deps);

		await store.load();

		expect(store.goals.value).toEqual([app('a', 10)]);
	});

	test('load sin configuración legible deja la lista vacía', async () => {
		const store = useScreenTimeGoals(errorSaving, {
			read: async () => {
				throw new Error('sin archivo');
			},
		});
		await store.load();
		expect(store.goals.value).toEqual([]);

		const nada = useScreenTimeGoals(errorSaving, { read: async () => null });
		await nada.load();
		expect(nada.goals.value).toEqual([]);
	});

	test('upsert agrega la meta, la persiste y no toca el resto del archivo', async () => {
		const backend = fake({ style: { radius: 8 } });
		const store = useScreenTimeGoals(errorSaving, backend.deps);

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
		const store = useScreenTimeGoals(errorSaving, backend.deps);
		await store.load();

		await store.upsert(app('a', 99, 'target'));

		expect(store.goals.value).toEqual([app('a', 99, 'target')]);
		expect(backend.file().goals).toEqual([{ app: 'a', target_minutes: 99 }]);
	});

	test('upsert de otro destino conserva las demás metas', async () => {
		const backend = fake({ goals: [{ app: 'a', limit_minutes: 10 }] });
		const store = useScreenTimeGoals(errorSaving, backend.deps);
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
		const store = useScreenTimeGoals(errorSaving, backend.deps);
		await store.load();

		await store.remove(app('a', 10));

		expect(store.goals.value).toEqual([app('b', 20)]);
		expect(backend.file().goals).toEqual([{ app: 'b', limit_minutes: 20 }]);
	});

	test('guarda sobre una configuración recién leída, no sobre la de la carga', async () => {
		let file: Record<string, unknown> = { goals: [] };
		const store = useScreenTimeGoals(errorSaving, {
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
		const store = useScreenTimeGoals(errorSaving, backend.deps);
		await store.load();

		await store.upsert(app('b', 5));

		expect(store.goals.value).toEqual([app('a', 10)]);
		expect(store.error.value).toContain('disco lleno');
		expect(store.error.value).toStartWith('no se guardó:');
		expect(store.busy.value).toBe(false);
	});

	test('si no se puede leer la configuración al guardar, revierte y avisa', async () => {
		const store = useScreenTimeGoals(errorSaving, { read: async () => null });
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
		const store = useScreenTimeGoals(errorSaving, backend.deps);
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
