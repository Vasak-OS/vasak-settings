/**
 * Las metas de tiempo de pantalla (vasak-settings, health#13): leer y escribir
 * la sección `goals` de `vasak.conf` con el mismo criterio que el daemon, y
 * validar lo que arma la persona.
 */

import { describe, expect, test } from 'bun:test';
import { type Goal, goalKey, makeGoal, readGoals, writeGoals } from '../src/utils/goals';

const app = (value: string, minutes: number, kind: 'limit' | 'target' = 'limit'): Goal => ({
	target: { kind: 'app', value },
	threshold: { kind, minutes },
});

describe('readGoals', () => {
	test('lee un tope por aplicación y un objetivo por categoría', () => {
		const goals = readGoals({
			goals: [
				{ app: 'org.mozilla.firefox', limit_minutes: 90 },
				{ category: 'Development', target_minutes: 120 },
			],
		});
		expect(goals).toEqual([
			app('org.mozilla.firefox', 90),
			{
				target: { kind: 'category', value: 'Development' },
				threshold: { kind: 'target', minutes: 120 },
			},
		]);
	});

	test('si hay app y category, gana app', () => {
		expect(readGoals({ goals: [{ app: 'a', category: 'Game', limit_minutes: 10 }] })).toEqual([
			app('a', 10),
		]);
	});

	test('si hay limit y target, gana limit', () => {
		expect(readGoals({ goals: [{ app: 'a', limit_minutes: 10, target_minutes: 99 }] })).toEqual([
			app('a', 10),
		]);
	});

	test('un limit en cero manda: la meta se descarta sin caer en el target (como el daemon)', () => {
		expect(readGoals({ goals: [{ app: 'a', limit_minutes: 0, target_minutes: 30 }] })).toEqual([]);
	});

	test('un limit que no es entero ≥ 0 (negativo, decimal, cadena) deja pasar al target válido', () => {
		for (const limit of [-3, 2.5, 'x', '10', null, true]) {
			expect(
				readGoals({ goals: [{ app: 'a', limit_minutes: limit, target_minutes: 30 }] })
			).toEqual([app('a', 30, 'target')]);
		}
	});

	test('un limit ausente deja pasar al target', () => {
		expect(readGoals({ goals: [{ app: 'a', target_minutes: 30 }] })).toEqual([
			app('a', 30, 'target'),
		]);
	});

	test('con un limit inválido y un target también inválido se descarta', () => {
		for (const target of [0, -1, 1.5, '30', undefined]) {
			expect(
				readGoals({ goals: [{ app: 'a', limit_minutes: -3, target_minutes: target }] })
			).toEqual([]);
		}
	});

	test('descarta las entradas inválidas sin tirar las demás', () => {
		const goals = readGoals({
			goals: [
				null,
				'texto',
				42,
				{},
				{ app: '', limit_minutes: 10 },
				{ app: '   ', limit_minutes: 10 },
				{ app: 'sin-umbral' },
				{ app: 'cero', limit_minutes: 0 },
				{ app: 'negativo', limit_minutes: -5 },
				{ app: 'decimal', limit_minutes: 1.5 },
				{ app: 'cadena', limit_minutes: '30' },
				{ app: 'nan', limit_minutes: Number.NaN },
				{ app: 'ok', limit_minutes: 15 },
			],
		});
		expect(goals).toEqual([app('ok', 15)]);
	});

	test('dos metas al mismo destino: se queda la primera', () => {
		const goals = readGoals({
			goals: [
				{ app: 'a', limit_minutes: 10 },
				{ app: 'a', target_minutes: 20 },
				{ category: 'a', limit_minutes: 5 },
			],
		});
		expect(goals).toHaveLength(2);
		expect(goals[0]).toEqual(app('a', 10));
		expect(goals[1].target).toEqual({ kind: 'category', value: 'a' });
	});

	test('sin sección, con sección que no es un arreglo o sin configuración devuelve vacío', () => {
		expect(readGoals({})).toEqual([]);
		expect(readGoals({ goals: { app: 'a', limit_minutes: 1 } })).toEqual([]);
		expect(readGoals(null)).toEqual([]);
		expect(readGoals(undefined)).toEqual([]);
		expect(readGoals('goals')).toEqual([]);
	});

	test('recorta los espacios del destino', () => {
		expect(readGoals({ goals: [{ app: '  a  ', limit_minutes: 1 }] })).toEqual([app('a', 1)]);
	});
});

describe('writeGoals', () => {
	test('serializa en snake_case con el destino y el umbral que corresponden', () => {
		const config: Record<string, unknown> = {};
		writeGoals(config, [
			app('a', 30),
			app('b', 45, 'target'),
			{ target: { kind: 'category', value: 'Game' }, threshold: { kind: 'limit', minutes: 60 } },
			{ target: { kind: 'category', value: 'Office' }, threshold: { kind: 'target', minutes: 5 } },
		]);
		expect(config.goals).toEqual([
			{ app: 'a', limit_minutes: 30 },
			{ app: 'b', target_minutes: 45 },
			{ category: 'Game', limit_minutes: 60 },
			{ category: 'Office', target_minutes: 5 },
		]);
	});

	test('reemplaza toda la sección y no toca el resto de la configuración', () => {
		const config: Record<string, unknown> = {
			style: { radius: 8 },
			goals: [{ app: 'viejo', limit_minutes: 1 }],
		};
		writeGoals(config, [app('nuevo', 2)]);
		expect(config).toEqual({ style: { radius: 8 }, goals: [{ app: 'nuevo', limit_minutes: 2 }] });
	});

	test('sin metas escribe un arreglo vacío', () => {
		const config: Record<string, unknown> = { goals: [{ app: 'a', limit_minutes: 1 }] };
		writeGoals(config, []);
		expect(config.goals).toEqual([]);
	});

	test('lo escrito se lee igual (ida y vuelta)', () => {
		const goals = [app('a', 30), app('b', 45, 'target')];
		const config: Record<string, unknown> = {};
		writeGoals(config, goals);
		expect(readGoals(config)).toEqual(goals);
	});
});

describe('goalKey', () => {
	test('distingue aplicación de categoría con el mismo nombre', () => {
		const asCategory: Goal = {
			target: { kind: 'category', value: 'x' },
			threshold: { kind: 'limit', minutes: 1 },
		};
		expect(goalKey(app('x', 1))).not.toBe(goalKey(asCategory));
	});

	test('no depende del umbral', () => {
		expect(goalKey(app('x', 1))).toBe(goalKey(app('x', 99, 'target')));
	});
});

describe('makeGoal', () => {
	test('arma una meta válida y recorta el destino', () => {
		expect(makeGoal('app', '  firefox ', 'limit', 30)).toEqual(app('firefox', 30));
		expect(makeGoal('category', 'Game', 'target', 1)).toEqual({
			target: { kind: 'category', value: 'Game' },
			threshold: { kind: 'target', minutes: 1 },
		});
	});

	test('un destino vacío o en blanco no es una meta', () => {
		expect(makeGoal('app', '', 'limit', 30)).toBeNull();
		expect(makeGoal('category', '   ', 'limit', 30)).toBeNull();
	});

	test('minutos en cero, negativos, decimales o NaN no son una meta', () => {
		for (const minutes of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(makeGoal('app', 'a', 'limit', minutes)).toBeNull();
		}
	});
});
